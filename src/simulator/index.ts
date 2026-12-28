import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { WebSocket } from 'ws'
import { createCanvas } from '@napi-rs/canvas'
import { drawFrame } from '../core/camera'
import { stampMarker, stampMod } from '../core/frame-age'
import { SimulatedBridge } from './supervised'
import { command, valid, type Skin, type Command, type Failure } from '../core/protocol'

const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw new Error('Standalone fixtures require loopback Worker')
const name = (process.argv[2] || 'Pip').replace(/[^a-z0-9]/gi, '').slice(0, 18)
const skin: Skin = name.toLowerCase() === 'echo' ? 'echo' : name.toLowerCase() === 'dot' ? 'dot' : 'pip'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const secret = () => randomBytes(32).toString('hex')
const dir = '.work/sim'
mkdirSync(dir, { recursive: true, mode: 0o700 })
const keyFile = dir + '/' + name + '.json'
const { key, admin } =
  !process.send && existsSync(keyFile)
    ? JSON.parse(readFileSync(keyFile, 'utf8'))
    : { key: secret(), admin: secret() }
if (!process.send && !existsSync(keyFile))
  writeFileSync(keyFile, JSON.stringify({ key, admin }), { mode: 0o600, flag: 'wx' })
const id = hash(key).slice(0, 32)
const headers = {
  Authorization: 'Bearer ' + key,
  'X-Farm-Bridge': '1',
  'Content-Type': 'application/json',
}
const api = origin + '/api/v1/',
  path = 'd/' + id + '/'
const clock = () => performance.now()
const sim = new SimulatedBridge(id, skin, clock(), Number(process.env.FARM_SIM_SEED || 1337))
if (process.env.FARM_SIM_GUARD) await sim.monitorAt(process.env.FARM_SIM_GUARD)
let localSequence = 0
const inject = (fault?: Failure) =>
  sim.command(
    command(
      sim.d,
      'fixture',
      ++localSequence,
      fault ? 'fault' : 'recover',
      fault ? { value: fault } : {},
    ),
    { session: 'fixture', near: true, sandbox: true, manager: true },
    clock(),
  )
if (skin === 'dot') inject()
const peer = spawn('./artifacts/peer', [], { stdio: ['pipe', 'pipe', 'inherit'] })
const encoder = spawn(
  'ffmpeg',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-video_size',
    '480x270',
    '-pixel_format',
    'rgba',
    '-framerate',
    '20',
    '-i',
    'pipe:0',
    '-an',
    '-c:v',
    'libvpx',
    '-g',
    '10',
    '-deadline',
    'realtime',
    '-cpu-used',
    '8',
    '-threads',
    '2',
    '-b:v',
    '500k',
    '-lag-in-frames',
    '0',
    '-auto-alt-ref',
    '0',
    '-flush_packets',
    '1',
    '-f',
    'ivf',
    'pipe:1',
  ],
  { stdio: ['pipe', 'pipe', 'inherit'] },
)
const active = new Set<string>(),
  camera = createCanvas(480, 270),
  c = camera.getContext('2d')
let ws: WebSocket | undefined,
  closing = false,
  lastDrive = 0,
  maxDriveGap = 0,
  peakDriveGap = 0,
  acceptedDrives = 0,
  iceRetry = 0,
  encoded = 0,
  frames = 0,
  messages = 0,
  dropped = 0
let buf: Buffer = Buffer.alloc(0),
  offset = 32
const started = Date.now()
function push(obj: unknown) {
  if (!peer.stdin.destroyed && peer.stdin.writableLength < 512000)
    peer.stdin.write(JSON.stringify(obj) + '\n')
  else dropped++
}
function send(id: string, data: unknown) {
  push({ op: 'send', id, data })
}
function disconnect(id: string) {
  active.delete(id)
  sim.detach(id, clock())
  push({ op: 'bye', id })
}
encoder.stdout.on('data', (chunk: Buffer) => {
  buf = Buffer.concat([buf, chunk])
  if (offset && buf.length >= offset) {
    buf = buf.subarray(offset)
    offset = 0
  }
  while (!offset && buf.length >= 12) {
    const len = buf.readUInt32LE(0)
    if (len > 1024 * 1024) throw new Error('Oversize video frame')
    if (buf.length < len + 12) break
    const video = buf.subarray(12, 12 + len).toString('base64')
    buf = buf.subarray(len + 12)
    encoded++
    for (const id of sim.d.viewers)
      if (active.has(id) && sim.d.fault !== 'Frozen video') push({ op: 'frame', id, video, duration: 50 })
  }
})
createInterface({ input: peer.stdout }).on('line', (line) => {
  const e = JSON.parse(line) as { op: string; id: string; sdp: RTCSessionDescriptionInit; data: Command }
  if (e.op === 'answer' && ws?.readyState === WebSocket.OPEN)
    ws.send(JSON.stringify({ type: 'rtc', to: e.id, sdp: e.sdp }))
  if (e.op === 'open') active.add(e.id)
  if (e.op === 'dropped') disconnect(e.id)
  if (e.op === 'backpressure' || e.op === 'frame-error') dropped++
  if (e.op === 'receive' && active.has(e.id) && valid(e.data)) {
    messages++
    const r = sim.command(e.data, { session: e.id, near: false, sandbox: false, manager: false }, clock())
    if (r.stage === 'executed' && e.data.op === 'drive') {
      if (lastDrive > 0) maxDriveGap = Math.max(maxDriveGap, r.at - lastDrive)
      peakDriveGap = Math.max(peakDriveGap, maxDriveGap)
      lastDrive = r.at
      acceptedDrives++
    }
    if (!sim.d.owner) lastDrive = 0
    if (!['pulse', 'drive'].includes(e.data.op) || r.stage === 'rejected')
      send(e.id, { type: 'receipt', receipt: r })
  }
})
const promote = (body: unknown) => process.send?.(body)
async function connect() {
  if (closing) return
  try {
    const r = await fetch(api + 'register', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id, owner: hash(admin), skin, name, simulator: '1' }),
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) throw new Error('Register HTTP ' + r.status)
    const socket = new WebSocket(api.replace(/^http/, 'ws') + path + 'ws', {
      headers,
      handshakeTimeout: 7000,
      maxPayload: 65000,
    })
    ws = socket
    socket.on('message', (b) => {
      const m = JSON.parse(b.toString())
      if (m.type === 'connected') {
        iceRetry = 0
        if (process.send) promote({ type: 'ready', id, admin })
        else
          console.log(
            name,
            '· simulation connected. Use pnpm sim:manage ' + name + ' to approve a single terminal.',
          )
      }
      if (m.type === 'rtc') push({ op: 'offer', id: m.from, sdp: m.sdp })
      if (m.type === 'left') disconnect(m.session)
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      for (const s of active) disconnect(s)
      if (!closing) setTimeout(connect, Math.min(8000, 400 * 2 ** iceRetry++))
    })
  } catch {
    if (!closing) setTimeout(connect, Math.min(8000, 400 * 2 ** iceRetry++))
  }
}
let pauseVideo = false
let delayBuffer: Uint8ClampedArray[] | undefined
let lastTick = clock(),
  maxGap = 0
const ticker = setInterval(() => {
  const now = clock()
  maxGap = Math.max(maxGap, now - lastTick)
  lastTick = now
  sim.tick(now)
  if (!active.size) return
  const d = sim.d
  frames++
  for (const id of active) send(id, { type: 'state', duck: { ...d, logs: d.logs.slice(-25) } })
  if (
    !pauseVideo &&
    d.viewers.length &&
    d.fault !== 'Frozen video' &&
    encoder.stdin.writableLength < 1100000
  ) {
    drawFrame(c as unknown as CanvasRenderingContext2D, d, 480, 270)
    const stamp = (Date.now() % stampMod) | (stampMarker << 24)
    for (let i = 0; i < 32; i++) {
      c.fillStyle = stamp & (1 << i) ? '#fff' : '#000'
      c.fillRect(i * 8, 0, 8, 8)
    }
    // An IPC-only regression fixture holds raw captures for 16 frames while
    // the signaling and control channels continue to deliver current data.
    const pixels = c.getImageData(0, 0, 480, 270).data
    delayBuffer?.push(pixels)
    const next = delayBuffer && delayBuffer.length > 16 ? delayBuffer.shift() : pixels
    if (next) encoder.stdin.write(next)
  }
}, 50)
function reportMetrics(type: 'stats' | 'snapshot') {
  const d = sim.d
  promote({
    type,
    elapsed: Date.now() - started,
    id,
    frames,
    messages,
    dropped,
    encoded,
    active: active.size,
    maxGap,
    maxDriveGap,
    peakDriveGap,
    acceptedDrives,
    rss: process.memoryUsage().rss,
    cpu: process.cpuUsage(),
    driving: !!d.owner,
    vel: d.vel,
    mode: d.mode,
    gen: d.gen,
    zero: d.lastZero,
    exit: d.lastExit,
    deviceTime: d.now,
    volts: d.volts,
    temp: d.hottest,
    peers: d.viewers.length,
  })
}
const metrics = setInterval(() => {
  reportMetrics('stats')
  maxGap = 0
  maxDriveGap = 0
  if (ws?.readyState === WebSocket.OPEN) ws.ping()
}, 1000)
process.on('message', (m: { type: string; value?: Failure }) => {
  // Test parent only. A separate observation never advances the simulator,
  // resets interval counters or extends the control lease.
  if (m.type === 'snapshot') reportMetrics('snapshot')
  if (m.type === 'fault') inject(m.value)
  if (m.type === 'pause-video') pauseVideo = true
  if (m.type === 'delay-video') delayBuffer = []
  if (m.type === 'live-video') {
    pauseVideo = false
    delayBuffer = undefined
  }
  if (m.type === 'disconnect') ws?.terminate()
  if (m.type === 'close') void shutdown()
})
async function shutdown() {
  if (closing) return
  closing = true
  clearInterval(ticker)
  clearInterval(metrics)
  sim.stop('Fixture shutdown')
  encoder.stdin.end()
  peer.stdin.end()
  ws?.close()
  if (process.send)
    await fetch(api + path + 'unregister', {
      method: 'POST',
      headers,
      body: '{}',
      signal: AbortSignal.timeout(2500),
    }).catch(() => console.error('Fixture cleanup failed'))
  process.exit(0)
}
for (const child of [encoder, peer]) {
  child.on('exit', () => {
    if (!closing) {
      console.error('Transport or encoder exited')
      void shutdown()
    }
  })
  child.stdin.on('error', () => {
    if (!closing) void shutdown()
  })
}
process.once('SIGTERM', () => void shutdown())
process.once('SIGINT', () => void shutdown())
if (process.send) process.once('disconnect', () => void shutdown())
await connect()
