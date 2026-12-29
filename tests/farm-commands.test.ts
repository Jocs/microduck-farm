import { strict as assert } from 'node:assert'
import { type TestContext, test } from 'node:test'
import { Device } from '../src/core/device'
import type { Command, Notice, Receipt } from '../src/core/protocol'
import { Farm } from '../src/web/farm'

// Control delivery at the Worker boundary so receipts and telemetry can arrive in either order.
function bench(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent: Command[] = []
  let deliver!: (event: { data: Notice & { id: string } }) => void
  class Simulator {
    set onmessage(handler: typeof deliver) {
      deliver = handler
    }
    postMessage(message: { op: string; c: Command }) {
      if (message.op === 'command') sent.push(message.c)
    }
    terminate() {}
  }
  const farm = new Farm(true, true)
  t.after(() => farm.close())
  const globals = {
    document: Object.assign(new EventTarget(), { hidden: false }),
    // Only advance receipt deadlines. The periodic heartbeat runs in browser tests.
    window: Object.assign(new EventTarget(), { setTimeout, setInterval: () => 0 }),
    Worker: Simulator,
    requestAnimationFrame: () => 0,
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  farm.start()
  const id = farm.current
  const state = new Device(id, 'pip', 1000).d
  state.owner = farm.sid
  const publish = () => deliver({ data: { type: 'state', id, duck: structuredClone(state) } })
  publish()
  function reply(command: Command, stage: Receipt['stage'], overrides: Partial<Receipt> = {}, from = id) {
    const receipt = { id: command.id, op: command.op, at: state.now, stage, reason: 'test', ...overrides }
    deliver({ data: { type: 'receipt', id: from, receipt } })
  }
  return { farm, id, sent, state, publish, reply }
}

test('a successful stop is shared until the control generation, boot or session changes', async (t) => {
  const { farm, id, sent, state, publish, reply } = bench(t)
  const stop = farm.send('stop')
  assert.equal(farm.send('release'), stop)
  assert.equal((await farm.send('drive')).stage, 'rejected')
  reply(sent[0], 'executed')
  await stop
  assert.equal(farm.send('stop'), stop)
  assert.equal(sent.length, 1)

  state.gen++
  publish()
  const next = farm.send('stop')
  state.boot++
  publish()
  const restarted = farm.send('stop')
  farm.sessions.set(id, 'replacement')
  const reconnected = farm.send('stop')
  assert.equal(sent.length, 4)
  // A failed request from a previous boot cannot cancel the newest stop.
  reply(sent[1], 'rejected')
  reply(sent[2], 'unknown')
  await Promise.all([next, restarted])
  assert.equal(farm.send('stop'), reconnected)
  reply(sent[3], 'executed')
  await reconnected
})

test('a timed-out stop blocks control, survives a late receipt and permits an explicit retry', async (t) => {
  const { farm, id, sent, reply } = bench(t)
  const stop = farm.send('stop')
  t.mock.timers.tick(1999)
  assert.equal(farm.send('stop'), stop)
  t.mock.timers.tick(1)
  assert.equal((await stop).stage, 'unknown')
  assert.ok(farm.blocked.has(id))
  reply(sent[0], 'executed')
  assert.equal(farm.notices.get(id)?.stage, 'unknown')
  const retry = farm.send('stop')
  assert.equal(sent.length, 2)
  reply(sent[1], 'executed')
  assert.equal((await retry).stage, 'executed')
  assert.ok(farm.blocked.has(id))
})

test('an action timeout queries once and a late query cannot replace a newer notice', async (t) => {
  const { farm, id, sent, reply } = bench(t)
  const action = farm.send('action')
  reply(sent[0], 'executed', {}, farm.profiles[1].id)
  t.mock.timers.tick(2000)
  assert.equal((await action).stage, 'unknown')
  assert.deepEqual(
    sent.map((c) => c.op),
    ['action', 'query'],
  )
  assert.equal(sent[1].data.value, sent[0].id)
  const next = farm.send('center')
  reply(sent[0], 'executed', { replyTo: sent[1].id })
  assert.equal(farm.notices.get(id)?.id, sent[2].id)
  reply(sent[2], 'executed')
  await next
  t.mock.timers.tick(2000)
  assert.equal(farm.notices.get(id)?.stage, 'executed')
})

test('a silent camera request cannot hide an unconfirmed stop with its rejection', async (t) => {
  const { farm, id, sent, reply } = bench(t)
  const camera = farm.send('camera', { enable: true })
  const stop = farm.send('stop')
  reply(sent[1], 'unknown')
  reply(sent[0], 'rejected')
  await Promise.all([stop, camera])
  assert.equal(farm.notices.get(id)?.id, sent[1].id)
  assert.ok(farm.blocked.has(id))
})

test('cancelling a handoff does not consume an observer stop', async (t) => {
  const { farm, sent, state, publish, reply } = bench(t)
  state.owner = 'another-session'
  state.requester = farm.sid
  publish()
  const cancel = farm.send('release')
  const stop = farm.send('stop')
  assert.deepEqual(
    sent.map((c) => c.op),
    ['release', 'stop'],
  )
  reply(sent[0], 'executed')
  reply(sent[1], 'executed')
  await Promise.all([cancel, stop])
})

test('continuous input returns immediately and only reports relevant rejections to its owner', async (t) => {
  const { farm, id, sent, state, publish, reply } = bench(t)
  assert.equal((await farm.send('drive')).stage, 'requested')
  reply(sent[0], 'rejected', { reason: 'No active button press to renew.' })
  assert.equal(farm.notices.has(id), false)
  await farm.send('aim')
  reply(sent[1], 'rejected')
  assert.equal(farm.notices.get(id)?.id, sent[1].id)
  await farm.send('target')
  state.owner = 'another-session'
  publish()
  reply(sent[2], 'rejected')
  assert.equal(farm.notices.get(id)?.id, sent[1].id)
})
