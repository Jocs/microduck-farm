import type { Football } from './football'
import joints from './joints.json' with { type: 'json' }
/** Farm /1. Every timeout and sample time is expressed on the device clock. */
export const version = 1
export const driveIntervalMs = 65
// V377 display model. In the zero pose, glTF axes are left/up/forward, pivots in mm.
// A null axis marks a fixed part. Servo 34 still reports a measurement.
export const jointIds = joints.map((j) => j.id)
export const jointNames = joints.map((j) => j.name)
export const jointById: Readonly<Record<number, (typeof joints)[number]>> = Object.fromEntries(
  joints.map((j) => [j.id, j]),
)
export const homeDegrees: Readonly<Record<number, number>> = Object.fromEntries(
  joints.map((j) => [j.id, j.home]),
)
export const jointName = (id: number) => jointById[id]?.name ?? '—'
export const actions = ['Sit', 'Stand', 'Chirp', 'Nod', 'Kick left', 'Kick right', 'HOME'] as const
export const padActions = ['Ground pick', 'Forward roll', 'Play dead'] as const
export const modes = ['Explore', 'Laser', 'Person', 'Football'] as const
export const failures = [
  'Network loss',
  'Packet disorder',
  'Frozen video',
  'Stale telemetry',
  'Low voltage',
  'High temperature',
  'Fall',
  'Lifted',
  'Missing ToF',
  'Camera busy',
  'GameSir',
  'Original console',
  'AI control',
  'Maintenance',
  'Unknown owner',
  'Bridge crash',
  'Motion offline',
  'Joint offline',
  'Missing audio',
  'BLE unavailable',
  'Audio busy',
  'Incompatible version',
  'HID failure',
  'Virtual input failure',
  'Scan timeout',
] as const
export const operations = [
  'claim',
  'request',
  'handoff',
  'decline',
  'release',
  'stop',
  'pulse',
  'drive',
  'aim',
  'center',
  'retry',
  'walk',
  'action',
  'query',
  'mode',
  'target',
  'follow',
  'relax',
  'prepare',
  'join',
  'sync',
  'leave',
  'pad',
  'fault',
  'recover',
  'camera',
  'restart',
] as const
export type Operation = (typeof operations)[number]
export type Action = (typeof actions)[number] | (typeof padActions)[number]
export type Mode = (typeof modes)[number]
export type Failure = (typeof failures)[number]
export type Skin = 'pip' | 'echo' | 'dot'
export type Level = 'info' | 'warning' | 'error'
export type Source = 'device' | 'motion' | 'sensor' | 'camera' | 'gamepad' | 'bridge' | 'network'
type SupplyCause =
  'low_voltage' | 'high_voltage' | 'voltage_unavailable' | 'high_temperature' | 'temperature_unavailable'
export type SupplyTrip = {
  volts: number | null
  hottest: number | null
  causes?: SupplyCause[]
  /** The monitor cleared Farm input. This says nothing about physical motion. */
  inputReleased: boolean
}
export type EventRow = {
  time: number
  level: Level
  source: Source
  text: string
  supplyTrip?: SupplyTrip
}

// Only display a confirmed release for a matching protection event. Do not
// export arbitrary extra event fields or replace missing samples with live data.
export function effectiveSupplyTrip(reason: string, trip?: SupplyTrip): SupplyTrip | undefined {
  if (!trip || typeof trip.inputReleased !== 'boolean') return
  const { volts, hottest, inputReleased } = trip
  if (
    inputReleased
      ? reason !== 'Check servo temperature and voltage on site.'
      : reason !== 'Input release unconfirmed. Check the duck on site.' &&
        reason !== 'Drive input expired. Check the duck before taking control again.'
  )
    return
  if (volts !== null && (!Number.isFinite(volts) || volts < 0 || volts > 60)) return
  if (hottest !== null && (!Number.isFinite(hottest) || hottest < -30 || hottest > 180)) return
  const causes: SupplyCause[] = []
  if (volts === null) causes.push('voltage_unavailable')
  else if (volts < 7) causes.push('low_voltage')
  else if (volts > 8.5) causes.push('high_voltage')
  if (hottest === null) causes.push('temperature_unavailable')
  else if (hottest >= 60) causes.push('high_temperature')
  if (!causes.length) return
  if (
    trip.causes !== undefined &&
    (!Array.isArray(trip.causes) ||
      trip.causes.length !== causes.length ||
      !causes.every((cause) => trip.causes?.includes(cause)))
  )
    return
  return { volts, hottest, causes, inputReleased }
}
export type Role = { session: string; near: boolean; manager: boolean; sandbox: boolean }
export type Args = {
  x?: number
  y?: number
  yaw?: number
  pitch?: number
  turn?: number
  value?: string
  enable?: boolean
  confirm?: boolean
  start?: number
  part?: number
  count?: number
}
export type Command = {
  v: 1
  id: string
  duck: string
  session: string
  gen: number
  seq: number
  at: number
  ttl: number
  op: Operation
  data: Args
}
export type Receipt = {
  id: string
  op: Operation
  stage: 'accepted' | 'executed' | 'rejected' | 'unknown'
  reason: string
  at: number
  replyTo?: string
}
export type Joint = {
  diagnosticsAt?: number
  id: number
  actual: number | null
  rpm?: number | null
  currentMa?: number | null
  target: number | null
  temp: number | null
  volt: number | null
  at: number
  torque: boolean | null
}
export type Motion = { x: number; y: number; turn: number; yaw: number; pitch: number }
const behaviors = ['none', 'explore', 'laser', 'person', 'soccer'] as const
const inputModes = ['drive', 'head', 'body', 'ai', 'maintenance', 'idle'] as const
/** Optional readback from the original console, never a motion receipt. */
export type MotionReport = {
  homed: boolean | null
  policyEnabled: boolean | null
  controlled: boolean | null
  gamepad: boolean | null
  active: (typeof behaviors)[number] | ''
  input: (typeof inputModes)[number] | ''
  sourceAgeMs: number
}
export type Point = { x: number; z: number; h: number }
export type Pad = 'None' | 'Slow flash' | 'Fast flash' | 'Found' | 'Bluetooth' | 'HID' | 'Ready' | 'Saved'
export type VectorState = {
  x: number
  z: number
  heading: number
  yaw: number
  pitch: number
  roll: number
  lean: number
  // Local displacement relative to the walking origin, in decimetres.
  // Only the simulator supplies this. Heading and odometry stay independent.
  shift?: { left: number; forward: number; up: number }
}
export type Chorus = { group: string; part: number; count: number; start: number; beat: number }
export type Duck = {
  diagnosticsAt?: number
  id: string
  skin: Skin
  simulated: boolean
  model: string
  firmware: string
  app: string
  bridge: string
  boot: number
  now: number
  sampled: number
  frame: number
  camera?: 'off' | 'opening' | 'on' | 'failed'
  fps: number | null
  hz: number | null
  uptime: number | null
  cpu: number | null
  cpuTemp: number | null
  online: boolean
  service: boolean
  calibrated: boolean
  gen: number
  owner: string
  requester: string
  external: string
  viewers: string[]
  walk: boolean
  home: boolean
  motionReport?: MotionReport | null
  pairedDevices?: { id: string; platform: string; self: boolean }[]
  phonePaired?: boolean
  pilot?: {
    paired?: boolean
    ios?: boolean
    enrolled: boolean
    originalDrive?: boolean
    gamepad?: boolean
    leftKick?: boolean
    padSkills?: string[]
    /** Added only by the native Mac client. Does not authorize a claim. */
    quickConfirm?: boolean
    blocked: string
    notice: string
    supplyTrip?: SupplyTrip
    released?: boolean
    completed?: string
    pending: '' | 'home' | 'walk' | 'hold'
    input: '' | 'drive' | 'head' | 'call' | 'roulade' | 'play_dead' | 'power_hold'
    remainingMs: number
  }
  torque: boolean
  sitting: boolean
  ready: boolean
  volts: number | null
  hottest: number | null
  joints: Joint[]
  /** robotd feedback uses a separate clock sample from the mobile status summary. */
  feedback?: boolean
  tiltAt?: number | null
  safetyReported?: boolean
  imu: boolean | null
  headImu: boolean | null
  tof: number[] | null
  fall: boolean
  lifted: boolean
  fault: Failure | ''
  vel: Motion
  pose: VectorState
  ball: Point
  soccer?: Football
  laser: Point
  person: Point
  found: boolean
  follow: boolean
  mode: Mode | ''
  phase: string
  paused: boolean
  action: Action | ''
  actionAt: number
  actionEnd: number
  missed: number
  choir: Chorus | null
  prepared: boolean
  pad: Pad
  address: string
  logs: EventRow[]
  last: Receipt | null
  lastZero: number
  lastExit: number
  availability?: Record<string, string>
  reportedJoints?: number | null
  skills?: string[]
}
export type Profile = {
  id: string
  name: string
  skin: Skin
  lastSeen: number
  level: 'owner' | 'guest' | 'native' | 'operator'
  link: 'local' | 'sandbox' | 'bridge'
  /** Local display preference in clockwise degrees, never sent to the duck. */
  cameraRotation?: 0 | 90 | 180 | 270
}
export type Notice =
  | { type: 'pending'; claim: string; label: string; expires: number }
  | { type: 'updated' }
  | { type: 'revoked' }
  | { type: 'offline' }
  | { type: 'connected'; session: string }
  | { type: 'rtc'; sdp: RTCSessionDescriptionInit }
  | { type: 'receipt'; receipt: Receipt }
  | { type: 'state'; duck: Duck }
export const zero = (): Motion => ({ x: 0, y: 0, turn: 0, yaw: 0, pitch: 0 })
export const uid = () => crypto.randomUUID()
export const shortId = (id: string) => id.replaceAll('-', '').slice(-6).toUpperCase()
export const clamp = (n: number, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, n))
export const valid = (value: unknown): value is Command => {
  if (!value || typeof value !== 'object') return false
  const c = value as Command
  return (
    c.v === 1 &&
    typeof c.id === 'string' &&
    /^[\w-]{1,80}$/.test(c.id) &&
    typeof c.session === 'string' &&
    typeof c.duck === 'string' &&
    Number.isSafeInteger(c.seq) &&
    c.seq > 0 &&
    Number.isSafeInteger(c.gen) &&
    c.gen >= 0 &&
    Number.isFinite(c.at) &&
    Number.isFinite(c.ttl) &&
    c.ttl > 0 &&
    c.ttl <= 1000 &&
    operations.includes(c.op) &&
    !!c.data &&
    typeof c.data === 'object' &&
    !Array.isArray(c.data) &&
    Object.entries(c.data).every(([k, v]) =>
      k === 'value'
        ? typeof v === 'string' && /^[a-zA-Z0-9 ._-]{1,80}$/.test(v)
        : k === 'enable' || k === 'confirm'
          ? typeof v === 'boolean'
          : ['x', 'y', 'turn', 'yaw', 'pitch', 'start', 'part', 'count'].includes(k) &&
            typeof v === 'number' &&
            Number.isFinite(v) &&
            Math.abs(v) < 1e14,
    )
  )
}
export function command(
  d: Duck,
  session: string,
  seq: number,
  op: Operation,
  data: Args = {},
  at = d.now,
): Command {
  return {
    v: 1,
    id: uid(),
    duck: d.id,
    session,
    gen: d.gen,
    seq,
    at,
    ttl: op === 'drive' ? 240 : 950,
    op,
    data,
  }
}
export function redact(s: string) {
  return s
    .replace(/(?:https?|wss?):\/\/[^\s]+/gi, '[link]')
    .replace(/\b(?:authorization|cookie)\b\s*[:=]\s*[^\r\n]*/gi, '[private]')
    .replace(
      /(?:bearer|authorization|cookie|secret|token|password|ticket|pin|key|ssid)\b["']?\s*[:=]?\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^,\s]+)/gi,
      '[private]',
    )
    .replace(
      /\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[\da-f]{0,4}:){2,}[\da-f:]+(?:%[a-z0-9_-]+)?|\b\d{8}\b|[\w-]{28,}/gi,
      '[redacted]',
    )
}
// Preserve unknown values and the age of the original servo sample. Never
// forward arbitrary status fields to the UI or diagnostic exports.
export function readMotion(d: Duck, age = d.now - d.sampled): MotionReport | null {
  const m = d.motionReport
  if (
    !m ||
    d.simulated ||
    !d.online ||
    !d.service ||
    d.app !== '1.0.377' ||
    !/(?:^|-)control\.141$/.test(d.firmware) ||
    d.phase !== 'control' ||
    !Number.isFinite(age) ||
    age < 0 ||
    !Number.isFinite(m.sourceAgeMs) ||
    m.sourceAgeMs < 0 ||
    age + m.sourceAgeMs > 1000
  )
    return null
  const flag = (x: unknown) => (typeof x === 'boolean' ? x : null)
  return {
    homed: flag(m.homed),
    policyEnabled: flag(m.policyEnabled),
    controlled: flag(m.controlled),
    gamepad: flag(m.gamepad),
    active: behaviors.find((v) => m.active === v) ?? '',
    input: inputModes.find((v) => m.input === v) ?? '',
    sourceAgeMs: m.sourceAgeMs,
  }
}

export function diagnostics(
  d: Duck,
  link?: {
    route: string
    state: string
    failure: string
    delay: number | null
    relayPercent: number | null
    bitrate: number
    since: number
  },
  sampleAge = d.now - d.sampled,
) {
  const report = d.simulated ? undefined : readMotion(d, sampleAge)
  return JSON.stringify(
    {
      format: 1,
      duck: shortId(d.id),
      source: d.simulated ? 'simulator' : 'bridge',
      sampleAgeMs: Math.max(0, Math.round(sampleAge)),
      connection: link
        ? {
            route: redact(link.route),
            state: redact(link.state),
            lastFailure: redact(link.failure),
            roundTripMs: link.delay,
            relayPercent: link.relayPercent,
            videoKbps: link.bitrate,
            sessionSeconds: Math.max(0, Math.round((Date.now() - link.since) / 1000)),
          }
        : undefined,
      online: d.online,
      firmware: redact(d.firmware),
      app: redact(d.app),
      bridge: redact(d.bridge),
      motionReport: report,
      hz: d.hz,
      cpuTemp: d.cpuTemp,
      volts: d.volts,
      hottest: d.hottest,
      alert: redact(d.fault),
      controller:
        !d.online || (d.motionReport !== undefined && report === null)
          ? 'Unknown'
          : redact(d.external) || (d.owner ? 'Farm' : 'None'),
      joints: d.joints.map(({ id, actual, target, temp, volt, at, torque }) => ({
        id,
        actual,
        target,
        temp,
        volt,
        at,
        torque,
      })),
      events: d.logs.slice(-1000).map(({ time, source, level, text, supplyTrip }) => ({
        time,
        source,
        level,
        text: redact(text),
        supplyTrip: effectiveSupplyTrip(text, supplyTrip),
      })),
    },
    null,
    2,
  )
}
