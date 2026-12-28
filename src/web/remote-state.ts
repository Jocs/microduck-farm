import { type Duck, type Joint, jointIds, type Notice, zero } from '../core/protocol'

type Snapshot = Extract<Notice, { type: 'state' }>
type Servo = [number, number, number | null, number | null, boolean | null]
type Compact = { type: 'state'; compact: true; duck: Omit<Duck, 'joints'> & { joints: Servo[] } }

// One decoder per peer connection. A compact packet remains usable even
// when every diagnostic packet is lost. Never copy pilot or motion fields.
export class RemoteDiagnostics {
  private detail?: Duck

  expand(packet: (Snapshot & { compact?: false }) | Compact): Snapshot {
    if (!packet.compact) {
      const d = packet.duck
      if (!this.detail || d.now > this.detail.now) this.detail = d
      return packet
    }
    const d = packet.duck
    if (
      d.simulated !== false ||
      !Number.isSafeInteger(d.boot) ||
      !Array.isArray(d.joints) ||
      d.joints.length !== jointIds.length
    )
      throw new Error('Invalid compact snapshot')
    const prev = this.detail
    const detail =
      prev && prev.id === d.id && prev.boot === d.boot && prev.now <= d.now && d.now - prev.now <= 2500
        ? prev
        : undefined
    const joints = d.joints.map((row, i): Joint => {
      if (
        !Array.isArray(row) ||
        row.length !== 5 ||
        row[0] !== jointIds[i] ||
        !Number.isSafeInteger(row[1]) ||
        row[1] > d.now ||
        (row[2] !== null && !Number.isFinite(row[2])) ||
        (row[3] !== null && !Number.isFinite(row[3])) ||
        (row[4] !== null && typeof row[4] !== 'boolean')
      )
        throw new Error('Invalid joint sample')
      const [id, at, actual, target, torque] = row
      const old = detail?.joints[i]
      const diag = d.feedback && old?.id === id && old.at > 0 && old.at <= at ? old : undefined
      return {
        id,
        at,
        actual,
        target,
        torque,
        diagnosticsAt: diag?.at,
        temp: diag?.temp ?? null,
        volt: diag?.volt ?? null,
        rpm: diag?.rpm,
        currentMa: diag?.currentMa,
      }
    })
    const point = { x: 0, z: 0, h: 0 }
    return {
      type: 'state',
      duck: {
        ...d,
        joints,
        diagnosticsAt: detail?.sampled ?? -Infinity,
        cpu: detail?.cpu ?? null,
        cpuTemp: detail?.cpuTemp ?? null,
        uptime: detail?.uptime ?? null,
        logs: detail?.logs ?? [],
        availability: detail?.availability,
        skills: detail?.skills,
        skin: 'pip',
        frame: 0,
        fps: null,
        tof: null,
        vel: zero(),
        ball: point,
        laser: point,
        person: point,
        found: false,
        follow: false,
        mode: '',
        paused: false,
        action: '',
        actionAt: 0,
        actionEnd: 0,
        missed: 0,
        choir: null,
        prepared: false,
        address: '',
        last: null,
        lastZero: 0,
        lastExit: 0,
      },
    }
  }
}

// One gzip member per complete snapshot. An out-of-order or lost sample
// must not affect decoding of later samples. Never accept control messages
// or lifecycle events over this channel.
export async function readRemoteState(
  packet: ArrayBuffer,
  id: string,
  diagnostics = new RemoteDiagnostics(),
) {
  if (!(packet instanceof ArrayBuffer) || packet.byteLength > 65536) throw new Error('Invalid snapshot')
  const stream = new Blob([packet]).stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 131072) {
      await reader.cancel()
      throw new Error('Snapshot too large')
    }
    text += decoder.decode(value, { stream: true })
  }
  const notice: Notice | Compact = JSON.parse(text + decoder.decode())
  if (
    notice?.type !== 'state' ||
    notice.duck?.id !== id ||
    !Number.isSafeInteger(notice.duck.now) ||
    !Number.isSafeInteger(notice.duck.sampled) ||
    notice.duck.sampled > notice.duck.now
  )
    throw new Error('Invalid snapshot')
  return diagnostics.expand(notice)
}
