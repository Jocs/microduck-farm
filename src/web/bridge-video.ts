import { selectedPath } from '../core/connection'
import type { PathInfo } from './transport'

export type VideoSignal = {
  type: 'camera'
  revision: number
  sdp?: RTCSessionDescriptionInit
  enable?: boolean
}

// Both peers use a single offer containing gathered candidates (no trickle).
export async function gatherOffer(pc: RTCPeerConnection) {
  await pc.setLocalDescription(await pc.createOffer())
  if (pc.iceGatheringState === 'complete') return
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      pc.onicegatheringstatechange = null
      resolve()
    }
    const timer = setTimeout(finish, 5500)
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') finish()
    }
  })
}

// Keep media separate from telemetry and the Mac lease. Both LAN and remote
// peers authenticate through the existing session, never through a video URL.
export class BridgeVideo {
  private pc?: RTCPeerConnection
  private revision = 0
  private deadline = 0
  private report = 0
  private offered = false

  constructor(
    private info: PathInfo,
    private send: (request: VideoSignal) => Promise<VideoSignal | undefined>,
  ) {}
  open(iceServers: RTCIceServer[]) {
    // A manual retry can precede the old peer's disconnect event.
    if (this.pc) this.close()
    this.info.videoRoute = 'Negotiating'
    delete this.info.lastVideoRoute
    this.info.cameraError = undefined
    const revision = ++this.revision
    this.deadline = window.setTimeout(() => this.fail(revision, 'No video frames received'), 30000)
    void this.offer(iceServers, revision).catch(() => this.fail(revision))
  }
  private async offer(iceServers: RTCIceServer[], revision: number) {
    const pc = new RTCPeerConnection({ iceServers })
    this.pc = pc
    pc.addTransceiver('video', { direction: 'recvonly' })
    pc.ontrack = (e) => {
      if (pc !== this.pc || e.track.kind !== 'video') return
      this.info.stream = e.streams[0] || new MediaStream([e.track])
      e.track.onended = () => this.fail(revision)
    }
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return
      if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) this.fail(revision)
    }
    await gatherOffer(pc)
    if (this.pc !== pc || !pc.localDescription) return
    this.offered = true
    const reply = await this.send({
      type: 'camera',
      enable: true,
      revision,
      sdp: pc.localDescription.toJSON(),
    })
    if (reply) this.answer(reply)
  }
  answer({ revision, sdp }: VideoSignal) {
    const pc = this.pc
    if (revision !== this.revision || !pc || this.report) return
    if (sdp?.type !== 'answer') return this.fail(revision)
    void pc.setRemoteDescription(sdp).catch(() => this.fail(revision))
    let bytes = 0
    let frames = 0
    let when = performance.now()
    const sample = async () => {
      if (this.info.frameReceived) clearTimeout(this.deadline)
      const stats = await pc.getStats().catch(() => null)
      if (pc !== this.pc) return
      const path = stats && selectedPath(stats)
      this.info.videoRoute = path?.route ?? 'ICE path unknown'
      if (path) this.info.lastVideoRoute = path.route
      if (!stats) return
      stats.forEach((row) => {
        if (row.type !== 'inbound-rtp' || (row.kind || row.mediaType) !== 'video') return
        const now = performance.now()
        const elapsed = Math.max(1, now - when)
        const decoded = row.framesDecoded || 0
        this.info.frameRate = Math.round(row.framesPerSecond ?? ((decoded - frames) * 1000) / elapsed)
        this.info.bitrate = Math.round((8 * (row.bytesReceived - bytes)) / elapsed)
        bytes = row.bytesReceived
        frames = decoded
        when = now
        if (frames > 0) clearTimeout(this.deadline)
      })
    }
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return
      if (pc.connectionState === 'connected') void sample()
      if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) this.fail(revision)
    }
    this.report = window.setInterval(sample, 1000)
    if (pc.connectionState === 'connected') void sample()
  }
  private fail(revision: number, reason: PathInfo['cameraError'] = 'Video connection failed') {
    if (revision !== this.revision) return
    this.close()
    this.info.cameraError = reason
  }
  close() {
    delete this.info.videoRoute
    clearTimeout(this.deadline)
    clearInterval(this.report)
    // Only the current connection may suppress a duplicate SDP answer.
    this.report = 0
    const pc = this.pc
    this.pc = undefined
    const revision = ++this.revision
    if (this.offered) {
      this.offered = false
      // A lost close is also bounded by ICE failure and the Bridge lease.
      void this.send({ type: 'camera', enable: false, revision }).catch(() => undefined)
    }
    pc?.close()
    for (const track of this.info.stream?.getTracks() || []) track.stop()
    this.info.stream = null
    this.info.frameReceived = 0
    this.info.videoAt = 0
    this.info.frameRate = 0
    this.info.bitrate = 0
    this.info.cameraError = undefined
  }
}
