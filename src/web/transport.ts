import { LinkStats, selectedPath } from '../core/connection'
import { type Command, type Notice, type Profile, valid } from '../core/protocol'
import { APIError, base, isIOS, isMacWindow, isNative, isStorageDenied, native, unit } from './api'
import { BridgeVideo, gatherOffer, type VideoSignal } from './bridge-video'
import { readRemoteState, RemoteDiagnostics } from './remote-state'

export type PathInfo = {
  state: string
  route: string
  videoRoute?: string
  lastVideoRoute?: string
  iosPilot?: boolean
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

// A full LAN snapshot includes all 15 joints. While idle, target 15 Hz
// instead of repeatedly asking ZERO for the same summary at 20 Hz.
// Keep the fast path for driving and when a sample is nearing expiry.
export function feedbackPollDelay(occupied: boolean, age: number, elapsed: number) {
  const idle = !occupied && age >= 0 && age + elapsed < 500
  return Math.max(5, (idle ? 65 : 50) - elapsed)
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
  private phonePaired = false
  private retryViaRelay = false
  private passive = true
  private waitingForState = false
  private lanSession = ''
  private sendingFrame = ''
  private axes = new Set<string>()
  private lastAxisAt = -Infinity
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
            phonePaired?: boolean
            iosPilot?: boolean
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
        this.phonePaired = (isIOS() || isMacWindow()) && packet?.phonePaired === true
        this.info.iosPilot = isIOS() && packet?.iosPilot === true && packet.available
        this.info.onsiteMac = !isIOS() && packet?.onsiteMac === true
        if (packet?.available) {
          this.authenticated = i
          this.retries = 0
          this.lanSession = packet.session
          this.info.route = 'Authenticated LAN'
          this.info.failure = ''
          if (
            this.info.onsiteMac &&
            (this.profile.level === 'native' || this.profile.level === 'operator') &&
            packet.consoleUrl
          )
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
                  ? feedbackPollDelay(
                      !!(notice.duck.owner || notice.duck.requester || notice.duck.pilot?.pending),
                      age + (notice.duck.motionReport?.sourceAgeMs ?? Infinity),
                      performance.now() - started,
                    )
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
          if (this.phonePaired && this.profile.level !== 'operator')
            return this.retry('Control session ended')
          this.notify(m)
          this.close()
          return
        }
        if (m.type === 'offline') {
          clearTimeout(this.timeoutTimer)
          this.stopMedia()
          this.info.failure = 'Duck offline'
          this.update('Duck offline')
          // A live signaling socket need not send another event when
          // Wi-Fi returns. Periodically check for the pinned LAN peer.
          if (isIOS() && !this.demo) {
            this.timeoutTimer = window.setTimeout(() => {
              if (i === this.incarnation) this.retry('Duck offline')
            }, 12000)
          }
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
          if (pc && !pc.remoteDescription && this.dc?.readyState !== 'open') {
            clearTimeout(this.timeoutTimer)
            this.timeoutTimer = window.setTimeout(() => {
              if (this.pc === pc) this.retry('WebRTC data channel timed out')
            }, 15000)
          }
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
          if (this.phonePaired && this.profile.level !== 'operator')
            return this.retry('Control session ended')
          this.notify({ type: 'revoked' })
          this.close()
        } else this.retry('Link interrupted')
      }
      ws.onerror = () => {
        if (i === this.incarnation && !this.closed) void this.diagnose(i)
      }
    } catch (e) {
      if (this.incarnation !== i) return
      if (this.phonePaired || this.profile.level === 'operator') return this.retry('Check network', e)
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
        !this.phonePaired &&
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
    const tls = config.iceServers.flatMap((server) => {
      const urls = [server.urls].flat().filter((url) => /^turns:.*:443\?transport=tcp$/.test(url))
      return urls.length ? [{ ...server, urls }] : []
    })
    const fallback = this.retryViaRelay && config.relay && tls.length > 0
    this.iceServers = fallback ? tls : config.iceServers
    if (fallback) this.update('Trying secure relay')
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceTransportPolicy: fallback ? 'relay' : 'all',
    })
    this.pc = pc
    // Alternate only after a failed attempt. Never replay a grant or input.
    this.retryViaRelay = !fallback && config.relay && tls.length > 0
    clearTimeout(this.timeoutTimer)
    this.timeoutTimer = window.setTimeout(() => {
      if (pc === this.pc) this.retry('Bridge answer timed out')
    }, 15000)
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
      // An open channel may still stall before the first full snapshot.
      // Keep the alternate route available until a manual/network restart.
      this.received = performance.now()
      this.update('Waiting for telemetry')
      this.statsTimer = window.setInterval(() => void this.stats(pc), 1000)
    }
    dc.onclose = () => {
      if (pc === this.pc) this.retry('Link interrupted')
    }
    let latest = -1
    const receive = (notice: Notice | VideoSignal) => {
      if (pc !== this.pc) return
      if (notice.type === 'camera') {
        this.bridgeVideo?.answer(notice)
        return
      }
      if (notice.type === 'state') {
        // Both streams can briefly overlap at startup. A late packet must
        // neither roll back the UI nor refresh the telemetry watchdog.
        if (notice.duck.now <= latest) return
        latest = notice.duck.now
        this.retries = 0
        this.waitingForState = false
        if (notice.duck.owner || notice.duck.requester) this.passive = false
        if (this.info.state === 'Waiting for telemetry') {
          this.info.failure = ''
          this.update('Connected')
        }
        this.received = performance.now()
        // Older Bridges may advertise a remote permit. Only the pinned LAN
        // session may supply hardware pilot state to this client.
        if (!notice.duck.simulated) delete notice.duck.pilot
      }
      this.notify(notice)
    }
    dc.onmessage = (e) => receive(JSON.parse(e.data))
    if (isNative() && this.profile.link === 'bridge' && typeof DecompressionStream === 'function') {
      const diagnostics = new RemoteDiagnostics()
      const status = pc.createDataChannel('farm.state.gzip.v1', {
        ordered: false,
        maxRetransmits: 1,
        protocol: 'farm.split.v1',
      })
      status.binaryType = 'arraybuffer'
      let decoding = 0
      status.onmessage = (e) => {
        if (pc !== this.pc || dc.readyState !== 'open' || decoding >= 3) return
        decoding++
        void readRemoteState(e.data, this.profile.id, diagnostics)
          .then((notice) => {
            if (status.readyState === 'open') receive(notice)
          })
          .catch(() => status.close())
          .finally(() => decoding--)
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc === this.pc && ['disconnected', 'failed', 'closed'].includes(pc.connectionState))
        this.retry(config.relay ? 'Direct and relay failed' : 'Peer unavailable · relay not configured')
    }
    await gatherOffer(pc)
    if (pc === this.pc && this.ws?.readyState === 1) {
      // Waiting for the Bridge's own TURN allocation starts after our
      // complete offer has left the phone, not while gathering it.
      clearTimeout(this.timeoutTimer)
      this.timeoutTimer = window.setTimeout(() => {
        if (pc === this.pc) this.retry('Bridge answer timed out')
      }, 15000)
      this.ws.send(JSON.stringify({ type: 'rtc', sdp: pc.localDescription }))
    }
  }
  private async stats(pc: RTCPeerConnection) {
    if (pc !== this.pc) return
    const gap = performance.now() - this.received
    if (gap > 3700) {
      // Discard stale readings immediately. Only an idle viewer may keep
      // the transport while waiting for a fresh state after a network stall.
      if (!this.passive || this.info.videoRoute || this.dc?.readyState !== 'open' || gap > 12000) {
        this.retry('Telemetry unavailable')
      } else if (!this.waitingForState) {
        this.waitingForState = true
        this.update('Waiting for telemetry')
        this.notify({ type: 'offline' })
      }
      return
    }
    const report = await pc.getStats().catch(() => null)
    if (pc !== this.pc) return
    if (!report) {
      this.info.failure = 'Connection statistics unavailable'
      this.metrics.disconnect()
      return
    }
    const path = selectedPath(report)
    if (!path) {
      this.metrics.disconnect()
      this.info.route = 'ICE path unknown'
      this.info.delay = null
      if (!this.bridgeVideo) this.info.bitrate = 0
      return
    }
    const { route, delay, relay } = path
    this.info.route = route
    this.info.delay = delay
    let bytes = 0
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
      // Send only freshly sampled axes. One slow acknowledgement must not
      // consume the 205 ms watchdog. Bound concurrency, never queue/replay
      // old stick positions, and always let neutral/stop pass immediately.
      const frame = c.op === 'drive' && Object.values(c.data).some(Boolean)
      const axis = frame && (!c.data.value || c.data.value === 'head')
      if ((this.sendingFrame || this.axes.size) && (c.op === 'pulse' || (frame && !axis))) return true
      if (axis) {
        const now = performance.now()
        if (this.sendingFrame || this.axes.size >= 2 || now - this.lastAxisAt < 35) return true
        this.axes.add(c.id)
        this.lastAxisAt = now
      } else if (frame) this.sendingFrame = c.id
      else if (c.op === 'drive') this.lastAxisAt = -Infinity
      void native<Notice>('local_intent', { id: this.profile.id, command: c })
        .then((notice) => {
          if (i === this.incarnation) this.notify(notice)
        })
        .catch(() => {
          if (i === this.incarnation) this.retry('Local connection unavailable')
        })
        .finally(() => {
          this.axes.delete(c.id)
          if (this.sendingFrame === c.id) this.sendingFrame = ''
        })
      return true
    }
    if (this.dc?.readyState === 'open') {
      if (
        this.profile.link === 'bridge' &&
        (this.phonePaired || this.profile.level === 'operator' || this.profile.level === 'native')
      )
        return false
      if (this.waitingForState && c.op !== 'stop' && c.op !== 'release') return false
      this.passive = false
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
    this.passive = true
    this.waitingForState = false
    this.axes.clear()
    this.lastAxisAt = -Infinity
    this.sendingFrame = ''
    ++this.negotiation
    this.bridgeVideo?.close()
    this.bridgeVideo = undefined
    delete this.info.videoRoute
    delete this.info.lastVideoRoute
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
    delete this.info.iosPilot
    delete this.info.onsiteMac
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
  restart() {
    if (this.closed || this.info.storagePaused) return
    this.retries = 0
    this.retryViaRelay = false
    this.info.failure = ''
    this.retry()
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
