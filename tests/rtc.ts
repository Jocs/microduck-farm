import { strict as assert } from 'node:assert'
import { spawn, fork, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { platform, release, arch } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { driveIntervalMs, type Duck, type Operation } from '../src/core/protocol.ts'
const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8791'
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error('Local test only')
const soak = process.argv.includes('--soak'),
  duration = soak ? 1800 : Number(process.env.RTC_SECONDS || 7)
const loops = Number(process.env.RTC_ROUNDS || 3)
const file = soak ? 'soak' : 'rtc'
type DeviceStats = {
  type: 'stats' | 'snapshot'
  active: number
  driving: boolean
  messages: number
  acceptedDrives: number
  maxDriveGap: number
  peakDriveGap: number
  zero: number
  rss: number
  cpu: NodeJS.CpuUsage
  temp: number
}
type Ready = { type: 'ready'; admin: string; id: string }
type PeerStats = {
  local: string
  remote: string
  decoded: number
  lost: number
  bytes: number
  dropped: number
  rttMs: number
}
type Session = {
  pc: RTCPeerConnection
  dc: RTCDataChannel
  ws: WebSocket
  d?: Duck
  session: string
  seq: number
  frames: number
  states: number
  firstState: number
  firstVideo: number
  age: number
  rx: number
  lastFrame: number
  stale: number
  unknown: number
  controlTicks: number
  errors: string[]
  drive: boolean
  video: boolean
  live: boolean
  releases: number
  peakAge: number
  ages: number[]
  maxGap: number
  interval?: number
  send: (op: Operation, data?: object) => void
  stats: () => Promise<PeerStats>
}
declare global {
  interface Window {
    farm: Session
  }
}
type Device = Awaited<ReturnType<typeof device>>
type Peer = Awaited<ReturnType<typeof read>>
type Monitor = {
  name: string
  ready: boolean
  requests: { Reason: string; Confirmed: boolean; Kind: string; AfterMS: number }[]
}
type SoakClient = Peer & {
  name: string
  hz: number
  samples: number
  peakRSS: number
  firstRSS: number
  lastRSS: number
  cpu: NodeJS.CpuUsage
  device: DeviceStats
}
export type Observation = Awaited<ReturnType<typeof observe>>
export type RTCReport = {
  started: string
  ended?: string
  platform: string[]
  targetSeconds: number
  driveIntervalMs: number
  clients: Peer[]
  routes: {
    duck: string
    firstState: number
    firstVideo: number
    frames: number
    drive: boolean
    stats: PeerStats
  }[]
  samples: { relay: boolean; n: number; p95Connection: number; p95Video: number }[]
  monitors: Monitor[]
  ok: boolean
}
type SoakFields = {
  initial: Observation[]
  runStart: string
  runEnd: string
  interruptions: number[]
  highestInputGap: number
  wallSeconds: number
}
export type SoakReport = Omit<RTCReport, 'clients'> & SoakFields & { clients: SoakClient[] }

const children: ChildProcess[] = [],
  started = new Date().toISOString(),
  rows: Peer[] = []
const pw = randomBytes(24).toString('hex')
const turn = spawn('./artifacts/relay', [], { env: { ...process.env, LOCAL_RELAY_SECRET: pw } })
children.push(turn)
const address = String((await once(turn.stdout, 'data'))[0]).trim()
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: [
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
})
const p95 = (a: number[]) => a.slice().sort((a, b) => a - b)[Math.ceil(0.95 * a.length) - 1]
const result: RTCReport & Partial<SoakFields> = {
  started,
  platform: [platform(), release(), arch(), browser.version()],
  targetSeconds: duration,
  driveIntervalMs,
  clients: [],
  routes: [],
  samples: [],
  monitors: [],
  ok: false,
}
const supervisors: { watcher: ChildProcess; end: Promise<unknown>; dir: string }[] = []
mkdirSync('docs/evidence', { recursive: true })
const log = createWriteStream('docs/evidence/' + file + '.ndjson')
async function device(name: string) {
  const dir = mkdtempSync('/tmp/farm-rtc-')
  const watcher = spawn('./artifacts/lease-guard', [dir])
  const end = once(watcher, 'exit')
  const monitor: Monitor = { name, requests: [], ready: false }
  result.monitors.push(monitor)
  supervisors.push({ watcher, end, dir })
  createInterface({ input: watcher.stdout }).on('line', (s) =>
    monitor.requests.push({ ...JSON.parse(s), observedAt: new Date().toISOString() }),
  )
  const socket = dir + '/watch.sock'
  for (let i = 0; i < 150 && !existsSync(socket); i++) await delay(20)
  assert.ok(existsSync(socket))
  monitor.ready = true
  const child = fork('./src/simulator/index.ts', [name], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, FARM_ORIGIN: origin, FARM_SIM_GUARD: socket },
  })
  children.push(child)
  const entry = { name, child, stats: [] as DeviceStats[] }
  const { admin, id } = await new Promise<Ready>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Simulator initialization timeout')), 16000)
    child.on('message', (m: Ready | (DeviceStats & { id: string })) => {
      if (m.type === 'ready') {
        clearTimeout(timeout)
        resolve(m)
      }
      if (m.type === 'stats') {
        const { id, ...safe } = m
        entry.stats.push(safe)
      }
    })
    child.once('error', reject)
  })
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e.name, e.message.slice(0, 130)))
  await page.goto(origin)
  const manage = async <T = unknown>(action: string, body = {}): Promise<T> => {
    const r = await fetch(origin + '/api/v1/d/' + id + '/' + action, {
      method: 'POST',
      headers: {
        'X-Farm-Native': '1',
        Authorization: 'Bearer ' + admin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, 200, 'Native ' + action + ' ' + r.status)
    return r.json() as Promise<T>
  }
  const { code } = await manage<{ code: string }>('issue')
  const response = await page.evaluate(
    async (code) =>
      (
        await fetch('/api/v1/claim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ value: code, label: 'RTC test', simulator: '1' }),
        })
      ).status,
    code,
  )
  assert.equal(response, 202)
  const { pending } = await manage<{ pending: { claim: string } }>('terminals')
  await manage('confirm', { claim: pending.claim })
  return { ...entry, id, page }
}
async function open(dev: Device, relay: boolean, video: boolean) {
  const r = await dev.page.evaluate(
    async ({ id, relay, video, pw, address, driveIntervalMs }) => {
      const start = performance.now()
      const pc = new RTCPeerConnection({
        iceServers: relay
          ? [{ urls: 'turn:' + address + '?transport=udp', username: 'test', credential: pw }]
          : [],
        iceTransportPolicy: relay ? 'relay' : 'all',
      })
      if (video) pc.addTransceiver('video', { direction: 'recvonly' })
      const dc = pc.createDataChannel('farm.v1')
      const stream = document.querySelector('video')
      if (!stream) throw new Error('Missing video element')
      const s: Session = {
        send,
        stats,
        ws: new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/v1/d/' + id + '/ws'),
        pc,
        dc,
        session: '',
        seq: 0,
        frames: 0,
        states: 0,
        firstState: 0,
        firstVideo: 0,
        age: 0,
        rx: 0,
        lastFrame: 0,
        stale: 0,
        unknown: 0,
        controlTicks: 0,
        errors: [],
        drive: false,
        video,
        live: true,
        releases: 0,
        peakAge: 0,
        ages: [],
        maxGap: 0,
      }
      window.farm = s
      function send(op: Operation, data = {}) {
        if (dc.readyState !== 'open' || !s.d) return
        dc.send(
          JSON.stringify({
            v: 1,
            id: crypto.randomUUID(),
            duck: id,
            session: s.session,
            gen: s.d.gen,
            seq: ++s.seq,
            at: s.d.now + performance.now() - s.rx,
            ttl: op === 'drive' ? 240 : 950,
            op,
            data,
          }),
        )
      }
      pc.ontrack = (e) => {
        stream.muted = true
        stream.srcObject = e.streams[0]
        stream.play().catch(() => {
          s.errors.push('playback')
        })
        const stamp = new OffscreenCanvas(192, 8).getContext('2d', { willReadFrequently: true })
        if (!stamp) throw new Error('Missing canvas context')
        const frame = (time: number) => {
          if (!s.live) return
          if (!s.firstVideo) s.firstVideo = time - start
          s.frames++
          s.lastFrame = time
          stamp.drawImage(stream, 0, 0, 192, 8, 0, 0, 192, 8)
          const rgba = stamp.getImageData(0, 4, 192, 1).data
          let value = 0
          for (let i = 0; i < 24; i++) if (rgba[(i * 8 + 4) * 4] > 128) value |= 1 << i
          const age = (Date.now() - value) % 16777216
          s.ages.push(age)
          s.peakAge = Math.max(s.peakAge, age)
          stream.requestVideoFrameCallback(frame)
        }
        stream.requestVideoFrameCallback(frame)
      }
      dc.onmessage = (e) => {
        const msg = JSON.parse(e.data)
        if (msg.type === 'receipt' && msg.receipt.stage === 'rejected') s.errors.push(msg.receipt.reason)
        if (msg.type !== 'state') return
        const now = performance.now()
        if (s.rx) s.maxGap = Math.max(s.maxGap, now - s.rx)
        s.rx = now
        s.d = msg.duck
        s.states++
        if (!s.firstState) {
          s.firstState = now - start
          if (video) send('camera', { enable: true })
        }
        if (msg.duck.owner === s.session) s.drive = true
      }
      const ws = s.ws
      ws.onmessage = async (e) => {
        const m = JSON.parse(e.data)
        if (m.type === 'connected') s.session = m.session
        if (m.type === 'available') {
          await pc.setLocalDescription(await pc.createOffer())
          await new Promise<void>((res) => {
            if (pc.iceGatheringState === 'complete') return res()
            pc.onicegatheringstatechange = () => {
              if (pc.iceGatheringState === 'complete') res()
            }
            setTimeout(res, 5500)
          })
          ws.send(JSON.stringify({ type: 'rtc', sdp: pc.localDescription }))
        }
        if (m.type === 'rtc') await pc.setRemoteDescription(m.sdp)
        if (m.type === 'offline') s.errors.push('Device offline')
      }
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
      while (performance.now() - start < 12500 && (!s.firstState || (video && !s.firstVideo)))
        await sleep(20)
      async function stats(): Promise<PeerStats> {
        const rows = await pc.getStats()
        let pair: RTCIceCandidatePairStats | undefined
        rows.forEach((r) => {
          if (r.type === 'transport' && r.selectedCandidatePairId)
            pair = rows.get(r.selectedCandidatePairId)
        })
        rows.forEach((r) => {
          if (!pair && r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r
        })
        const rx = [...rows.values()].find((r) => r.type === 'inbound-rtp' && r.kind === 'video')
        return {
          local: rows.get(pair?.localCandidateId ?? '')?.candidateType,
          remote: rows.get(pair?.remoteCandidateId ?? '')?.candidateType,
          decoded: rx?.framesDecoded || 0,
          lost: rx?.packetsLost || 0,
          bytes: rx?.bytesReceived || 0,
          dropped: rx?.framesDropped || 0,
          rttMs: (pair?.currentRoundTripTime || 0) * 1000,
        }
      }
      if (!s.firstState || (video && !s.firstVideo))
        return {
          fail: true as const,
          session: !!s.session,
          state: s.firstState,
          frames: s.frames,
          pc: pc.connectionState,
          ice: pc.iceConnectionState,
          errors: s.errors,
          stats: await stats(),
        }
      if (video) {
        send('claim', { confirm: true })
        for (let i = 0; i < 40 && !s.drive; i++) await sleep(25)
        s.interval = window.setInterval(() => {
          if (performance.now() - s.rx > 1000 || performance.now() - s.lastFrame > 500) {
            s.stale++
            send('stop')
            return
          }
          if (!s.drive || s.d?.owner !== s.session) {
            s.releases++
            return
          }
          s.controlTicks++
          send('drive', {
            yaw: 0.28 * Math.sin(s.controlTicks * 0.16),
            pitch: 0.13 * Math.cos(s.controlTicks * 0.16),
          })
        }, driveIntervalMs)
      }
      return {
        firstState: s.firstState,
        firstVideo: s.firstVideo,
        frames: s.frames,
        drive: s.drive,
        stats: await stats(),
      }
    },
    { id: dev.id, relay, video, pw, address, driveIntervalMs },
  )
  if ('fail' in r) throw new Error(JSON.stringify(r))
  if (video) {
    assert.ok(r.drive)
    assert.ok(r.frames >= 1)
    assert.ok(r.stats.decoded >= 1)
  }
  assert.equal(r.stats.local === 'relay', relay)
  result.routes.push({ duck: dev.name, ...r })
  console.log(
    dev.name,
    relay ? 'relay' : 'direct',
    Math.round(r.firstState),
    'ms',
    Math.round(r.firstVideo),
    'ms',
    r.stats.local,
    r.stats.remote,
  )
  return r
}
async function read(dev: Device, finish = false) {
  return dev.page.evaluate(async (finish) => {
    const s = window.farm
    if (finish) {
      clearInterval(s.interval)
      if (s.video) {
        if (!s.d) throw new Error('No device state')
        s.send('stop')
        for (let i = 0; i < 100 && s.d.owner; i++) await new Promise((r) => setTimeout(r, 10))
        if (s.d.owner || Object.values(s.d.vel).some((n) => n !== 0))
          throw new Error(
            'Device did not confirm zero ' +
              JSON.stringify({
                owner: !!s.d.owner,
                velocity: s.d.vel,
                stateAge: Math.round(performance.now() - s.rx),
                signaling: s.ws.readyState,
                channel: s.dc.readyState,
                network: s.pc.connectionState,
                rejections: s.errors.slice(-3),
              }),
          )
        s.send('camera', { enable: false })
      }
    }
    const { frames, states, stale, maxGap, releases, errors, controlTicks, peakAge } = s
    const stats = await s.stats()
    const activeGap = performance.now() - s.rx
    if (finish) {
      s.live = false
      s.dc.close()
      s.pc.close()
      s.ws.close()
      const stream = document.querySelector('video')
      if (stream) stream.srcObject = null
    }
    const recent = (finish ? s.ages : s.ages.slice(-32)).slice().sort((a, b) => a - b)
    return {
      activeGap,
      p95Age: recent[Math.ceil(0.95 * recent.length) - 1] || 0,
      frames,
      states,
      stale,
      maxGap,
      releases,
      errors: errors.slice(0, 5),
      controlTicks,
      peakAge,
      stats,
    }
  }, finish)
}
async function finish(dev: Device) {
  const r = await read(dev, true)
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors))
  assert.equal(r.releases, 0)
  assert.equal(r.stale, 0)
  if (dev.name === 'Pip') {
    assert.ok(r.controlTicks >= 3)
    assert.ok(r.stats.decoded > 3)
    assert.ok(r.p95Age > 0 && r.p95Age < 500)
  }
  return r
}
// The simulator's periodic health summary and this test's second boundaries
// are independent. Request a fresh IPC snapshot for each measured second.
// The regular health stream is still counted separately, at its own rate.
function snapshot(dev: Device) {
  return new Promise<DeviceStats>((resolve, reject) => {
    const done = (m: DeviceStats & { id: string }) => {
      if (m.type !== 'snapshot') return
      clearTimeout(deadline)
      dev.child.off('message', done)
      const { id, ...safe } = m
      resolve(safe)
    }
    const deadline = setTimeout(() => {
      dev.child.off('message', done)
      reject(new Error(dev.name + ' missed its measurement deadline'))
    }, 1000)
    dev.child.on('message', done)
    dev.child.send({ type: 'snapshot' })
  })
}
async function observe(dev: Device) {
  const [peer, device] = await Promise.all([read(dev), snapshot(dev)])
  return { name: dev.name, peer, device }
}
async function ready(devs: Device[]) {
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    const states = await Promise.all(devs.map(observe))
    const [driver] = states
    assert.ok(states.every((s) => !s.peer.stale && !s.peer.releases && !s.peer.errors.length))
    assert.ok(states.slice(1).every((s) => !s.device.driving && !s.device.acceptedDrives))
    if (
      states.every((s) => s.device.active === 1 && s.peer.states && s.peer.activeGap <= 1000) &&
      driver.device.driving &&
      driver.device.acceptedDrives > 0 &&
      driver.peer.stats.decoded > 0 &&
      driver.peer.frames > 0
    )
      return states
    await delay(20)
  }
  throw new Error('Timed out waiting for three live peers, decoded video and accepted driving input')
}
try {
  const devs = await Promise.all((soak ? ['Pip', 'Echo', 'Dot'] : ['Pip']).map(device))
  if (soak) {
    await Promise.all(devs.map((d, i) => open(d, false, i === 0)))
    const initial = await ready(devs)
    const baseline = devs.map((dev) => dev.stats.length)
    result.initial = initial
    const wallStart = performance.now()
    result.runStart = new Date().toISOString()
    result.interruptions = []
    const zeroAtStart = initial[0].device.zero
    let accepted = initial[0].device.acceptedDrives
    let latestFrame = initial[0].peer.stats.decoded
    result.highestInputGap = 0
    let states = initial
    for (let i = 1; i <= duration; i++) {
      const due = wallStart + i * 1000
      while (performance.now() < due) await delay(Math.max(1, due - performance.now()))
      states = await Promise.all(devs.map(observe))
      const driver = states[0].device
      if (driver?.driving && driver.acceptedDrives > 0) {
        result.highestInputGap = Math.max(result.highestInputGap, driver.maxDriveGap, driver.peakDriveGap)
      }
      if (
        states.some((s) => s.peer.activeGap > 1000 || s.device?.active !== 1) ||
        states
          .slice(1)
          .some((s) => s.device.driving || s.device.acceptedDrives || s.peer.stats.decoded) ||
        !driver?.driving ||
        driver.acceptedDrives < 1 ||
        driver.acceptedDrives <= accepted ||
        states[0].peer.stats.decoded <= latestFrame ||
        driver.zero !== zeroAtStart
      )
        result.interruptions.push(i)
      accepted = driver.acceptedDrives
      latestFrame = states[0].peer.stats.decoded
      log.write(JSON.stringify({ second: i, ms: performance.now() - wallStart, states }) + '\n')
      if (i % 60 === 0)
        console.log(
          'elapsed',
          i,
          states.map((r) => r.peer.states),
          states[0].peer.stats.decoded,
          'frames',
          states[0].peer.stale,
          'stale',
        )
    }
    result.wallSeconds = (performance.now() - wallStart) / 1000
    result.runEnd = new Date().toISOString()
    const clients: SoakClient[] = []
    result.clients = clients
    const totals = states.map((s) => s.peer)
    for (const [i, dev] of devs.entries()) {
      const s = totals[i]
      const samples = dev.stats.slice(baseline[i])
      const first = initial[i].device,
        final = states[i].device
      const hz = (s.states - initial[i].peer.states) / result.wallSeconds
      const rss = [first.rss, ...samples.map((d) => d.rss), final.rss]
      clients.push({
        name: dev.name,
        hz,
        ...s,
        samples: samples.length,
        peakRSS: Math.max(...rss),
        firstRSS: rss[0],
        lastRSS: final.rss,
        cpu: { user: final.cpu.user - first.cpu.user, system: final.cpu.system - first.cpu.system },
        device: final,
      })
    }
    const finals = await Promise.all(devs.map(finish))
    result.clients[0].p95Age = finals[0].p95Age
    assert.ok(result.wallSeconds >= 1800)
    assert.ok(result.highestInputGap > 0 && result.highestInputGap < 205)
    assert.equal(result.interruptions.length, 0)
    for (const client of clients) {
      assert.ok(client.hz >= 15)
      assert.ok(client.maxGap < 1000)
    }
    assert.ok(totals[0].stats.decoded - initial[0].peer.stats.decoded > duration * 15)
  } else {
    for (const relay of [false, true]) {
      const samples = []
      for (let i = 0; i < loops; i++) {
        const res = await open(devs[0], relay, true)
        const before = devs[0].stats.length
        await delay((i === 0 ? duration : 1.2) * 1000)
        const terminal = await finish(devs[0])
        assert.ok(devs[0].stats.slice(before).some((d) => d.driving && d.messages > 0))
        rows.push(terminal)
        samples.push(res)
        log.write(JSON.stringify({ relay, terminal, device: devs[0].stats.at(-1) }) + '\n')
        await delay(170)
      }
      result.samples.push({
        relay,
        n: samples.length,
        p95Connection: p95(samples.map((s) => s.firstState)),
        p95Video: p95(samples.map((s) => s.firstVideo)),
      })
    }
    result.clients = rows
  }
  assert.ok(supervisors.every((g) => g.watcher.exitCode === null && g.watcher.signalCode === null))
  assert.ok(
    result.monitors.every(
      (m) => m.ready && m.requests.every((r) => r.Reason === 'stop requested' && !r.Confirmed),
    ),
  )
  assert.ok(result.monitors[0].requests.length >= 1)
  result.ok = true
} finally {
  result.ended = new Date().toISOString()
  writeFileSync('docs/evidence/' + file + '.json', JSON.stringify(result, null, 2))
  log.end()
  await browser.close()
  for (const c of children)
    if (c.connected) c.send({ type: 'close' })
    else c.kill()
  await delay(750)
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill()
  for (const { watcher, end, dir } of supervisors) {
    watcher.kill()
    await end
    rmSync(dir, { recursive: true, force: true })
  }
}
