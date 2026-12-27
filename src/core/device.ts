import { kickOff, playFootball } from './football'
import { actionMs, bodyMotion, gesture } from './motion'
import {
  actions,
  padActions,
  clamp,
  failures,
  homeDegrees,
  jointById,
  jointIds,
  modes,
  valid,
  zero,
  type Args,
  type Command,
  type Duck,
  type Failure,
  type Level,
  type Mode,
  type Pad,
  type Receipt,
  type Role,
  type Skin,
  type Source,
} from './protocol'
import { angle, angles, DEG, lookDirection, lookJoints, obstacles, rangeGrid } from './geometry'
import { beatMs, loopBeats, noteAt } from './score'

export const limits = { manual: 215, session: 845, video: 500, stale: 1000, grace: 20 }
export const padSteps: Pad[] = [
  'None',
  'Slow flash',
  'Fast flash',
  'Found',
  'Bluetooth',
  'HID',
  'Ready',
  'Saved',
]
function initial(id: string, skin: Skin, now: number): Duck {
  const online = skin !== 'dot'
  const pose = {
    x: skin === 'echo' ? 4.6 : skin === 'dot' ? -3 : 0,
    z: skin === 'echo' ? 0.72 : 0,
    heading: skin === 'echo' ? -7 : 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    lean: 0,
  }
  return {
    id,
    skin,
    simulated: true,
    firmware: 'control.141',
    app: 'V377',
    model: 'FT6 · simulated',
    bridge: '0.1.0',
    boot: now,
    now,
    sampled: now,
    frame: now,
    fps: 24,
    hz: 100,
    uptime: 0,
    cpu: 18,
    cpuTemp: 44,
    online,
    service: online,
    calibrated: true,
    gen: 1,
    owner: '',
    requester: '',
    external: '',
    viewers: [],
    walk: true,
    home: true,
    torque: true,
    sitting: false,
    ready: online,
    volts: 7.9,
    hottest: 38,
    joints: jointIds.map((id) => ({
      id,
      actual: homeDegrees[id],
      target: homeDegrees[id],
      at: now,
      temp: 36,
      volt: 7.9,
      torque: true,
    })),
    imu: true,
    headImu: true,
    tof: rangeGrid(pose),
    fall: false,
    lifted: false,
    fault: '',
    vel: zero(),
    pose,
    ball: { x: 2.57, z: 6.9, h: 0.38 },
    laser: { x: 1, z: 5, h: 0.025 },
    person: { x: -1.4, z: 8, h: 2.5 },
    found: true,
    follow: false,
    mode: '',
    phase: 'Holding',
    paused: false,
    action: '',
    actionAt: 0,
    actionEnd: 0,
    missed: 0,
    choir: null,
    prepared: false,
    pad: 'None',
    address: '',
    logs: [],
    last: null,
    lastZero: now,
    lastExit: now,
  }
}
const disruptive = new Set<Failure>([
  'Low voltage',
  'High temperature',
  'Fall',
  'Lifted',
  'Network loss',
  'GameSir',
  'Original console',
  'AI control',
  'Maintenance',
  'Unknown owner',
  'Bridge crash',
  'Motion offline',
  'Joint offline',
  'Stale telemetry',
  'Frozen video',
  'Camera busy',
])
const external = new Set<Failure>([
  'GameSir',
  'Original console',
  'AI control',
  'Maintenance',
  'Unknown owner',
])
const torqueOff = (d: Duck) =>
  !d.torque && jointIds.every((id) => d.joints.some((j) => j.id === id && j.torque === false))
const moving = (d: Duck) => Object.values(d.vel).some((n) => n !== 0)
export function blocker(d: Duck) {
  if (!d.online) return 'Duck offline'
  if (d.external) return d.external + ' has control'
  if (d.fault && disruptive.has(d.fault)) return d.fault
  if (!d.service) return 'Motion service unavailable'
  if (!d.calibrated || !d.model) return 'Check calibration and model'
  if (!d.imu || d.fall || d.lifted) return 'Check balance and IMU'
  if (d.joints.some((j) => j.actual === null)) return 'Missing joint feedback'
  if (d.now - d.sampled > limits.stale) return 'Stale telemetry'
  if (d.choir) return 'Leave the chorus first'
  return ''
}
export function choirBlock(d: Duck, preparing = false) {
  return (
    blocker(d) ||
    (['Missing audio', 'BLE unavailable', 'Audio busy', 'Incompatible version'].includes(d.fault)
      ? d.fault
      : d.mode || d.owner || d.action
        ? 'Stop driving first'
        : !preparing && !d.prepared
          ? 'Prepare first'
          : '')
  )
}
export class Device {
  d: Duck
  private sequences = new Map<string, number>()
  private receipts = new Map<string, Receipt>()
  private lastInput = 0
  private lastPulse = 0
  private actionId = ''
  private requesterAt = 0
  private requestNear = false
  private remote = false
  private gait = 0
  // A telemetry outage hides feedback without resetting the simulated servo.
  private readonly offlineAngles: Record<number, number> = {}
  private battery = 7.98
  private targetYaw = 0
  // At rest the seated head follows the trunk. A directed gaze, including
  // an explicit zero pitch, is an angle relative to the horizon.
  private targetPitch?: number
  private seed: number
  private sessionForChoir = ''
  private choirPulse = 0
  private trackingSince = 0
  private resumeAt = 0
  private turnUntil = 0
  private lastSummary = 0
  private bench?: Pick<Duck, 'ball' | 'pose'>
  private lastPhase = ''
  private simClock = 0
  constructor(id: string, skin: Skin, now = 0, seed = 1337) {
    this.d = initial(id, skin, now)
    this.seed = seed
    this.log('bridge', this.d.online ? 'Simulated Bridge online · ' + skin : 'Last seen · offline')
  }
  private rng() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  private log(source: Source, text: string, level: Level = 'info') {
    const d = this.d
    d.logs.push({ time: d.now, level, source, text })
    if (d.logs.length > 1000) d.logs.splice(0, d.logs.length - 1000)
  }
  private record(r: Receipt) {
    this.d.last = r
    this.receipts.set(r.id, r)
    if (this.receipts.size > 512) this.receipts.delete(this.receipts.keys().next().value as string)
    this.log(
      'motion',
      r.op + ' · ' + r.stage + ' · ' + r.reason,
      r.stage === 'rejected' ? 'warning' : 'info',
    )
    return r
  }
  private zero() {
    this.d.vel = zero()
    this.d.lastZero = this.d.now
  }
  private clearMode(note: string) {
    const d = this.d
    this.zero()
    if (d.mode || d.choir) this.log('motion', (d.mode || 'Chorus') + ' ended · ' + note)
    d.lastExit = d.now
    if (this.bench) {
      d.ball = this.bench.ball
      d.pose = this.bench.pose
      this.targetYaw = d.pose.yaw
      this.targetPitch = d.pose.pitch
      this.bench = undefined
      delete d.soccer
    }
    d.mode = ''
    d.paused = false
    d.follow = false
    d.choir = null
    this.sessionForChoir = ''
    this.lastPhase = ''
    d.phase = 'Holding'
    this.resumeAt = 0
    this.turnUntil = 0
  }
  stop(note: string) {
    const d = this.d
    this.clearMode(note)
    // Cancelling during the settle window must not replay a rise or drop.
    // Keep the nearest supported pose, even before the completion receipt.
    if (d.action === 'Sit' || (d.sitting && (d.action === 'Stand' || d.action === 'HOME'))) {
      d.sitting = (d.pose.shift?.up ?? 0) < -0.27
    }
    if (d.action)
      this.record({
        id: this.actionId,
        op: 'action',
        stage: 'rejected',
        reason: d.action + ' interrupted',
        at: d.now,
      })
    d.action = ''
    d.actionEnd = 0
    d.gen++
    d.owner = ''
    d.requester = ''
    this.remote = false
    this.log('motion', 'Zero speed · ' + note)
  }
  detach(session: string, now = this.d.now) {
    this.tick(now)
    const d = this.d
    if (d.owner === session || this.sessionForChoir === session) this.stop('Terminal disconnected')
    if (d.requester === session) d.requester = ''
    d.viewers = d.viewers.filter((v) => v !== session)
    this.sequences.delete(session)
  }
  private take(s: Role) {
    this.zero()
    this.d.gen++
    this.d.owner = s.session
    this.d.requester = ''
    this.lastPulse = this.d.now
    this.remote = !s.near
  }
  private applyFault(fault: Failure | '') {
    const d = this.d,
      old = d.fault
    if (fault === 'Packet disorder') d.missed++
    if (
      fault &&
      (disruptive.has(fault) ||
        (d.mode === 'Explore' && fault === 'Missing ToF') ||
        (d.choir &&
          ['BLE unavailable', 'Missing audio', 'Audio busy', 'Incompatible version'].includes(fault)))
    )
      this.stop('Protection · ' + fault)
    if (fault === 'Bridge crash' || fault === 'Network loss' || fault === 'Motion offline') d.viewers = []
    d.fault = fault
    d.external = fault && external.has(fault) ? fault : ''
    if (fault === 'GameSir') {
      d.pad = 'Ready'
      d.address ||= '2F:41'
    } else if (old === 'GameSir' || d.pad === 'Ready') d.pad = 'Saved'
    if (fault === 'HID failure') d.pad = 'Bluetooth'
    if (fault === 'Virtual input failure') d.pad = 'HID'
    d.online = fault !== 'Bridge crash' && fault !== 'Network loss'
    d.service = d.online && fault !== 'Motion offline'
    d.fall = fault === 'Fall'
    d.lifted = fault === 'Lifted'
    d.tof = fault === 'Missing ToF' ? null : rangeGrid(d.pose)
    if (old === 'Bridge crash' && !fault) {
      d.boot = d.now
      d.gen++
    }
    if (fault !== 'Frozen video' && fault !== 'Camera busy') d.frame = d.now
    if (!fault) d.sampled = d.now
    this.lastSummary = -1000
    this.log(
      fault === 'GameSir'
        ? 'gamepad'
        : fault === 'Network loss'
          ? 'network'
          : fault === 'Camera busy' || fault === 'Frozen video'
            ? 'camera'
            : 'bridge',
      fault || 'Recovered · view only',
      fault ? 'warning' : 'info',
    )
  }
  command(c: Command, s: Role, now = this.d.now): Receipt {
    this.tick(now)
    const d = this.d
    const ack = (stage: Receipt['stage'], reason: string, quiet = false): Receipt => {
      const r = { id: c?.id || '', op: c?.op || 'query', stage, reason, at: d.now }
      return quiet ? r : this.record(r)
    }
    const no = (why: string, quiet = false) => ack('rejected', why, quiet)
    const ok = (why: string, quiet = false) => ack('executed', why, quiet)
    if (!valid(c) || !s.session || c.duck !== d.id || c.session !== s.session)
      return no('Invalid session or duck', true)
    const { op, data: a } = c
    // A rejected retry must not replace the result that a later query will read.
    const duplicate = this.receipts.has(c.id)
    if (c.at > d.now + limits.grace || d.now - c.at > Math.min(c.ttl, op === 'drive' ? 245 : 1000))
      return no('Expired input', duplicate)
    if (c.gen !== d.gen) return no('Old control generation', duplicate)
    const seq = this.sequences.get(s.session) || 0
    if (c.seq <= seq) return no('Out of order', duplicate)
    this.sequences.set(s.session, c.seq)
    if (op === 'query') {
      const found = this.receipts.get(a.value || '')
      return found
        ? { ...found, replyTo: c.id }
        : ack('unknown', 'No receipt. Check before repeating.', true)
    }
    if (duplicate) return no('Duplicate action', true)
    if (op === 'fault' || op === 'recover' || op === 'restart') {
      if (!s.sandbox || !s.manager) return no('Simulator manager only')
      if (op === 'fault' && !failures.includes(a.value as Failure)) return no('Unknown fault')
      if (op === 'restart') {
        this.stop('Restart')
        d.boot = d.now
        d.viewers = []
      }
      this.applyFault(op === 'fault' ? (a.value as Failure) : '')
      if (op === 'fault' && a.value === 'Packet disorder') {
        const delayed = { ...c, seq: c.seq - 1, op: 'drive' as const, data: { y: 1 } }
        if (delayed.seq > 0) this.command(delayed, s)
      }
      this.tick(d.now)
      return ok(d.fault || 'Online · view only')
    }
    if (!d.online) return ack('unknown', 'Stop unconfirmed. Check on site.')
    if (op === 'stop') {
      if (d.external) return no(d.external + ' controls this duck. Stop locally.')
      this.stop('Farm stopped')
      return ok('Stopped · holding')
    }
    if (op === 'release') {
      if (d.owner === s.session) this.stop('Released')
      if (d.requester === s.session) d.requester = ''
      return ok('View only')
    }
    if (op === 'camera') {
      if (a.enable && d.fault === 'Camera busy') return no('Camera busy')
      d.viewers = d.viewers.filter((x) => x !== s.session)
      if (a.enable) d.viewers.push(s.session)
      else if (d.owner === s.session && this.remote) this.stop('Preview closed')
      if (!a.enable && d.requester === s.session && !this.requestNear) d.requester = ''
      this.log('camera', a.enable ? 'Preview opened' : 'Preview closed')
      return ok(a.enable ? 'Streaming' : 'Unsubscribed', true)
    }
    if (op === 'pulse' && d.choir && s.session === this.sessionForChoir) {
      this.choirPulse = d.now
      return ok('Beat', true)
    }
    if (op === 'leave') {
      if (!d.choir || a.value !== d.choir.group || s.session !== this.sessionForChoir)
        return no('Not in this chorus')
      this.clearMode('Left chorus')
      return ok('Left chorus')
    }
    if (op === 'sync') {
      if (
        !d.choir ||
        a.value !== d.choir.group ||
        s.session !== this.sessionForChoir ||
        ![1, 2, 3].includes(a.count || 0)
      )
        return no('Chorus mismatch')
      d.choir.count = a.count || 1
      return ok(d.choir.count === 1 ? 'Waiting for partner' : 'Beat shared')
    }
    if (op === 'pad') {
      if (!s.manager || !s.near) return no('Use the nearby native manager')
      if (d.choir || d.mode || d.owner) return no('Stop Farm activity first')
      // A controller reset may clear controller faults only. Preserve interlocks
      // and other input owners until the simulator explicitly clears them.
      if (
        d.fault &&
        !['GameSir', 'Scan timeout', 'HID failure', 'Virtual input failure'].includes(d.fault)
      )
        return no(d.fault)
      if (a.value === 'disconnect' && d.pad === 'Ready') {
        this.applyFault('')
        return ok('Controller disconnected')
      }
      if (a.value === 'forget' && a.confirm && d.address) {
        this.applyFault('')
        d.pad = 'None'
        d.address = ''
        return ok('Selected binding removed')
      }
      if (a.value === 'reconnect' && d.address && d.pad === 'Saved' && !d.fault && !d.external) {
        this.applyFault('GameSir')
        return ok('Reconnected')
      }
      if (!torqueOff(d) || !a.confirm || d.external)
        return no('Support this duck and verify torque is off')
      if (a.value === 'Found' && d.fault === 'Scan timeout')
        return no('Scan timed out. Check fast flash and scan again.')
      if (a.value === 'HID' && d.fault === 'HID failure')
        return no('No physical HID. Repair the Bluetooth input.')
      if (a.value === 'Ready' && d.fault === 'Virtual input failure')
        return no('Virtual Xbox input missing. Repair the input service.')
      if (a.value === 'repair' && d.address) {
        this.applyFault('')
        d.pad = 'Bluetooth'
        return ok('Input service restarted')
      }
      const next = a.value as Pad
      if (
        !(next === 'Slow flash' && ['Saved', 'None'].includes(d.pad)) &&
        !(next === 'Fast flash' && ['None', 'Saved', 'Slow flash'].includes(d.pad)) &&
        !(padSteps.indexOf(next) === padSteps.indexOf(d.pad) + 1 && next !== 'Saved')
      )
        return no('Check the previous controller step')
      if (next === 'Bluetooth') {
        if (![1, 2].includes(a.start || 0)) return no('Choose a candidate')
        d.address = a.start === 2 ? '4B:9A' : '2F:41'
      }
      d.pad = next
      if (next === 'Ready') this.applyFault('GameSir')
      this.log('gamepad', next)
      return ok(next)
    }
    if (op === 'relax' || op === 'prepare' || op === 'join') {
      if (!s.near || !a.confirm) return no('Confirm that you are beside this duck')
      const problem = choirBlock(d, op !== 'join')
      if (problem && !(op === 'relax' && !blocker(d) && !d.owner && !d.choir && !d.mode && !d.action))
        return no(problem)
      if (op === 'relax') {
        d.torque = false
        d.walk = false
        d.home = false
        for (const j of d.joints) j.torque = false
        return ok('Torque off · keep supported')
      }
      if (op === 'prepare') {
        if (!torqueOff(d)) return no('Verify torque off first')
        d.prepared = true
        this.log('bridge', 'BLE and audio checked · simulated robotd restarted')
        return ok('Chorus ready · no motion')
      }
      if (
        !a.value ||
        !a.start ||
        !a.part ||
        ![1, 2, 3].includes(a.part) ||
        Math.abs(a.start - d.now) > 5000
      )
        return no('Invalid performance')
      d.choir = { group: a.value, start: a.start, part: a.part, count: 1, beat: 0 }
      d.phase = 'Waiting for partner'
      this.choirPulse = d.now
      this.sessionForChoir = s.session
      return ok('Listening · part ' + a.part)
    }
    const reason = blocker(d)
    if (reason) return no(reason)
    const live = (session: string) =>
      d.viewers.includes(session) && d.now - d.frame <= limits.video && d.walk && d.home && d.torque
    if ((op === 'claim' || op === 'request') && !s.near && !live(s.session))
      return no('Live video and on-site readiness required')
    if (op === 'claim') {
      if (d.owner || moving(d) || !a.confirm)
        return no('Check control source, clear input and confirm safe space')
      this.take(s)
      return ok('Control granted · zero speed')
    }
    if (op === 'request') {
      if (!d.owner || d.owner === s.session || d.requester || !a.confirm)
        return no('No available handoff')
      d.requester = s.session
      this.requestNear = s.near
      this.requesterAt = d.now
      return ok('Handoff requested')
    }
    if (d.owner !== s.session) return no('View only')
    if (op === 'pulse') {
      this.lastPulse = d.now
      return ok('Lease renewed', true)
    }
    this.lastPulse = d.now
    if (op === 'handoff' || op === 'decline') {
      if (!d.requester || a.value !== d.requester) return no('No current request')
      if (op === 'decline') {
        d.requester = ''
        return ok('Request declined')
      }
      if (!this.requestNear && !live(d.requester)) {
        d.requester = ''
        return no('Remote driver lost live video or walking readiness')
      }
      const next = d.requester
      this.stop('Handoff · previous lease ended')
      this.take({ ...s, session: next, near: this.requestNear })
      return ok('Handed over · zero speed')
    }
    if (this.remote && (!d.viewers.includes(s.session) || d.now - d.frame > limits.video))
      return no('Open live video to drive')
    if (d.action) return no('Action in progress')
    if (op === 'action') {
      const padAction = padActions.find((v) => v === a.value)
      const act = padAction ?? actions.find((v) => v === a.value)
      if (!act || d.mode || moving(d)) return no('Stop moving and exit the current mode')
      if (!s.near && !['Chirp', 'Nod'].includes(act)) return no('On-site action only')
      if (!d.home && !['HOME', 'Chirp'].includes(act)) return no('Return HOME first')
      if ((padAction || act.startsWith('Kick')) && !d.walk) return no('Enable walking first')
      if ((act === 'Sit' && d.sitting) || (act === 'Stand' && !d.sitting)) {
        return ok(act + ' complete')
      }
      if (act === 'Sit') {
        // A pending remote handoff must lose eligibility before descent starts.
        d.walk = false
        d.ready = false
      }
      if (act === 'Stand' || act === 'HOME') {
        this.targetYaw = 0
        this.targetPitch = undefined
      }
      d.action = act
      d.actionAt = d.now
      d.actionEnd = d.now + (act === 'HOME' && d.sitting ? actionMs.Stand : actionMs[act])
      this.actionId = c.id
      this.log('motion', 'Requested · ' + act)
      return ack('accepted', act + ' in progress')
    }
    if (op === 'walk') {
      if (!s.near || !d.home || !d.torque || d.sitting || d.mode)
        return no('Check HOME, torque and standing pose')
      d.walk = !!a.enable
      this.zero()
      return ok(d.walk ? 'Walking enabled' : 'Holding')
    }
    if (!d.torque || !d.home) return no('Return HOME to enable motion')
    if (op === 'mode') return this.mode(a, s, no, ok)
    if (op === 'target' || op === 'follow') {
      if (!s.near || !['Person', 'Laser'].includes(d.mode)) return no('Start tracking first')
      if (op === 'follow') {
        if (
          d.mode !== 'Person' ||
          (a.enable && (!a.confirm || !d.walk || !d.found || d.phase !== 'Head only'))
        )
          return no('Show both feet and confirm walking')
        d.follow = !!a.enable
        this.zero()
        return ok(d.follow ? 'Following this person' : 'Head only')
      }
      const t = d.mode === 'Laser' ? d.laser : d.person
      if (a.x !== undefined) t.x = clamp(a.x, -6.5, 6.5)
      if (a.y !== undefined) t.z = clamp(a.y, -3.5, 13.5)
      if (a.enable !== undefined) {
        d.found = a.enable
        this.trackingSince = d.now
        if (!d.found) {
          this.zero()
          d.follow = false
        }
      }
      return ok('Target updated', true)
    }
    if (d.mode && d.mode !== 'Explore') return no('End tracking first')
    if (op === 'retry' || op === 'center') {
      if (op === 'retry' && !s.sandbox) return no('Simulator game only')
      this.zero()
      this.targetYaw = 0
      this.targetPitch = undefined
      if (op === 'retry') {
        d.ball = {
          x: (this.rng() > 0.5 ? 1 : -1) * (1.65 + this.rng() * 1.1),
          z: 6.4 + this.rng() * 1.8,
          h: 0.38,
        }
      }
      return ok(op === 'retry' ? 'New target' : 'Head centered')
    }
    if (op === 'aim') {
      this.targetYaw = clamp(a.yaw || 0, -72, 72)
      this.targetPitch = clamp(a.pitch || 0, -44, 34)
      return ok('Head target', true)
    }
    if (op === 'drive') {
      if (!d.walk && (a.y || a.x || a.turn)) return no('Enable walking')
      const speed = s.near ? 0.86 : 0.36
      d.vel = {
        x: clamp(a.x || 0) * speed,
        y: clamp(a.y || 0) * speed,
        turn: clamp(a.turn || 0) * 42,
        yaw: clamp(a.yaw || 0) * 53,
        pitch: clamp(a.pitch || 0) * 42,
      }
      this.lastInput = d.now
      if (d.mode === 'Explore' && moving(d)) {
        d.paused = true
        this.resumeAt = d.now + 1300
      }
      if (!moving(d)) this.zero()
      return ok('Velocity applied', true)
    }
    return no('Unsupported operation')
  }
  private mode(a: Args, s: Role, no: (reason: string) => Receipt, ok: (reason: string) => Receipt) {
    const d = this.d
    if (a.value === 'Exit') {
      this.clearMode('Explicit stop')
      return ok('Behavior off · holding')
    }
    if (!s.near) return no('Requires on-site supervision')
    if (a.value === 'Resume' && d.mode === 'Explore' && d.paused) {
      this.zero()
      d.paused = false
      return ok('Exploring')
    }
    if (a.value === 'Replay' && d.mode === 'Football' && d.soccer) {
      if (
        !d.simulated ||
        !s.sandbox ||
        !a.confirm ||
        !d.walk ||
        !['goal', 'miss'].includes(d.soccer.step)
      )
        return no('Finish the current shot first')
      kickOff(d, a.x, a.y)
      return ok('New ball')
    }
    const mode = a.value as Mode
    if (!modes.includes(mode) || !a.confirm) return no('Confirm a clear, level area')
    if (d.mode) return no('End current behavior before switching')
    if (mode !== 'Person' && !d.walk) return no('Enable walking first')
    if (mode === 'Football' && (!d.simulated || !s.sandbox)) return no('Simulated pitch only')
    if (mode === 'Explore' && !d.tof) return no('ToF required')
    this.zero()
    d.mode = mode
    d.found = true
    d.follow = false
    d.paused = false
    this.trackingSince = d.now
    d.phase = mode === 'Explore' ? 'Exploring' : 'Waiting for frames'
    if (mode === 'Football') {
      this.bench = { ball: d.ball, pose: d.pose }
      kickOff(d, a.x, a.y)
    }
    return ok(mode + ' started')
  }
  tick(time: number) {
    const d = this.d
    const dt = clamp((time - d.now) / 1000, 0, 0.12)
    d.now = Math.max(time, d.now)
    if (d.requester && d.now - this.requesterAt > 20000) d.requester = ''
    if (d.owner && d.now - this.lastPulse >= limits.session) this.stop('Lease expired')
    if (d.choir && d.now - this.choirPulse >= limits.session) this.stop('Chorus heartbeat lost')
    if (!d.online || d.fault === 'Stale telemetry') {
      d.ready = false
      return
    }
    if (d.fault !== 'Frozen video' && d.fault !== 'Camera busy' && d.now - d.frame >= 1000 / 24)
      d.frame = d.now
    if (this.remote && d.owner && d.now - d.frame > limits.video) this.stop('Video stale')
    d.sampled = d.now
    if (moving(d) && (!d.mode || d.paused) && d.now - this.lastInput >= limits.manual) {
      this.zero()
      this.log('motion', 'Manual input expired · zero velocity')
    }
    if (d.action && d.now >= d.actionEnd) {
      const act = d.action
      if (act === 'Sit') d.sitting = true
      if (act === 'Stand' || act === 'HOME') {
        d.torque = true
        d.sitting = false
        d.home = true
        d.walk = false
      }
      d.action = ''
      this.record({
        id: this.actionId,
        op: 'action',
        stage: 'executed',
        reason: act + ' complete',
        at: d.now,
      })
    }
    if (d.mode) this.behave(dt)
    if (d.choir) {
      const choir = d.choir
      if (choir.count > 1 && d.now >= choir.start) {
        choir.beat = Math.floor((d.now - choir.start) / beatMs) % loopBeats
        d.phase = 'Singing · part ' + choir.part
      } else d.phase = choir.count === 1 ? 'Waiting for partner' : 'Listening for beat'
    }
    if ((d.choir || d.mode) && this.lastPhase !== d.phase) {
      this.log('motion', d.phase)
      this.lastPhase = d.phase
    }
    this.updatePose(dt)
    if (d.now - this.lastSummary >= 995 || !this.lastSummary) {
      this.lastSummary = d.now
      this.simClock = (d.now - d.boot) / 1000
      d.cpu = +(16 + (moving(d) ? 11 : 0) + d.viewers.length * 6 + 3 * this.rng()).toFixed(1)
      d.cpuTemp = +(40 + d.cpu * 0.21 + this.rng()).toFixed(1)
      d.hz = d.service ? +(99 + this.rng() * 2).toFixed(1) : null
      d.uptime = Math.floor(this.simClock)
      d.volts = d.fault === 'Low voltage' ? 6.24 : +this.battery.toFixed(2)
      for (const [i, j] of d.joints.entries()) {
        j.temp =
          j.actual === null
            ? null
            : d.fault === 'High temperature' && j.id === 13
              ? 78
              : Math.round(33 + this.rng() * 4 + (moving(d) ? 7 : 0))
        j.volt = j.actual === null ? null : +(d.volts + ((i % 3) - 1) * 0.01).toFixed(2)
      }
      d.hottest = Math.max(...d.joints.map((j) => j.temp || 0))
    }
    d.ready = !blocker(d) && d.walk && d.torque && d.home
  }
  private behave(dt: number) {
    const d = this.d,
      p = d.pose
    if (d.mode === 'Football') {
      if (
        !d.simulated ||
        !d.soccer ||
        !d.walk ||
        !d.home ||
        !d.torque ||
        d.now - d.frame > limits.video
      ) {
        this.stop('Football feedback unavailable')
        return
      }
      const look = playFootball(d, d.soccer, dt)
      this.targetYaw = look.yaw
      this.targetPitch = look.pitch
      return
    }
    if (d.mode === 'Explore') {
      if (!d.tof || d.fall || d.lifted) {
        this.stop('Unsafe environment')
        return
      }
      if (d.paused) {
        d.phase = 'Manual override'
        if (this.resumeAt <= d.now) d.paused = false
        else return
      }
      this.targetYaw = 0
      this.targetPitch = -9
      const blocked =
        Math.min(...d.tof) < 146 || obstacles.some((o) => Math.hypot(p.x - o.x, p.z - o.z) < o.r + 0.69)
      if (blocked && d.now > this.turnUntil) this.turnUntil = d.now + 1650
      d.phase = d.now < this.turnUntil ? 'Turning at obstacle' : 'Exploring'
      d.vel = { ...zero(), turn: d.now < this.turnUntil ? 69 : 0, y: d.now < this.turnUntil ? 0 : 0.82 }
      return
    }
    const laser = d.mode === 'Laser',
      t = laser ? d.laser : d.person
    const look = angles(p, t),
      age = d.now - this.trackingSince
    d.vel = zero()
    if (age < 260) {
      d.phase = 'Waiting for frames'
      return
    }
    if (!d.found || age < 660 || Math.abs(look.yaw) > 82) {
      d.phase = laser ? 'Searching for red dot' : 'Target lost · show the same person'
      if (!laser) d.follow = false
      this.targetYaw = clamp(this.targetYaw + dt * 29 * Math.cos((d.now - d.boot) / 770), -65, 65)
      return
    }
    this.targetYaw = clamp(look.yaw, -68, 68)
    this.targetPitch = clamp(look.pitch, -41, 30)
    if (age < 1400 || (!laser && !d.follow)) {
      d.phase = laser ? 'Dot found · head only' : 'Head only'
      return
    }
    if (laser && t.h > 0.1) {
      d.phase = 'Ground not located'
      return
    }
    d.phase =
      look.range > 1.8
        ? laser
          ? 'Ground located · following'
          : 'Following person'
        : 'In range · holding'
    if (look.range > 1.8) {
      d.vel.turn = clamp(look.yaw * 1.7, -32, 32)
      if (Math.abs(look.yaw) < 26) d.vel.y = 0.58
    }
  }
  private updatePose(dt: number) {
    const d = this.d,
      p = d.pose,
      v = d.vel
    const ms = d.now - d.actionAt
    p.heading = angle(p.heading + v.turn * dt)
    const h = p.heading * DEG
    const nx = p.x + (v.x * Math.cos(h) + v.y * Math.sin(h)) * dt
    const nz = p.z + (v.y * Math.cos(h) - v.x * Math.sin(h)) * dt
    if (d.soccer || !obstacles.some((o) => Math.hypot(nx - o.x, nz - o.z) < o.r + 0.45)) {
      p.x = clamp(nx, -6.38, 6.38)
      p.z = clamp(nz, -3.38, 13.38)
    }
    this.targetYaw = clamp(this.targetYaw + v.yaw * dt, -72, 72)
    if (v.yaw || v.pitch) {
      const start = this.targetPitch ?? (d.sitting ? p.pitch : 0)
      this.targetPitch = clamp(start + v.pitch * dt, -44, 34)
    }
    const stride = Math.min(1, Math.hypot(v.x, v.y, v.turn / 62) * 1.17)
    if (stride) this.gait += dt * (6 + stride * 4.7)
    const body = bodyMotion(d, this.gait, stride)
    // Follow the same servo response for the hips and the trunk. Never add
    // this reversible movement to field position, including on interruption.
    const response = 1 - Math.exp(-dt * 26)
    p.shift ??= { left: 0, forward: 0, up: 0 }
    for (const axis of ['left', 'forward', 'up'] as const) {
      p.shift[axis] += (body[axis] / 100 - p.shift[axis]) * response
      if (Math.abs(p.shift[axis]) < 0.00001) p.shift[axis] = 0
    }
    // Follow the shortest rotation across the wrap at 180° in a forward roll.
    p.lean = d.fall ? 69 : angle(p.lean + angle(body.lean - p.lean) * response)
    p.roll = d.fall ? -16 : p.roll + (body.roll - p.roll) * response
    const singing = d.choir && d.choir.count > 1 && d.now >= d.choir.start
    const music = d.choir ? ((d.now - d.choir.start) / beatMs) * Math.PI : 0
    const note = singing && d.choir ? noteAt(d.choir.part, d.choir.beat) : 0
    const sway = singing ? Math.cos(music / 2 + ((d.choir?.part || 1) - 1) * Math.PI) : 0
    const yaw = this.targetYaw + sway * 13
    const pitch = (this.targetPitch ?? 0) + (singing ? Math.sin(music) * 6 : 0)
    const bill = note
      ? Math.max(0, Math.sin(music * 2)) * clamp(12 + (note - 48) / 4, 12, 19)
      : d.action === 'Chirp'
        ? Math.sin((ms / actionMs.Chirp) * Math.PI) * 18
        : 0
    this.battery = Math.max(7.1, this.battery - dt * (0.000017 + 0.00018 * stride))
    // Convert the simulated camera direction to the two pitch hinges followed by yaw.
    // The camera looks right for positive yaw. Servo 32 turns left for positive angles.
    // Sit/stand already includes the neck's response to trunk pitch.
    const lean =
      padActions.some((act) => act === d.action) ||
      ((d.sitting || d.action === 'Sit') && this.targetPitch === undefined)
        ? 0
        : p.lean
    const head =
      d.fall || d.action === 'Play dead' ? lookJoints(0, 0) : lookJoints(yaw, pitch, lean, p.roll)
    const targets: Record<number, number> = {
      ...body.joints,
      30: head[30] + body.neck,
      31: head[31] + body.nod + gesture(d.action, ms),
      32: head[32] + body.pan,
      33: -p.roll * 0.72 + sway * 8 + body.tilt,
      34: bill,
    }
    for (const j of d.joints) {
      if ((j.id === 13 && d.fault === 'Joint offline') || !d.service) {
        if (j.actual !== null) this.offlineAngles[j.id] = j.actual
        j.actual = null
        j.target = null
        j.torque = null
        j.temp = null
        j.volt = null
        continue
      }
      j.at = d.now
      j.torque = d.torque
      // Reference ranges constrain generated poses only. Never trim measured feedback.
      const [min, max] = jointById[j.id].range
      j.target = +clamp(targets[j.id], min, max).toFixed(2)
      const prev = j.actual ?? this.offlineAngles[j.id] ?? homeDegrees[j.id]
      const gain = j.id >= 30 ? 1 - Math.exp(-dt * 17) : response
      j.actual = +(prev + (j.target - prev) * gain).toFixed(3)
    }
    const [neck, nod, pan] = [30, 31, 32].map((id) => d.joints.find((j) => j.id === id)?.actual ?? null)
    if (neck !== null && nod !== null && pan !== null) {
      Object.assign(p, lookDirection(neck - nod, pan, p.lean, p.roll))
    }
    if (d.tof) d.tof = rangeGrid(p)
  }
}
