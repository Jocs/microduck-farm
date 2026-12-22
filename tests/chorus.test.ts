import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Device } from '../src/core/device'
import { type Args, type Operation, command, zero } from '../src/core/protocol'
import { Farm } from '../src/web/farm'

function signal() {
  let fire!: () => void
  const wait = new Promise<void>((resolve) => {
    fire = resolve
  })
  return { fire, wait }
}

// Only the delivery time of a receipt is controlled here. Every request goes
// through the regular device command validator and changes actual simulator state.
function bench() {
  const farm = new Farm(true, true)
  const ids = farm.profiles.slice(0, 2).map((p) => p.id)
  const devices = new Map<string, Device>()
  const traffic: Operation[] = []
  const now = performance.timeOrigin + performance.now()
  let seq = 0
  function send(id: string, op: Operation, args: Args, session = 'owner') {
    const unit = devices.get(id)
    assert.ok(unit)
    const packet = command(unit.d, session, ++seq, op, args)
    return unit.command(packet, { session, sandbox: true, near: true, manager: true })
  }
  for (const p of farm.profiles.slice(0, 2)) {
    const unit = new Device(p.id, p.skin, now)
    devices.set(p.id, unit)
    farm.ducks.set(p.id, unit.d)
    farm.sessions.set(p.id, 'owner')
    for (const op of ['relax', 'prepare'] as const)
      assert.equal(send(p.id, op, { confirm: true }).stage, 'executed')
  }
  farm.send = async (op, data = {}, id = ids[0]) => {
    traffic.push(op)
    return send(id, op, data)
  }
  return { farm, ids, send, devices, traffic, now }
}

test('09 stop all wins over both first and last delayed join receipts', async () => {
  for (const held of [0, 1]) {
    const { farm, ids, devices, traffic } = bench()
    const arrived = signal(),
      resume = signal()
    const deliver = farm.send
    farm.send = async (op, args, id) => {
      const receipt = await deliver(op, args, id)
      if (op === 'join' && id === ids[held]) {
        arrived.fire()
        await resume.wait
      }
      return receipt
    }
    const starting = farm.startChorus(ids)
    await arrived.wait
    assert.equal(farm.joiningChorus, true)
    assert.equal(farm.chorusTargets.length, 2)
    assert.deepEqual(await farm.startChorus(ids), [])
    const [first, second] = await Promise.all([farm.stopChorus(), farm.stopChorus()])
    assert.equal(first.length + second.length, 0)
    resume.fire()
    await starting
    assert.equal(traffic.includes('sync'), false)
    assert.equal(traffic.filter((op) => op === 'join').length, 2)
    assert.equal(traffic.filter((op) => op === 'leave').length, 2)
    assert.equal(traffic.includes('stop'), false)
    assert.equal(farm.choir.length, 0)
    for (const device of devices.values()) {
      assert.equal(!!device.d.choir, false)
      assert.deepEqual(device.d.vel, zero())
    }
  }
})

test('09 joining, preparing or turning off torque cannot replace a live performance', async () => {
  const { farm, ids, send, devices, now } = bench()
  await farm.startChorus(ids)
  const first = devices.get(ids[0])?.d
  assert.ok(first)
  const initial = first.choir
  assert.ok(initial)
  for (const op of ['join', 'prepare', 'relax'] as const) {
    const r = send(ids[0], op, { value: 'other', part: 2, confirm: true, start: now + 1000 }, 'guest')
    assert.equal(r.stage, 'rejected')
    assert.equal(first.choir === initial, true)
  }
  await farm.stopChorus()
})

test('09 a delayed stop for one group cannot stop a new group on a former member', async () => {
  const { farm, ids, send, devices, now } = bench()
  await farm.startChorus(ids)
  const first = devices.get(ids[0])?.d
  assert.ok(first)
  assert.ok(first.choir)
  assert.equal(send(ids[0], 'leave', { value: first.choir.group }).stage, 'executed')
  assert.equal(
    send(ids[0], 'join', { part: 1, value: 'other', start: now + 1000, confirm: true }, 'guest').stage,
    'executed',
  )
  await farm.stopChorus()
  assert.equal(first.choir?.group, 'other')
  assert.equal(devices.get(ids[1])?.d.choir, null)
})

test('09 failed join leaves only confirmed members waiting, failed stop stays unconfirmed', async () => {
  const { farm, ids, devices, send } = bench()
  assert.equal(send(ids[1], 'fault', { value: 'Missing audio' }).stage, 'executed')
  await farm.startChorus(ids)
  assert.equal(farm.choir.length, 1)
  assert.equal(devices.get(ids[0])?.d.choir?.count, 1)
  assert.equal(devices.get(ids[1])?.d.choir, null)
  assert.equal(send(ids[0], 'fault', { value: 'Network loss' }).stage, 'executed')
  await farm.stopChorus()
  assert.equal(farm.blocked.has(ids[0]), true)
  assert.equal(farm.blocked.has(ids[1]), false)
})

test('09 an unknown join is cancelled even if the duck started listening', async () => {
  const { farm, ids, devices, traffic } = bench()
  const deliver = farm.send
  farm.send = async (op, data, id) => {
    const r = await deliver(op, data, id)
    return op === 'join' && id === ids[1] ? { ...r, stage: 'unknown', reason: 'Lost reply' } : r
  }
  await farm.startChorus(ids)
  assert.equal(traffic.filter((op) => op === 'leave').length, 1)
  assert.equal(devices.get(ids[0])?.d.choir?.count, 1)
  assert.equal(devices.get(ids[1])?.d.choir, null)
  assert.equal(farm.choir.length, 1)
  assert.equal(farm.joiningChorus, false)
  await farm.stopChorus()
  assert.equal(farm.blocked.size, 0)
})

test('09 unpaired or duplicate ducks cannot start, failed sync ends every confirmed member', async () => {
  const { farm, ids, devices, traffic } = bench()
  for (const group of [ids.slice(0, 1), [ids[0], ids[0]], [ids[0], 'unpaired']]) {
    await farm.startChorus(group)
    assert.equal(traffic.length, 0)
    assert.equal(farm.chorusTargets.length, 0)
  }
  const deliver = farm.send
  farm.send = async (op, data, id) => {
    if (op === 'sync' && id === ids[1])
      return { id: '', op, stage: 'rejected', reason: 'Chorus mismatch' }
    return deliver(op, data, id)
  }
  assert.deepEqual(await farm.startChorus(ids), [])
  assert.equal(farm.choir.length, 0)
  assert.equal(traffic.filter((op) => op === 'leave').length, 2)
  for (const device of devices.values()) {
    assert.equal(device.d.choir, null)
    assert.deepEqual(device.d.vel, zero())
  }
})
