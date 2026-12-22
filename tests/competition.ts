import { strict as assert } from 'node:assert'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { globalAgent } from 'node:https'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { cleanupSandbox } from './cleanup'
import { DeviceClock } from '../src/core/clock'
import {
  command,
  modes,
  type Args,
  type Command,
  type Duck,
  type Notice,
  type Operation,
  type Receipt,
} from '../src/core/protocol'

const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
assert.ok(
  /^http:\/\/127[.]0[.]0[.]1:\d+$/.test(origin) ||
    ['https://preview.microduckfarm.dev', 'https://microduckfarm.dev'].includes(origin),
)
const stage = origin.startsWith('http://127.')
  ? 'local'
  : origin === 'https://microduckfarm.dev'
    ? 'production'
    : 'preview'
const base = origin + '/api/demo/v1/'
const id = randomBytes(16).toString('hex'),
  unit = 'd/' + id + '/'
const zero = (d: Duck) => !d.owner && !d.action && !d.mode && !Object.values(d.vel).some((v) => v !== 0)
const output = {
  stage,
  started: new Date(),
  httpsEdge: [] as string[],
  socketEdge: [] as string[],
  rounds: [] as object[],
  complete: false,
  cleaned: false,
}
function noteEdge(list: string[], ray?: string | null) {
  const edge = ray?.match(/-([A-Z]{3})$/)?.[1]
  if (edge && !list.includes(edge)) list.push(edge)
}
const save = () =>
  writeFileSync('docs/evidence/competition-' + stage + '.json', JSON.stringify(output, null, 2))
class Terminal {
  private cookie = ''
  private socket?: WebSocket
  private seq = 0
  private latest?: Duck
  private clock = new DeviceClock()
  private pulse?: ReturnType<typeof setInterval>
  private failed?: Error
  private finalPulse = ''
  private samples: { gen: number; y: number; at: number }[] = []
  moving(gen: number) {
    return this.samples.filter((v) => v.gen === gen && v.y > 0)
  }
  assertDirection(gen: number) {
    assert.ok(
      this.samples.filter((v) => v.gen === gen).every((v) => v.y >= 0),
      'An unauthorized reverse command was observed',
    )
  }
  history: object[] = []
  private trace(fields: object) {
    this.history.push({ ms: Math.round(performance.now()), ...fields })
    if (this.history.length > 48) this.history.shift()
  }
  private receipts = new Map<string, Receipt>()
  session = ''
  private send(path: string, body = {}) {
    return fetch(base + path, {
      method: 'POST',
      headers: { Origin: origin, Cookie: this.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
  }
  async cleanup() {
    await cleanupSandbox(async (action) => {
      const res = await this.send(unit + action)
      await res.body?.cancel()
      return res.status
    })
  }
  async post(path: string, body = {}, expected = 200) {
    const response = await this.send(path, body)
    noteEdge(output.httpsEdge, response.headers.get('cf-ray'))
    assert.equal(response.status, expected, 'HTTP ' + path.split('/').at(-1))
    const c = response.headers.get('set-cookie')
    if (c) this.cookie = c.split(';')[0]
    return response.json() as Promise<{ code: string; pending: { claim: string } }>
  }
  async until(predicate: (d: Duck) => boolean) {
    const until = performance.now() + 5600
    while (performance.now() < until) {
      if (this.failed) throw this.failed
      if (this.latest && predicate(this.latest)) return this.latest
      await sleep(8)
    }
    throw new Error('Missing state or receipt ' + JSON.stringify(this.history.slice(-8)))
  }
  async open() {
    this.failed = undefined
    this.latest = undefined
    this.session = ''
    this.receipts.clear()
    const ws = new WebSocket(base.replace(/^http/, 'ws') + unit + 'ws', {
      headers: { Origin: origin, Cookie: this.cookie },
      handshakeTimeout: 7800,
      // Match HTTPS routing when Node is configured to use the system proxy.
      // Otherwise ws supplies its own createConnection and ignores the agent.
      agent: stage === 'local' ? undefined : globalAgent,
    })
    ws.on('upgrade', (response) => noteEdge(output.socketEdge, response.headers['cf-ray']?.toString()))
    this.socket = ws
    ws.on('error', (e) => {
      if (this.socket === ws) this.failed = e
    })
    ws.on('close', (code) => {
      if (this.socket === ws) this.failed = new Error('Unexpected connection close ' + code)
    })
    ws.on('message', (b) => {
      if (this.socket !== ws) return
      const m: Notice | { type: 'error' } = JSON.parse(String(b))
      if (m.type === 'error') this.failed = new Error('Command or signaling protocol error')
      if (m.type === 'connected') this.session = m.session
      if (m.type === 'receipt') {
        if (m.receipt.op !== 'pulse' || m.receipt.id === this.finalPulse)
          this.receipts.set(m.receipt.id, m.receipt)
        this.trace({
          op: m.receipt.op,
          stage: m.receipt.stage,
          reason: m.receipt.reason,
          at: m.receipt.at,
        })
      }
      if (m.type === 'state') {
        assert.equal(m.duck.id, id)
        this.latest = m.duck
        this.clock.observe(m.duck)
        if (!m.duck.mode && m.duck.owner)
          this.samples.push({ gen: m.duck.gen, y: m.duck.vel.y, at: m.duck.now })
        this.trace({
          t: m.duck.now,
          driver: !!m.duck.owner,
          own: m.duck.owner === this.session,
          y: m.duck.vel.y,
          mode: m.duck.mode,
        })
      }
    })
    await once(ws, 'open')
    await this.until(() => !!this.session)
    this.pulse = setInterval(() => {
      if (
        this.socket === ws &&
        ws.readyState === WebSocket.OPEN &&
        this.latest?.owner === this.session &&
        this.clock.age(this.latest.sampled) <= 1000
      ) {
        ws.send(JSON.stringify(this.next('pulse')))
      }
    }, 200)
  }
  async lastRenewal() {
    clearInterval(this.pulse)
    const packet = this.next('pulse')
    this.finalPulse = packet.id
    const receipt = await this.submit(packet)
    assert.equal(receipt.stage, 'executed')
    return receipt.at
  }
  close() {
    clearInterval(this.pulse)
    this.socket?.terminate()
    this.socket = undefined
  }
  next(op: Operation, data: Args = {}) {
    if (!this.latest) throw new Error('No telemetry')
    // Use the same device-relative monotonic clock estimate as Farm.send.
    // Previously the last idle sample was treated as the time of a new input.
    return command(this.latest, this.session, ++this.seq, op, data, this.clock.now())
  }
  async submit(c: Command) {
    this.trace({ send: c.op, clock: Math.round(c.at) })
    this.socket?.send(JSON.stringify(c))
    await this.until(() => this.receipts.has(c.id))
    const receipt = this.receipts.get(c.id)
    if (!receipt) throw new Error('Missing receipt')
    this.receipts.delete(c.id)
    return receipt
  }
}
const owner = new Terminal(),
  clients = [owner, new Terminal(), new Terminal()]
const observe = (predicate: (d: Duck) => boolean) => Promise.all(clients.map((c) => c.until(predicate)))
await owner.post('register', { id, skin: 'pip', name: 'Process safety test' }, 201)
try {
  for (const [i, g] of clients.slice(1).entries()) {
    const { code } = await owner.post(unit + 'issue')
    await g.post('claim', { value: code, label: 'Client ' + (i + 1) }, 202)
    const { pending } = await owner.post(unit + 'terminals')
    await owner.post(unit + 'confirm', { claim: pending.claim })
    await g.post(unit + 'status')
  }
  await Promise.all(clients.map((c) => c.open()))
  for (let i = 1; i <= 20; i++) {
    await observe(zero)
    // Create all three packets before sending any of them. They must compete for exactly one generation.
    const claims = clients.map((c) => c.next('claim', { confirm: true }))
    assert.equal(new Set(claims.map((c) => c.gen)).size, 1)
    const order = clients.map((_, j) => (i + j) % 3)
    const answers = await Promise.all(order.map((j) => clients[j].submit(claims[j])))
    assert.equal(answers.filter((r) => r.stage === 'executed').length, 1)
    assert.equal(answers.filter((r) => r.stage === 'rejected').length, 2)
    const winner = clients[order[answers.findIndex((r) => r.stage === 'executed')]]
    const [observer, other] = clients.filter((c) => c !== winner)
    const driving = await observe((d) => d.owner === winner.session)
    const generation = driving[0].gen
    assert.ok(driving.every((s) => s.gen === generation))
    const actions = await Promise.all(
      clients.map((c) => c.submit(c.next('drive', { y: c === winner ? 1 : -1 }))),
    )
    assert.equal(actions.filter((r) => r.stage === 'executed').length, 1)
    assert.equal(actions[clients.indexOf(winner)].stage, 'executed')
    // The 215 ms velocity can expire while a slower observer's receipt is
    // in transit. Check the actual telemetry received in this generation by
    // each of the three sockets, including frames delivered in one TCP batch.
    await Promise.all(clients.map((c) => c.until(() => c.moving(generation).length > 0)))
    for (const terminal of clients) terminal.assertDirection(generation)
    const late = winner.next('drive', { y: -1 })
    assert.equal((await observer.submit(observer.next('stop'))).stage, 'executed')
    await observe(zero)
    assert.equal((await winner.submit(late)).stage, 'rejected')
    const mode = modes[i % modes.length]
    assert.equal((await winner.submit(winner.next('claim', { confirm: true }))).stage, 'executed')
    await observe((d) => d.owner === winner.session)
    assert.equal(
      (await winner.submit(winner.next('mode', { value: mode, confirm: true }))).stage,
      'executed',
    )
    const before = (await observe((d) => d.mode === mode))[0]
    // The slowest observer might receive its first mode sample many heartbeats
    // later. Anchor the 1s invariant to the last accepted renewal on the duck.
    const renewal = await winner.lastRenewal()
    assert.ok(renewal >= before.now)
    const start = performance.now()
    winner.close()
    const [stopped] = await Promise.all([observer.until(zero), other.until(zero)])
    const seen = Math.round(performance.now() - start)
    assert.ok(stopped.gen > before.gen)
    assert.ok(stopped.lastExit >= before.now)
    assert.ok(stopped.lastExit >= renewal && stopped.lastExit - renewal <= 1000)
    await winner.open()
    await observe(zero)
    assert.equal((await winner.submit(late)).stage, 'rejected')
    await observe(zero)
    output.rounds.push({
      round: i,
      winner: clients.indexOf(winner),
      grants: 1,
      rejectedClaims: 2,
      rejectedWrites: 2,
      forwardSamples: clients.map((c) => c.moving(generation).length),
      lateReplays: 0,
      mode,
      exitDeltaMs: stopped.lastExit - renewal,
      activeBeforeFinalHeartbeatMs: renewal - before.now,
      modeSampleToExitMs: stopped.lastExit - before.now,
      observedMs: seen,
      rejoinedWithControl: false,
    })
    save()
    await sleep(85)
  }
  output.complete = true
} catch (e) {
  writeFileSync(
    '.work/competition-debug-' + stage + '.json',
    JSON.stringify(clients.map((c) => c.history)),
  )
  throw e
} finally {
  for (const c of clients) c.close()
  try {
    await owner.cleanup()
    output.cleaned = true
  } finally {
    save()
  }
}
console.log(
  stage,
  '20 × three simultaneous claims, wrong driver rejection, stop, old packet and severed driver. All three return to view only.',
)
