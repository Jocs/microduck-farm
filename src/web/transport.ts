import { LinkStats } from '../core/connection'
import { type Command, type Notice, type Profile, valid } from '../core/protocol'
import { APIError, base, isIOS, isNative, isStorageDenied, native, unit } from './api'
import { BridgeVideo, gatherOffer, type VideoSignal } from './bridge-video'

export type PathInfo = {
  state: string
  route: string
  onsiteMac?: boolean
  storagePaused?: 'request' | 'connection'
  /** Local Mac UI only. Never read an address from a duck status or save it in the profile. */
  consoleUrl?: string
  /** At most one automatic check per LAN session and device boot, even across tab changes. */
  webpadBoot?: number
  delay: number | null
  cameraError?: 'Video connection failed' | 'No video frames received'
  frameReceived: number
  videoAt: number
  videoResumedAt: number
  frameRate: number
  bitrate: number
  stream: MediaStream | null
  since: number
  relayPercent: number | null
  failure: string
}
export function pathInfo(local = false): PathInfo {
  return {
    state: local ? 'Connected' : 'Connecting',
    route: local ? 'Local simulator' : 'Negotiating',
    delay: null,
    frameReceived: 0,
    videoAt: 0,
    videoResumedAt: 0,
    frameRate: 0,
    bitrate: 0,
    stream: null,
    since: Date.now(),
    relayPercent: null,
    failure: '',
  }
}
type Notify = (n: Notice) => void

// Bridge sleeps 650 ms between snapshots. Aim just after the next sample,
// instead of waiting a full interval on top of the age of the cached one.
export function lanPollDelay(age: number) {
  return age > 0 && age < 1000 ? Math.max(150, 720 - age) : 720
}

/** Browser tokens stay in scoped HttpOnly cookies. Native authentication stays in Rust. */
export class Transport {
  private ws?: WebSocket
  private pc?: RTCPeerConnection
  private dc?: RTCDataChannel
  private closed = false
  private retryTimer = 0
  private statsTimer = 0
  private metrics = new LinkStats()
  private timeoutTimer = 0
  private retries = 0
  private incarnation = 0
  private negotiation = 0
  private authenticated = 0
  private received = 0
  private lanSession = ''
  private sendingFrame = ''
  private wantsVideo = false
  private bridgeVideo?: BridgeVideo
  private iceServers: RTCIceServer[] = []
  private stream: MediaStream | null = null
  info = pathInfo()
  private demo: boolean
  constructor(
    private profile: Profile,
    private notify: Notify,
  ) {
    this.demo = profile.link === 'sandbox'
    void this.connect()
  }
  private update(state: string) {
    this.info.state = state
  }
  private async connect() {
    if (this.closed) return
    if (this.info.storagePaused) return this.retry()
    const i = ++this.incarnation
    this.update(this.retries ? 'Reconnecting' : 'Connecting')
    const id = this.profile.id
    try {
      if (isNative() && !this.demo) {
        const packet = await native<
          ({ available: true; session: string; consoleUrl?: string | null } | { available: false }) & {
            onsiteMac?: boolean
          }
        >('local_open', { id }).catch((error) => {
          // Falling back to a socket ticket would read the same credential.
          if (isStorageDenied(error)) throw error
          return null
        })
        if (this.closed || this.incarnation !== i) {
          if (packet?.available)
            void native('local_close', { id, session: packet.session }).catch(() => undefined)
          return
        }
        this.info.onsiteMac = !isIOS() && packet?.onsiteMac === true
        if (packet?.available) {
          this.authenticated = i
          this.retries = 0
          this.lanSession = packet.session
          this.info.route = 'Authenticated LAN'
          if (this.info.onsiteMac && this.profile.level === 'native' && packet.consoleUrl)
            this.info.consoleUrl = packet.consoleUrl
          this.update('Connected')
          this.notify({ type: 'connected', session: packet.session })
          const poll = async () => {
            if (this.closed || this.incarnation !== i) return
            try {
              const started = performance.now()
              const notice = await native<Notice>('local_status', { id, session: packet.session })
              if (this.closed || this.incarnation !== i) return
              const age = notice.type === 'state' ? notice.duck.now - notice.duck.sampled : 0
              const piloting = notice.type === 'state' && notice.duck.pilot?.enrolled
              this.timeoutTimer = window.setTimeout(
                () => void poll(),
                notice.type === 'state' && notice.duck.feedback && !document.hidden
                  ? Math.max(5, 50 - (performance.now() - started))
                  : piloting
                    ? notice.duck.owner
                      ? 85
                      : 220
                    : lanPollDelay(age),
              )
              this.notify(notice)
            } catch {
              if (this.incarnation === i) this.retry('Local link lost')
            }
          }
          void poll()
          return
        }
      }
      if (this.info.storagePaused) return this.retry()
      const ticket = isNative() ? await unit<{ key: string }>(this.demo, id, 'socket-ticket') : null
      if (this.closed || this.incarnation !== i) return
      const suffix = base(this.demo) + 'd/' + id + '/ws'
      const host = isNative() ? 'wss://microduckfarm.dev' : location.origin.replace(/^http/, 'ws')
      const ws = new WebSocket(host + suffix, ticket ? ['farm.v1', 'proof.' + ticket.key] : [])
      this.ws = ws
      this.timeoutTimer = window.setTimeout(() => this.retry('Connection timed out'), 15000)
      ws.onmessage = (e) => {
        if (this.incarnation !== i || e.data === 'pong') return
        const m = JSON.parse(e.data)
        if (m.type === 'revoked') {
          this.notify(m)
          this.close()
          return
        }
        if (m.type === 'offline') {
          clearTimeout(this.timeoutTimer)
          this.stopMedia()
          this.info.failure = 'Duck offline'
          this.update('Duck offline')
          this.notify(m)
          return
        }
        if (m.type === 'available') {
          this.stopMedia()
          clearTimeout(this.timeoutTimer)
          this.timeoutTimer = window.setTimeout(() => this.retry('Connection timed out'), 15000)
          const attempt = this.negotiation
          void this.rtc(attempt).catch((error) => {
            if (attempt === this.negotiation) this.retry('Media negotiation failed', error)
          })
          return
        }
        if (m.type === 'rtc') {
          const pc = this.pc
          void pc?.setRemoteDescription(m.sdp).catch(() => {
            if (pc === this.pc) this.retry('Peer rejected video')
          })
          return
        }
        if (m.type === 'connected') this.authenticated = i
        if (m.type === 'connected' && this.demo) {
          clearTimeout(this.timeoutTimer)
          this.info.route = 'Shared simulator'
          this.update('Connected')
          this.retries = 0
          this.statsTimer = window.setInterval(() => {
            if (ws.readyState === 1 && performance.now() - this.received > 550)
              ws.send('{"type":"refresh"}')
          }, 700)
        }
        if (m.type === 'state') this.received = performance.now()
        this.notify(m)
      }
      ws.onclose = (e) => {
        if (i !== this.incarnation || this.closed) return
        if (e.code === 4003) {
          this.notify({ type: 'revoked' })
          this.close()
        } else this.retry('Link interrupted')
      }
      ws.onerror = () => {
        if (i === this.incarnation && !this.closed) void this.diagnose(i)
      }
    } catch (e) {
      if (this.incarnation !== i) return
      if (e instanceof Error && /revoked|authorization missing|unknown duck/i.test(e.message)) {
        this.notify({ type: 'revoked' })
        this.close()
      } else this.retry('Check network', e)
    }
  }
  private async diagnose(i: number) {
    try {
      await unit(this.demo, this.profile.id, 'status')
    } catch (e) {
      if (isStorageDenied(e) && i >= this.authenticated) return this.retry('Check network', e)
      if (
        e instanceof APIError &&
        [403, 404].includes(e.status) &&
        // A newer successful connection supersedes earlier status failures.
        i >= this.authenticated &&
        !this.closed
      ) {
        this.notify({ type: 'revoked' })
        this.close()
      }
    }
  }
  private async rtc(attempt: number) {
    this.update('Checking direct path')
    const config = await unit<{ iceServers: RTCIceServer[]; relay: boolean }>(
      false,
      this.profile.id,
      'turn',
    )
    if (attempt !== this.negotiation || this.closed) return
    this.iceServers = config.iceServers
    const pc = new RTCPeerConnection({ iceServers: config.iceServers })
    this.pc = pc
    if (this.wantsVideo) pc.addTransceiver('video', { direction: 'recvonly' })
    const dc = pc.createDataChannel('farm.v1')
    this.dc = dc
    pc.ontrack = (e) => {
      if (pc !== this.pc) return
      this.stream = e.streams[0] || new MediaStream([e.track])
      e.track.enabled = this.wantsVideo
      if (this.wantsVideo) this.info.stream = this.stream
    }
    dc.onopen = () => {
      if (pc !== this.pc) return
      clearTimeout(this.timeoutTimer)
      this.retries = 0
      this.received = performance.now()
      this.update('Connected')
      this.statsTimer = window.setInterval(() => void this.stats(pc), 1000)
    }
    dc.onmessage = (e) => {
      if (pc !== this.pc) return
      const notice: Notice | VideoSignal = JSON.parse(e.data)
      if (notice.type === 'camera') {
        this.bridgeVideo?.answer(notice)
        return
      }
      if (notice.type === 'state') this.received = performance.now()
      this.notify(notice)
    }
    pc.onconnectionstatechange = () => {
      if (pc === this.pc && ['disconnected', 'failed', 'closed'].includes(pc.connectionState))
        this.retry(config.relay ? 'Direct and relay failed' : 'Peer unavailable · relay not configured')
    }
    await gatherOffer(pc)
    if (pc === this.pc && this.ws?.readyState === 1)
      this.ws.send(JSON.stringify({ type: 'rtc', sdp: pc.localDescription }))
  }
  private async stats(pc: RTCPeerConnection) {
    if (pc !== this.pc) return
    if (performance.now() - this.received > 3700) {
      this.retry('Telemetry unavailable')
      return
    }
    const report = await pc.getStats().catch(() => null)
    if (pc !== this.pc) return
    if (!report) {
      this.info.failure = 'Connection statistics unavailable'
      this.metrics.disconnect()
      return
    }
    let selected: string | undefined
    let fallback: string | undefined
    let bytes = 0
    report.forEach((r) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) selected = r.selectedCandidatePairId
      if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) fallback = r.id
    })
    const pair = report.get(selected || fallback || '')
    const a = report.get(pair?.localCandidateId)?.candidateType
    const b = report.get(pair?.remoteCandidateId)?.candidateType
    const relay = a === 'relay' || b === 'relay'
    if (!pair || (!relay && (!a || !b))) {
      this.metrics.disconnect()
      this.info.route = 'ICE path unknown'
      this.info.delay = null
      this.info.bitrate = 0
      return
    }
    this.info.route = relay
      ? 'TURN relay'
      : a === 'host' && b === 'host'
        ? 'Direct · host pair'
        : 'Direct · ICE'
    this.info.delay =
      pair.currentRoundTripTime == null ? null : Math.round(pair.currentRoundTripTime * 1000)
    report.forEach((r) => {
      if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) {
        this.info.frameRate = this.wantsVideo ? r.framesPerSecond || 0 : 0
        bytes += r.bytesReceived || 0
      }
    })
    const { bitrate, relayPercent } = this.metrics.sample(performance.now(), relay, bytes)
    if (!this.bridgeVideo) this.info.bitrate = this.wantsVideo ? bitrate : 0
    this.info.relayPercent = relayPercent
  }
  requestCamera(open: boolean, bridge = false) {
    if (bridge && open) {
      this.bridgeVideo ??= new BridgeVideo(this.info, async (request) => {
        if (this.lanSession)
          return native<VideoSignal>('local_camera', {
            id: this.profile.id,
            session: this.lanSession,
            request,
          })
        if (this.dc?.readyState !== 'open') throw new Error('Video session closed')
        this.dc.send(JSON.stringify(request))
      })
      this.bridgeVideo.open(this.lanSession ? [] : this.iceServers)
      return
    }
    if (!open) this.bridgeVideo?.close()

    this.wantsVideo = open
    if (!open) {
      this.info.stream = null
      this.info.frameReceived = 0
      this.info.videoAt = 0
      this.info.frameRate = 0
      this.info.bitrate = 0
    }
    for (const track of this.stream?.getVideoTracks() || []) track.enabled = open
    if (open && this.stream) this.info.stream = this.stream
    if (open && this.pc && !this.stream && !this.demo && !this.pc.getTransceivers().length)
      this.retry('Opening video')
  }
  send(c: Command) {
    if (this.closed || !valid(c)) return false
    if (this.demo && this.ws?.readyState === 1) {
      if (c.op === 'drive' && this.ws.bufferedAmount > 8000) return false
      this.ws.send(JSON.stringify(c))
      return true
    }
    if (this.info.route === 'Authenticated LAN') {
      const i = this.incarnation
      // Do not queue a trail of nonzero stick positions behind a slow LAN
      // request. A neutral or stop can always overtake an outstanding frame.
      const frame = c.op === 'drive' && Object.values(c.data).some(Boolean)
      if (this.sendingFrame && (frame || c.op === 'pulse')) return true
      if (frame) this.sendingFrame = c.id
      void native<Notice>('local_intent', { id: this.profile.id, command: c })
        .then((notice) => {
          if (i === this.incarnation) this.notify(notice)
        })
        .catch(() => {
          if (i === this.incarnation) this.retry('Local connection unavailable')
        })
        .finally(() => {
          if (this.sendingFrame === c.id) this.sendingFrame = ''
        })
      return true
    }
    if (this.dc?.readyState === 'open') {
      if (this.dc.bufferedAmount > 8192 && c.op !== 'stop' && c.op !== 'release') {
        this.update('Network congested · release controls')
        return false
      }
      this.dc.send(JSON.stringify(c))
      return true
    }
    return false
  }
  private stopMedia() {
    ++this.negotiation
    this.bridgeVideo?.close()
    this.bridgeVideo = undefined
    this.iceServers = []
    clearInterval(this.statsTimer)
    const pc = this.pc
    this.pc = undefined
    this.dc?.close()
    this.dc = undefined
    pc?.close()
    for (const track of this.stream?.getTracks() || []) track.stop()
    this.stream = null
    this.info.stream = null
    this.info.frameReceived = 0
    this.info.videoAt = 0
    this.metrics.disconnect()
    this.info.bitrate = 0
    this.info.frameRate = 0
    this.info.delay = null
  }
  private teardown() {
    ++this.incarnation
    delete this.info.consoleUrl
    delete this.info.webpadBoot
    clearTimeout(this.timeoutTimer)
    clearTimeout(this.retryTimer)
    this.stopMedia()
    if (this.lanSession) {
      const session = this.lanSession
      this.lanSession = ''
      const i = this.incarnation
      void native('local_close', { id: this.profile.id, session }).catch(() => {
        if (i === this.incarnation) this.info.state = 'Session closing · waiting for expiry'
      })
    }
    this.ws?.close()
    this.ws = undefined
  }
  retry(reason = 'Reconnecting', error?: unknown) {
    if (this.closed) return
    this.teardown()
    this.info.route = 'Negotiating'
    if (this.info.storagePaused || isStorageDenied(error)) {
      this.info.storagePaused = 'connection'
      this.info.failure = 'Secure storage paused'
      this.update(this.info.failure)
      this.notify({ type: 'offline' })
      return
    }
    if (!['Reconnecting', 'Opening video'].includes(reason)) this.info.failure = reason
    this.update(reason)
    this.notify({ type: 'offline' })
    this.retryTimer = window.setTimeout(
      () => void this.connect(),
      Math.min(12000, 420 * 2 ** this.retries++),
    )
  }
  resumeStorage() {
    if (this.closed || !this.info.storagePaused) return
    const reconnect = this.info.storagePaused === 'connection'
    delete this.info.storagePaused
    // A failed terminal-list lookup does not invalidate an existing LAN link.
    if (!reconnect) return
    this.info.failure = ''
    this.retries = 0
    void this.connect()
  }
  async leave() {
    const ws = this.ws
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      this.close()
      return
    }
    this.closed = true
    // Let the client finish the closing handshake before invalidating its grant.
    // This also prevents the last control packet from racing an HTTP removal.
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(limit)
        resolve()
      }
      const limit = window.setTimeout(finish, 1600)
      ws.addEventListener('close', finish, { once: true })
      if (ws.readyState === WebSocket.OPEN) ws.close(1000, 'Terminal leaving')
      else if (ws.readyState === WebSocket.CONNECTING)
        ws.addEventListener('open', () => ws.close(1000, 'Terminal leaving'), { once: true })
    })
    this.teardown()
  }
  close() {
    this.closed = true
    this.teardown()
  }
}
