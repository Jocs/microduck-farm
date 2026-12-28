import { useSyncExternalStore } from 'react'
import { DeviceClock } from '../core/clock'
import { hasLiveFrame } from '../core/frame-age'
import {
  type Args,
  command,
  type Duck,
  type Notice,
  type Operation,
  type Profile,
  type Receipt,
  readMotion,
  type Skin,
  uid,
} from '../core/protocol'
import {
  api,
  type Invitation,
  isIOS,
  isNative,
  isStorageDenied,
  native,
  retryStorage,
  standaloneSimulator,
  type Ticket,
  unit,
} from './api'
import { type PathInfo, pathInfo, Transport } from './transport'

const storeKey = (demo: boolean) => (demo ? 'farm.sandbox.1' : 'farm.devices.1')
const freshId = () => uid().replaceAll('-', '')
const newDuck = (skin: Skin): Profile => ({
  skin,
  id: freshId(),
  name: skin[0].toUpperCase() + skin.slice(1),
  level: 'owner',
  link: 'local',
  lastSeen: 0,
})
const templates = () => [newDuck('pip'), newDuck('echo'), newDuck('dot')]
const silent = new Set<Operation>(['drive', 'pulse', 'aim', 'target', 'camera', 'sync'])
type Result = { stage: Receipt['stage'] | 'requested'; reason: string; op: Operation; id: string }
type ChorusSession = { group: string; pending: Set<string>; members: Set<string> }
type Callback = { fn: (r: Result) => void; timer: number; id: string; op: Operation }
export class Farm {
  profiles: Profile[] = []
  current = ''
  ducks = new Map<string, Duck>()
  sessions = new Map<string, string>()
  routes = new Map<string, PathInfo>()
  notices = new Map<string, Result>()
  blocked = new Set<string>()
  private callbacks = new Map<string, Callback>()
  private endings = new Map<string, { sid: string; boot: number; gen: number; result: Promise<Result> }>()
  private connections = new Map<string, Transport>()
  private clocks = new Map<string, DeviceClock>()
  private local?: Worker
  private poseFrame = 0
  private controlTarget = ''
  private seq = 0
  private revision = 0
  private listeners = new Set<() => void>()
  private ticker = 0
  private viewing = new Set<string>()
  private cameraStops = new Map<string, { sid: string; boot: number }>()
  private consent = false
  audioIssue = ''
  private stopped = false
  private suspended = false
  private suspension = 0
  private appInactive = false
  private pairEvent = 0
  private chorusSession?: ChorusSession
  private endingChorus?: Promise<string[]>
  get choir() {
    return this.chorusSession ? [...this.chorusSession.members] : []
  }
  get chorusTargets() {
    const run = this.chorusSession
    return run ? [...run.members, ...run.pending] : []
  }
  get joiningChorus() {
    return !!this.chorusSession?.pending.size
  }
  get stoppingChorus() {
    return !!this.endingChorus
  }
  inChorus(id: string, group: string) {
    const run = this.chorusSession
    return !!run && run.group === group && (run.pending.has(id) || run.members.has(id))
  }
  alert = ''
  constructor(
    readonly demo: boolean,
    private temporary = false,
    empty = false,
  ) {
    if (!temporary) {
      try {
        const data = JSON.parse(localStorage.getItem(storeKey(demo)) || 'null')
        if (data?.profiles && Array.isArray(data.profiles)) {
          this.profiles = data.profiles.filter(
            (p: Profile) =>
              /^[0-9a-f]{32}$/.test(p.id) && (demo ? p.link !== 'bridge' : p.link === 'bridge'),
          )
          this.current = data.current
        } else if (demo && !empty) this.profiles = templates()
      } catch {
        // Storage can be blocked by a privacy setting or contain an unreadable
        // roster. Use memory for this visit without replacing the stored list.
        this.temporary = true
        this.profiles = demo && !empty ? templates() : []
        this.alert = 'Storage unavailable. Changes will last for this visit.'
      }
    } else this.profiles = templates()
    if (!this.profiles.some((p) => p.id === this.current)) this.current = this.profiles[0]?.id || ''
  }
  get selected() {
    return this.profiles.find((p) => p.id === this.current)
  }
  get duck() {
    return this.ducks.get(this.current)
  }
  get activeDuck() {
    const d = this.duck
    if (!d) throw new Error('Waiting for telemetry')
    return d
  }
  get activeProfile() {
    const p = this.selected
    if (!p) throw new Error('Select a duck on this terminal')
    return p
  }
  get sid() {
    return this.sessions.get(this.current) || ''
  }
  get owns() {
    return !!this.sid && this.duck?.owner === this.sid
  }
  get releasing() {
    const d = this.duck
    return !!d && this.owns && !!this.ending(this.current, d)
  }
  localPilot(id = this.current) {
    const d = this.ducks.get(id)
    return (
      !this.demo &&
      isNative() &&
      d?.simulated === false &&
      d.pilot?.enrolled === true &&
      this.info(id).route === 'Authenticated LAN' &&
      this.profiles.some(
        (p) =>
          p.id === id &&
          p.link === 'bridge' &&
          (isIOS()
            ? this.info(id).iosPilot === true && d.pilot?.ios === true && d.pilot.leftKick === true
            : this.info(id).onsiteMac === true &&
              (p.level === 'native' || (p.level === 'operator' && d.pilot?.paired === true))),
      )
    )
  }
  canConfirmStop() {
    const d = this.duck
    if (
      !d ||
      !this.localPilot() ||
      !this.blocked.has(d.id) ||
      d.owner ||
      d.pilot?.input ||
      d.pilot?.pending
    )
      return false
    const m = readMotion(d, this.age())
    return m?.controlled === false && m.active === 'none' && m.gamepad === false
  }
  confirmStopObservation() {
    if (!this.canConfirmStop()) return
    this.blocked.delete(this.current)
    this.notices.delete(this.current)
    this.emit()
  }
  private async lockPilot(id: string, session: string) {
    try {
      await native('local_lock', { id, session })
    } catch {
      // An old prompt cannot invalidate a replacement LAN connection.
      if (!this.stopped && this.sessions.get(id) === session) this.connections.get(id)?.retry()
    }
  }
  // The idle Bridge polls every 650 ms. Leave at least half of the one-second
  // sample lifetime for its independent pad checks. Never retry a claim.
  private freshForClaim() {
    const duck = this.duck
    if (!duck) return false
    const age = this.age()
    const motion = readMotion(duck, age)
    return !!motion && age + motion.sourceAgeMs <= 500
  }
  private waitForClaimSample(signal: AbortSignal, ready: () => boolean) {
    return new Promise<boolean>((resolve) => {
      const finish = (fresh: boolean) => {
        unsubscribe()
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        resolve(fresh)
      }
      const cancel = () => finish(false)
      const unsubscribe = this.subscribe(() => {
        if (!ready()) cancel()
        else if (this.freshForClaim()) finish(true)
      })
      const timer = window.setTimeout(cancel, 1000)
      signal.addEventListener('abort', cancel, { once: true })
    })
  }
  async authorizePilot(signal: AbortSignal, quick = false) {
    const id = this.current,
      session = this.sid,
      generation = this.activeDuck.gen,
      originalDrive = this.duck?.pilot?.originalDrive === true,
      gamepad = this.duck?.pilot?.gamepad === true,
      leftKick = gamepad && this.duck?.pilot?.leftKick === true
    const ready = () =>
      !signal.aborted &&
      !this.stopped &&
      !this.suspended &&
      !document.hidden &&
      this.current === id &&
      !!session &&
      this.sid === session &&
      this.duck?.gen === generation &&
      this.localPilot(id) &&
      (this.duck?.pilot?.originalDrive === true) === originalDrive &&
      (this.duck?.pilot?.gamepad === true) === gamepad &&
      (this.duck?.pilot?.leftKick === true) === leftKick &&
      (!quick || this.duck?.pilot?.quickConfirm === true) &&
      !this.duck?.owner &&
      !this.duck?.pilot?.blocked &&
      !this.blocked.size &&
      !!readMotion(this.activeDuck, this.age())
    if (!ready()) throw new Error('Check the original console and current feedback.')
    const cancel = () => void this.lockPilot(id, session)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await native('local_authorize', {
        id,
        session,
        generation,
        options: { originalDrive, gamepad, leftKick, quick },
      })
      const fresh = ready() && (this.freshForClaim() || (await this.waitForClaimSample(signal, ready)))
      if (!fresh || !ready() || !this.freshForClaim()) {
        // A permit may have arrived after cancellation or a telemetry change.
        const waiting =
          !signal.aborted &&
          this.current === id &&
          this.sid === session &&
          this.duck?.gen === generation &&
          !this.duck.pilot?.blocked &&
          !this.freshForClaim()
        await this.lockPilot(id, session)
        if (waiting) throw new Error('No recent motion sample. Control was not requested.')
        throw new Error(
          isIOS() ? 'iOS authorization cancelled or expired.' : 'Mac authorization cancelled or expired.',
        )
      }
      const value = leftKick ? 'gamepad-v377-lb' : gamepad ? 'gamepad-v377' : 'kissqy-v377'
      return await this.send('claim', originalDrive ? { confirm: true, value } : { confirm: true }, id)
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  get pairingRevision() {
    return this.pairEvent
  }
  get allowAudio() {
    return this.consent
  }
  set allowAudio(v: boolean) {
    this.consent = v
    this.emit()
  }
  info(id = this.current) {
    return this.routes.get(id) || pathInfo()
  }
  pauseStorage(id: string) {
    const info = this.routes.get(id)
    if (!info || info.storagePaused) return
    info.storagePaused = 'request'
    this.emit()
  }
  async resumeStorage(id: string) {
    const info = this.routes.get(id)
    if (!info?.storagePaused) return
    await retryStorage(this.demo, id)
    if (this.stopped || info !== this.routes.get(id)) return
    const connection = this.connections.get(id)
    if (connection) connection.resumeStorage()
    else {
      delete info.storagePaused
      const profile = this.profiles.find((p) => p.id === id)
      if (profile && profile.link !== 'local') this.connect(profile)
    }
    this.emit()
  }
  private save() {
    if (!this.temporary)
      try {
        localStorage.setItem(
          storeKey(this.demo),
          JSON.stringify({ profiles: this.profiles, current: this.current }),
        )
      } catch {
        this.alert = 'Storage unavailable. Changes will last for this visit.'
      }
  }
  emit = () => {
    this.revision++
    for (const f of this.listeners) f()
  }
  snapshot = () => this.revision
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  start() {
    if (this.ticker) return
    this.stopped = false
    this.suspended = document.hidden
    if (this.demo) {
      this.local = new Worker(new URL('./sandbox.worker.ts', import.meta.url), { type: 'module' })
      this.local.onmessage = (e) => {
        const id = e.data.id || e.data.duck?.id
        if (this.profiles.some((p) => p.id === id && p.link === 'local')) this.message(id, e.data)
      }
      this.local.onerror = () => {
        this.alert = 'Simulator interrupted. Reset the demo to reconnect.'
        this.emit()
      }
    }
    for (const p of this.profiles) this.connect(p)
    this.local?.postMessage({ op: 'select', id: this.current })
    this.ticker = window.setInterval(() => this.tick(), 200)
    window.addEventListener('pagehide', this.suspend)
    window.addEventListener('farm-suspend', this.onPause)
    window.addEventListener('farm-resume', this.onResume)
    if (isIOS()) {
      window.addEventListener('farm-path-change', this.pathChanged)
      window.addEventListener('pointerdown', this.checkForeground, true)
      window.addEventListener('keydown', this.checkForeground, true)
    }
    window.addEventListener('pageshow', this.visibility)
    window.addEventListener('offline', this.suspend)
    window.addEventListener('online', this.reconnect)
    document.addEventListener('visibilitychange', this.visibility)
    document.addEventListener('freeze', this.suspend)
    document.addEventListener('resume', this.visibility)
    // Merely previewing a demo invitation must not replace the first-run samples
    // with an empty roster. Explicit removals are still persisted by forget().
    if (!this.demo || this.profiles.length) this.save()
    this.emit()
  }
  private connect(p: Profile) {
    const sid = uid()
    if (p.link === 'local') {
      this.sessions.set(p.id, sid)
      this.routes.set(p.id, pathInfo(true))
      this.local?.postMessage({ op: 'add', session: sid, profile: p })
    } else {
      const link = new Transport(p, (m) => this.message(p.id, m))
      this.connections.set(p.id, link)
      this.routes.set(p.id, link.info)
    }
  }
  age(id = this.current) {
    const d = this.ducks.get(id)
    if (!d) return Infinity
    return this.clocks.get(id)?.age(d.sampled) ?? Infinity
  }
  private onPause = () => {
    this.appInactive = true
    this.suspend()
  }
  private onResume = () => {
    this.appInactive = false
    // Also end a lingering session if suspension interrupted the callback.
    if (!this.suspended) this.suspend()
    this.visibility()
  }
  // If WebKit missed a resume while frozen, verify the foreground on the
  // next interaction. Resume viewing only, never replay a command or grant.
  private checkForeground = async (event: Event) => {
    if (!event.isTrusted || !this.suspended || document.hidden) return
    const pending = this.suspension
    const active = await native<boolean>('ios_active').catch(() => false)
    if (active && pending === this.suspension && this.suspended && !this.stopped && !document.hidden)
      this.onResume()
  }
  private visibility = () => {
    if (document.hidden || this.appInactive) this.suspend()
    else if (this.suspended) {
      this.suspended = false
      for (const id of this.viewing) this.connections.get(id)?.requestCamera(this.wantsCamera(id))
      this.tick()
    }
  }
  private suspend = () => {
    this.suspension++
    if (this.suspended) return
    this.suspended = true
    this.controlTarget = ''
    void this.stopChorus()
    for (const [id, d] of this.ducks) {
      const sid = this.sessions.get(id)
      // A physical video feed requires a new click after a background transition.
      if (d.camera) this.viewing.delete(id)
      // A freeze can delay the stop reply and all subsequent telemetry until
      // after resume. Keep the close pending even if the camera was just opening.
      if (!d.camera && sid && (d.viewers.includes(sid) || this.viewing.has(id)))
        this.cameraStops.set(id, { sid, boot: d.boot })
      if (sid === d.owner) void this.send('stop', {}, id)
      else if (sid === d.requester) void this.send('release', {}, id)
      this.connections.get(id)?.requestCamera(false)
      this.checkCamera(id, d)
    }
  }
  private pathChanged = () => {
    if (this.demo || this.stopped) return
    this.suspend()
    this.reconnect()
  }
  private reconnect = () => {
    for (const c of this.connections.values()) c.restart()
    this.visibility()
  }
  private ending(id: string, d: Duck) {
    const pending = this.endings.get(id)
    if (!pending) return
    if (pending.sid === this.sessions.get(id) && pending.boot === d.boot && pending.gen === d.gen)
      return pending.result
  }
  private wantsCamera(id: string) {
    return !this.suspended && !document.hidden && this.viewing.has(id) && !this.cameraStops.has(id)
  }
  private checkCamera(id: string, d: Duck, fresh = false) {
    // The Bridge negotiates video independently of the motion command queue.
    if (d.camera) return
    const sid = this.sessions.get(id)
    // Stopping increments the generation. Wait for the new state before
    // changing subscriptions, otherwise a late close uses the old generation.
    if (!d.online || !sid || this.ending(id, d)) return
    if ([...this.callbacks.values()].some((cb) => cb.id === id && cb.op === 'camera')) return
    const subscribed = d.viewers.includes(sid)
    const stop = this.cameraStops.get(id)
    // A cached sample before an in-flight subscribe cannot confirm its close.
    if (stop && (stop.sid !== sid || stop.boot !== d.boot || (fresh && !subscribed))) {
      this.cameraStops.delete(id)
      if (this.wantsCamera(id)) this.connections.get(id)?.requestCamera(true)
    }
    const enable = this.wantsCamera(id)
    if (enable === subscribed) return
    if (enable && (d.fault === 'Camera busy' || (!this.demo && !this.info(id).stream))) return
    void this.send('camera', { enable }, id)
  }
  private tick() {
    if (this.stopped) return
    for (const [id, d] of this.ducks) {
      const sid = this.sessions.get(id)
      const own = sid === d.owner
      if ((own || sid === d.requester) && (id !== this.controlTarget || id !== this.current)) {
        // A request can be granted while the pilot is leaving the cockpit.
        // Withdraw it or release the new lease, never renew a background driver.
        if (
          d.online &&
          !this.blocked.has(id) &&
          ![...this.callbacks.values()].some((cb) => cb.id === id && cb.op === 'release')
        )
          void this.release(id)
        continue
      }
      const videoLive = hasLiveFrame(this.info(id).videoAt)
      const run = this.chorusSession
      const singing = !!run && run.members.has(id) && d.choir?.group === run.group
      if (own || singing) {
        if (
          !d.online ||
          this.age(id) > 1000 ||
          (!this.demo &&
            own &&
            (this.localPilot(id) ? !readMotion(d, this.age(id)) : !this.viewing.has(id) || !videoLive))
        ) {
          if (!this.blocked.has(id)) {
            this.blocked.add(id)
            if (singing) void this.send('leave', { value: run.group }, id)
            else void this.send('stop', {}, id)
          }
        } else if (!this.blocked.has(id) && !document.hidden && !this.suspended)
          void this.send('pulse', {}, id)
      }
      if (!document.hidden) this.checkCamera(id, d)
    }
    if (!this.duck?.online || this.age() > 130) this.emit()
  }
  private message(id: string, m: Notice) {
    if (this.stopped || !this.profiles.some((p) => p.id === id)) return
    if (m.type === 'connected') {
      this.sessions.set(id, m.session)
    }
    if (m.type === 'pending' || m.type === 'updated') this.pairEvent++
    if (m.type === 'revoked') {
      this.alert = (this.profiles.find((p) => p.id === id)?.name || 'Duck') + ' · authorization ended.'
      if (isNative())
        void native('forget', { id, demo: this.demo }).catch(() => {
          this.alert = 'Permission ended. Unlock this device to clear its stored grant.'
          this.emit()
        })
      this.forget(id)
      return
    }
    if (m.type === 'offline') {
      const d = this.ducks.get(id)
      if (d?.camera) this.viewing.delete(id)
      if (d) {
        if (d.owner === this.sessions.get(id) || this.chorusTargets.includes(id)) this.blocked.add(id)
        this.ducks.set(id, { ...d, online: false, ready: false })
      }
    }
    if (m.type === 'state') {
      const d = m.duck,
        old = this.ducks.get(id)
      if (d.id !== id || (old?.online && old.boot === d.boot && old.now > d.now)) return
      // Telemetry can recover before video. Buffered frames from before
      // the freeze must not enable a new simulated control session.
      if (!this.demo && d.simulated && old?.fault === 'Frozen video' && d.fault !== 'Frozen video') {
        const info = this.info(id)
        info.videoResumedAt = performance.now()
        info.videoAt = 0
        info.frameReceived = 0
      }
      const clock = this.clocks.get(id) ?? new DeviceClock()
      clock.observe(d)
      this.clocks.set(id, clock)
      this.ducks.set(id, d)
      if (this.endings.has(id) && !this.ending(id, d)) this.endings.delete(id)
      if (
        d.online &&
        (!old?.online || Date.now() - (this.profiles.find((x) => x.id === id)?.lastSeen || 0) > 15000)
      ) {
        const p = this.profiles.find((x) => x.id === id)
        if (p) {
          p.lastSeen = Date.now()
          this.save()
        }
      }
      if (d.simulated && d.online && !d.owner && !d.choir && !Object.values(d.vel).some((v) => v !== 0))
        this.blocked.delete(id)
      if (this.localPilot(id)) {
        if (
          old?.owner &&
          old.owner === this.sessions.get(id) &&
          d.owner !== old.owner &&
          d.pilot?.notice
        ) {
          this.controlTarget = ''
          if (!d.pilot.released) this.blocked.add(id)
          this.notices.set(id, {
            op: 'stop',
            id: '',
            stage: d.pilot.released ? 'executed' : 'unknown',
            reason: d.pilot.notice,
          })
        }
        const prior = this.notices.get(id)
        if (d.pilot?.completed && prior?.id === d.pilot.completed && d.owner === this.sessions.get(id)) {
          this.notices.set(id, {
            ...prior,
            stage: 'executed',
            reason: 'Original console state updated.',
          })
        }
      }
      if (old?.choir && old.choir.group !== d.choir?.group) this.retireSinger(id, old.choir.group)
      const receipt = d.last
      if (
        receipt?.stage === 'executed' &&
        receipt.op === 'action' &&
        receipt.id === this.notices.get(id)?.id
      )
        this.notices.set(id, receipt)
      if (d.fault === 'Network loss' || d.fault === 'Bridge crash') {
        if (old?.owner === this.sessions.get(id)) this.blocked.add(id)
      }
      this.checkCamera(id, d, true)
      // The local simulator can sample faster than a busy screen can paint.
      // Consume every timestamp and receipt, but render only the newest pose.
      // Never defer changes of ownership, action state or fault indication.
      if (
        this.local &&
        !this.connections.has(id) &&
        old?.gen === d.gen &&
        old.owner === d.owner &&
        old.action === d.action &&
        old.fault === d.fault &&
        !document.hidden
      ) {
        this.poseFrame ||= requestAnimationFrame(() => {
          this.poseFrame = 0
          this.emit()
        })
        return
      }
    }
    if (m.type === 'receipt') {
      if (this.localPilot(id) && m.receipt.stage === 'unknown') this.blocked.add(id)
      if (['release', 'stop'].includes(m.receipt.op) && ['unknown', 'rejected'].includes(m.receipt.stage))
        this.blocked.add(id)
      const reply = m.receipt.replyTo || m.receipt.id
      const cb = this.callbacks.get(reply)
      if (cb && cb.id === id) {
        clearTimeout(cb.timer)
        this.callbacks.delete(reply)
        cb.fn(m.receipt)
        if (
          (!silent.has(cb.op) || m.receipt.stage === 'rejected') &&
          !(
            this.blocked.has(id) &&
            this.notices.get(id)?.stage === 'unknown' &&
            m.receipt.stage !== 'unknown'
          ) &&
          !(m.receipt.stage === 'accepted' && this.ducks.get(id)?.pilot?.completed === reply) &&
          (cb.op !== 'query' || this.notices.get(id)?.id === reply)
        )
          this.notices.set(id, m.receipt)
      } else if (
        m.receipt.stage === 'rejected' &&
        !(m.receipt.op === 'drive' && m.receipt.reason === 'No active button press to renew.') &&
        ['drive', 'aim', 'target'].includes(m.receipt.op) &&
        this.ducks.get(id)?.owner === this.sessions.get(id)
      ) {
        this.notices.set(id, m.receipt)
      }
    }
    this.emit()
  }
  send(op: Operation, data: Args = {}, id = this.current): Promise<Result> {
    const d = this.ducks.get(id),
      sid = this.sessions.get(id)
    const reject = (reason: string, stage: Result['stage'] = 'rejected') => {
      const r = { op, id: '', reason, stage }
      if (!silent.has(op)) {
        this.notices.set(id, r)
        this.emit()
      }
      return Promise.resolve(r)
    }
    if ((op === 'claim' || op === 'request' || op === 'join') && (this.suspended || document.hidden))
      return reject('Return to the console before taking control.')
    if ((op === 'claim' || op === 'request' || op === 'join') && (this.blocked.size || this.endingChorus))
      return reject('Previous stop unconfirmed. Check on site.')
    if (!d || !sid) {
      if (op === 'stop') this.blocked.add(id)
      return reject('No session. Stop unconfirmed. Check on site.', 'unknown')
    }
    const end = op === 'stop' || (op === 'release' && d.owner === sid)
    const onSite = this.localPilot(id)
    const pending = this.ending(id, d)
    if (pending) {
      // WebKit can report blur, native suspension and pagehide for one event.
      // An observer's stop still gets through when a handoff is being cancelled.
      if (end) return pending
      if (onSite || ['drive', 'pulse', 'aim', 'target'].includes(op)) return reject('Waiting for stop')
    }
    if (
      !this.demo &&
      ['drive', 'claim', 'request', 'handoff', 'aim', 'pulse', 'action'].includes(op) &&
      (onSite
        ? !readMotion(d, this.age(id))
        : !this.wantsCamera(id) || !hasLiveFrame(this.info(id).videoAt) || this.age(id) > 1000)
    )
      return reject('Check live video and current telemetry before driving.')
    if (op === 'claim' || op === 'request') {
      if (id !== this.current) return reject('Select this duck before taking control.')
      this.controlTarget = id
    }
    const local = !this.connections.has(id)
    const at = local ? performance.timeOrigin + performance.now() : (this.clocks.get(id)?.now() ?? d.now)
    const c = command(d, sid, ++this.seq, op, data, at)
    if (local) this.local?.postMessage({ op: 'command', id, c })
    else if (!this.connections.get(id)?.send(c)) {
      if (op === 'stop' || op === 'release') this.blocked.add(id)
      return reject('Connection lost. Check on site.', 'unknown')
    }
    if (['drive', 'pulse', 'aim', 'target'].includes(op))
      return Promise.resolve({ id: c.id, stage: 'requested', op, reason: 'Sent' })
    if (!silent.has(op))
      this.notices.set(id, { id: c.id, op, stage: 'requested', reason: 'Waiting for duck…' })
    const result = new Promise<Result>((resolve) => {
      const timer = window.setTimeout(
        () => {
          this.callbacks.delete(c.id)
          const r: Result = {
            id: c.id,
            op,
            stage: 'unknown',
            reason: 'Result unknown. Check status before retrying.',
          }
          if (op === 'release' || op === 'stop') this.blocked.add(id)
          if (!silent.has(op)) this.notices.set(id, r)
          if (op === 'action' && !onSite) void this.send('query', { value: c.id }, id)
          resolve(r)
          this.emit()
        },
        onSite && op === 'claim' ? 3500 : 2000,
      )
      this.callbacks.set(c.id, { timer, fn: resolve, id, op })
    })
    if (end) {
      const item = { sid, boot: d.boot, gen: d.gen, result }
      this.endings.set(id, item)
      void result.then((receipt) => {
        // Receipt and state are separate events. A late blur must reuse the
        // successful stop until telemetry advances the control generation.
        // Failed or unconfirmed stops remain eligible for an explicit retry.
        if (receipt.stage !== 'executed' && this.endings.get(id) === item) this.endings.delete(id)
      })
    }
    this.emit()
    return result
  }
  camera(open: boolean, id = this.current) {
    if (open) this.viewing.add(id)
    else this.viewing.delete(id)
    const d = this.ducks.get(id)
    this.connections.get(id)?.requestCamera(this.wantsCamera(id), !!d?.camera)
    if (d && !open && !this.demo && !this.localPilot(id) && d.owner === this.sessions.get(id))
      void this.release(id)
    if (d) this.checkCamera(id, d)
    this.emit()
  }
  viewingCamera(id = this.current) {
    return this.viewing.has(id)
  }
  get cameraRotation() {
    if (!this.duck?.camera || this.duck.simulated) return 0
    const angle = this.selected?.cameraRotation
    // Correct the stock head camera mount, including profiles saved before this setting existed.
    return angle === 0 || angle === 180 || angle === 270 ? angle : 90
  }
  rotateVideo() {
    if (!this.duck?.camera || this.duck.simulated) return
    const next = { 0: 90, 90: 180, 180: 270, 270: 0 } as const
    this.activeProfile.cameraRotation = next[this.cameraRotation]
    this.save()
    this.emit()
  }
  async release(id = this.current) {
    const d = this.ducks.get(id)
    const sid = this.sessions.get(id)
    if (this.controlTarget === id) this.controlTarget = ''
    if (!d || !sid || (d.owner !== sid && d.requester !== sid)) return
    if (d.simulated && d.owner === sid && !this.ending(id, d)) void this.send('drive', {}, id)
    const result = await this.send('release', {}, id)
    if (result.stage !== 'executed') this.blocked.add(id)
  }
  async select(id: string) {
    if (id === this.current || !this.profiles.some((p) => p.id === id)) return
    const source = this.current
    this.camera(false, source)
    const session = this.sid
    const clearVerification = this.localPilot(source) ? this.lockPilot(source, session) : null
    await this.release(source)
    await clearVerification
    // The farm may close or the target may be revoked while releasing.
    if (this.stopped || source !== this.current || !this.profiles.some((p) => p.id === id)) return
    this.current = id
    this.local?.postMessage({ op: 'select', id })
    this.save()
    this.emit()
  }
  async offer() {
    const p = this.selected
    if (!this.demo || !p || p.level !== 'owner') throw new Error('Needs management permission.')
    if (this.chorusTargets.includes(p.id) || this.endingChorus)
      throw new Error('End the chorus before pairing.')
    if (p.link === 'local') {
      await this.release(p.id)
      if (this.stopped || !this.profiles.includes(p)) throw new Error('Invitation canceled')
      if (this.blocked.size) throw new Error('Verify stop before pairing.')
      const created = await api<{ id: string }>(true, 'register', {
        id: p.id,
        skin: p.skin,
        name: p.name,
      })
      if (this.stopped || !this.profiles.includes(p)) {
        // Registration creates a new, still unshared sandbox. Undo just that
        // registration without reopening a connection or saving a stale roster.
        if (created.id === p.id) await unit(true, p.id, 'wipe')
        throw new Error('Invitation canceled')
      }
      this.local?.postMessage({ op: 'remove', id: p.id })
      // Keep Device settings mounted while the remote sandbox starts. Its
      // one-time ticket lives only in that component and must survive the swap.
      const previous = this.ducks.get(p.id)
      if (previous)
        this.ducks.set(p.id, { ...previous, online: false, ready: false, owner: '', viewers: [] })
      this.sessions.delete(p.id)
      p.link = 'sandbox'
      this.connect(p)
      this.save()
      this.emit()
    }
    return unit<Ticket>(this.demo, p.id, 'issue', { name: p.name })
  }
  add(p: Profile) {
    const existing = this.profiles.find((a) => a.id === p.id)
    if (!existing) {
      this.profiles = [...this.profiles, p]
      this.connect(p)
    } else if (p.level === 'native' || p.level === 'operator') {
      if (existing.level !== 'native') existing.level = p.level
      existing.name = p.name
      const connection = this.connections.get(p.id)
      if (connection && !connection.info.storagePaused) connection.retry()
      else {
        // Native binding has already stored a replacement grant for this duck.
        connection?.close()
        this.connect(existing)
      }
    }
    this.save()
    this.emit()
    return this.select(p.id)
  }
  addDemoGrant(r: Invitation) {
    if (!this.demo && !standaloneSimulator()) throw new Error('Invalid invitation')
    return this.add({
      id: r.id,
      skin: r.skin,
      name: r.name,
      lastSeen: 0,
      level: this.demo && r.manager ? 'owner' : 'guest',
      link: this.demo ? 'sandbox' : 'bridge',
    })
  }
  create(skin: Skin, name: string) {
    return this.add({ ...newDuck(skin), name })
  }
  rename(name: string) {
    if (!this.selected || !name.trim()) return
    this.selected.name = name.trim().slice(0, 28)
    this.save()
    this.emit()
  }
  private forget(id: string) {
    if (this.chorusSession) this.retireSinger(id, this.chorusSession.group)
    this.profiles = this.profiles.filter((p) => p.id !== id)
    this.connections.get(id)?.close()
    this.connections.delete(id)
    this.sessions.delete(id)
    this.endings.delete(id)
    this.clocks.delete(id)
    this.ducks.delete(id)
    this.routes.delete(id)
    this.viewing.delete(id)
    this.cameraStops.delete(id)
    this.notices.delete(id)
    this.local?.postMessage({ op: 'remove', id })
    if (this.current === id) {
      this.current = this.profiles[0]?.id || ''
      this.local?.postMessage({ op: 'select', id: this.current })
    }
    this.save()
    this.emit()
  }
  async remove(id = this.current) {
    const p = this.profiles.find((a) => a.id === id)
    if (this.chorusTargets.includes(id) || this.endingChorus)
      throw new Error('End the chorus before removing a member.')
    await this.release(id)
    if (this.blocked.has(id)) throw new Error('Stop unconfirmed. Check on site before removing.')
    if (!p) return
    // Retrying a confirmed removal must not reopen the device in the background.
    if (this.info(id).storagePaused && p.link !== 'local') await retryStorage(this.demo, id)
    try {
      if (p.link === 'sandbox' || (p.link === 'bridge' && p.level === 'guest')) {
        await this.connections.get(id)?.leave()
        this.connections.delete(id)
        try {
          await unit(this.demo, id, p.level === 'owner' ? 'wipe' : 'remove')
        } catch (e) {
          if (!(e instanceof Error && /revoked|Unknown duck/.test(e.message))) throw e
        }
      }
      if (p.link !== 'local' && isNative()) await native('forget', { id, demo: this.demo })
    } catch (e) {
      if (isStorageDenied(e)) {
        this.pauseStorage(id)
        if (!this.connections.has(id)) this.message(id, { type: 'offline' })
      } else if (!this.connections.has(id)) this.connect(p)
      throw e
    }
    this.forget(id)
  }
  async reset() {
    if (!this.demo) return
    await this.stopChorus()
    if (this.blocked.size) throw new Error('Stop unconfirmed. Check on site before resetting.')
    for (const p of [...this.profiles]) await this.remove(p.id)
    this.alert = ''
    this.audioIssue = ''
    this.consent = false
    for (const p of templates()) await this.add(p)
    await this.select(this.profiles[0].id)
  }
  private retireSinger(id: string, group: string) {
    const run = this.chorusSession
    if (!run || run.group !== group) return
    run.pending.delete(id)
    if (!run.members.delete(id) || run.pending.size) return
    if (!run.members.size) this.chorusSession = undefined
    for (const other of run.members)
      void this.send('sync', { value: group, count: run.members.size }, other)
  }
  private async leaveGroup(id: string, group: string) {
    // Never send a general Stop on behalf of a past performance. An authorized
    // user might already have started another activity on this duck.
    const result = await this.send('leave', { value: group }, id)
    if (result.stage === 'executed') return true
    this.blocked.add(id)
    this.emit()
    return false
  }
  async startChorus(ids: string[]) {
    if (
      !this.demo ||
      this.chorusSession ||
      this.endingChorus ||
      this.blocked.size ||
      ![2, 3].includes(ids.length) ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => this.ducks.get(id)?.simulated && this.profiles.some((p) => p.id === id))
    )
      return []
    const run: ChorusSession = { group: uid(), pending: new Set(ids), members: new Set() }
    const start = performance.timeOrigin + performance.now() + 1700
    this.chorusSession = run
    this.emit()
    // The part number is the selection order, independent of reply order.
    // A stop cancels the entire run, including requests still in flight.
    await Promise.all(
      ids.map(async (id, i) => {
        const r = await this.send('join', { confirm: true, part: i + 1, value: run.group, start }, id)
        if (this.chorusSession !== run || !run.pending.has(id)) return
        if (r.stage === 'executed') run.members.add(id)
        else if (r.stage === 'unknown') await this.leaveGroup(id, run.group)
        run.pending.delete(id)
        this.emit()
      }),
    )
    if (this.chorusSession !== run) return null
    const joined = ids.filter((id) => run.members.has(id))
    if (!joined.length) {
      this.chorusSession = undefined
      this.emit()
      return []
    }
    const synced = await Promise.all(
      joined.map((id) => this.send('sync', { value: run.group, count: joined.length }, id)),
    )
    if (this.chorusSession !== run) return null
    if (synced.some((r) => r.stage !== 'executed')) {
      await this.stopChorus()
      return []
    }
    this.emit()
    return joined.filter((id) => run.members.has(id))
  }
  async stopChorus() {
    if (this.endingChorus) return this.endingChorus
    const run = this.chorusSession
    if (!run) return []
    const ids = this.chorusTargets
    this.chorusSession = undefined
    const ending = Promise.all(ids.map((id) => this.leaveGroup(id, run.group))).then((confirmed) =>
      ids.filter((_, i) => !confirmed[i]),
    )
    this.endingChorus = ending
    this.emit()
    try {
      return await ending
    } finally {
      this.endingChorus = undefined
      this.emit()
    }
  }
  retry() {
    this.connections.get(this.current)?.restart()
  }
  retryLocal() {
    const profile = this.selected
    if (
      !this.demo &&
      isNative() &&
      (profile?.level === 'native' || profile?.level === 'operator') &&
      profile.link === 'bridge' &&
      !this.duck?.owner &&
      !this.blocked.size &&
      this.info().route !== 'Authenticated LAN'
    )
      this.retry()
  }
  close() {
    this.suspend()
    this.consent = false
    this.stopped = true
    clearInterval(this.ticker)
    this.ticker = 0
    window.removeEventListener('pagehide', this.suspend)
    window.removeEventListener('farm-suspend', this.onPause)
    window.removeEventListener('farm-resume', this.onResume)
    window.removeEventListener('farm-path-change', this.pathChanged)
    window.removeEventListener('pointerdown', this.checkForeground, true)
    window.removeEventListener('keydown', this.checkForeground, true)
    window.removeEventListener('offline', this.suspend)
    window.removeEventListener('online', this.reconnect)
    window.removeEventListener('pageshow', this.visibility)
    document.removeEventListener('resume', this.visibility)
    document.removeEventListener('visibilitychange', this.visibility)
    document.removeEventListener('freeze', this.suspend)
    this.local?.terminate()
    if (this.poseFrame) cancelAnimationFrame(this.poseFrame)
    this.poseFrame = 0
    for (const link of this.connections.values()) link.close()
    for (const cb of this.callbacks.values()) clearTimeout(cb.timer)
    this.endings.clear()
    this.cameraStops.clear()
    this.callbacks.clear()
    this.connections.clear()
  }
}
export function useFarm(farm: Farm) {
  useSyncExternalStore(farm.subscribe, farm.snapshot, farm.snapshot)
  return farm
}
