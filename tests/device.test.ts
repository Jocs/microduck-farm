import { crossesGoal, goal } from '../src/core/football'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Device } from '../src/core/device'
import { angles, eye, onTarget, project } from '../src/core/geometry'
import {
  type Args,
  type Operation,
  type Role,
  command,
  diagnostics,
  effectiveSupplyTrip,
  failures,
  homeDegrees,
  jointById,
  jointIds,
  modes,
  readMotion,
  zero,
} from '../src/core/protocol'
const pilot: Role = { session: 'desk', near: true, manager: true, sandbox: true }
const phone = { ...pilot, session: 'phone', manager: false }
const web = { ...phone, session: 'web', near: false }
function rig(id = 'Pip') {
  const unit = new Device(id, id === 'Echo' ? 'echo' : 'pip', 1)
  let seq = 0
  const send = (op: Operation, data: Args = {}, who = pilot) =>
    unit.command(command(unit.d, who.session, ++seq, op, data), who)
  const ok = (op: Operation, data: Args = {}, who = pilot) => {
    const r = send(op, data, who)
    assert.ok(['executed', 'accepted'].includes(r.stage), op + ' · ' + r.reason)
    return r
  }
  function run(ms: number, refresh = true, who = pilot) {
    const end = unit.d.now + ms
    while (unit.d.now < end) {
      if (refresh && (unit.d.owner || unit.d.choir)) ok('pulse', {}, who)
      unit.tick(Math.min(end, unit.d.now + 25))
    }
  }
  function take() {
    ok('claim', { confirm: true })
  }
  function joint(id: number) {
    const channel = unit.d.joints.find((j) => j.id === id)
    assert.ok(channel, 'Missing joint ' + id)
    return channel
  }
  return { unit, d: unit.d, send, ok, run, take, joint }
}
test('V377 reports expire on the original sample clock and never infer a stop', () => {
  const { d } = rig()
  const report = {
    homed: true,
    policyEnabled: false,
    controlled: false,
    gamepad: false,
    input: 'drive',
    active: 'none',
    sourceAgeMs: 220,
  } as const
  Object.assign(d, {
    simulated: false,
    app: '1.0.377',
    firmware: 'build-control.141',
    phase: 'control',
    bridge: '0.1.1',
    motionReport: report,
  })
  assert.deepEqual(readMotion(d, 780), report)
  for (const age of [-1, 781, NaN, Infinity]) assert.equal(readMotion(d, age), null)
  for (const patch of [
    { online: false },
    { simulated: true },
    { service: false },
    { firmware: 'control.1410' },
    { app: 'V340' },
    { phase: 'boot' },
    { motionReport: undefined },
    { motionReport: null },
  ]) {
    assert.equal(readMotion({ ...d, ...patch }, 0), null)
  }
  for (const sourceAgeMs of [-1, Infinity, NaN])
    assert.equal(readMotion({ ...d, motionReport: { ...report, sourceAgeMs } }, 0), null)
  Object.assign(d, {
    external: 'Original console',
    motionReport: {
      ...report,
      extra: 'private-model-path',
      active: 'unexpected',
      input: 'unknown-mode',
      gamepad: 0,
      policyEnabled: 'false',
    },
  })
  const link = {
    route: 'Authenticated LAN',
    state: 'Connected',
    failure: '',
    delay: 5,
    relayPercent: null,
    bitrate: 0,
    since: Date.now(),
    consoleUrl: 'http://192.168.222.234:8091/',
  }
  const out = JSON.parse(diagnostics(d, link, 50))
  assert.deepEqual(out.motionReport, {
    ...report,
    active: '',
    input: '',
    gamepad: null,
    policyEnabled: null,
  })
  assert.doesNotMatch(
    JSON.stringify(out),
    /private-model-path|unexpected|unknown-mode|192\.168|consoleUrl/,
  )
  const expired = JSON.parse(diagnostics(d, undefined, 800))
  assert.equal(expired.motionReport, null)
  assert.equal(expired.controller, 'Unknown')
})
test('simulator separates HOME, explicit walk enable, centering, hold and stop', () => {
  const a = rig()
  a.take()
  const home = a.ok('action', { value: 'HOME' })
  a.run(1000)
  assert.equal(a.ok('query', { value: home.id }).stage, 'executed')
  assert.equal(a.d.home, true)
  assert.equal(a.d.walk, false)
  assert.equal(a.send('drive', { y: 1 }).stage, 'rejected')
  for (let i = 0; i < 2; i++) a.ok('walk', { enable: true })
  a.ok('drive', { y: 1 })
  assert.ok(a.d.vel.y > 0)
  a.ok('drive', {})
  assert.deepEqual(a.d.vel, zero())
  assert.equal(a.d.walk, true)
  assert.equal(a.d.owner, pilot.session)
  for (let i = 0; i < 2; i++) a.ok('walk', { enable: false })
  assert.equal(a.d.walk, false)
  assert.equal(a.d.torque, true)
  a.ok('walk', { enable: true })
  a.ok('drive', { x: 1 })
  a.ok('stop')
  assert.deepEqual(a.d.vel, zero())
  assert.equal(a.d.owner, '')
  assert.equal(a.send('drive', { y: 1 }).stage, 'rejected')
})
test('03 stable id, independent peers, restart clears commands', () => {
  const a = rig(),
    b = rig('Echo')
  a.take()
  a.ok('drive', { y: 1 })
  a.run(110)
  a.ok('restart')
  assert.equal(a.d.id, 'Pip')
  assert.equal(a.d.owner, '')
  assert.deepEqual(a.d.vel, zero())
  assert.notEqual(a.d.id, b.d.id)
})
test('04 target, generation, chronology, action receipt query and deduplication', () => {
  const a = rig(),
    b = rig('Echo')
  a.take()
  a.ok('drive', { y: 1 })
  a.run(125)
  const old = command(a.d, pilot.session, 700, 'drive', { y: -1 })
  assert.equal(b.unit.command(old, pilot).stage, 'rejected')
  assert.equal(a.unit.command(old, web).stage, 'rejected')
  a.ok('release')
  assert.equal(a.unit.command(old, pilot).stage, 'rejected')
  assert.deepEqual(a.d.vel, zero())
  assert.equal(b.d.owner, '')
  a.take()
  const kick = a.ok('action', { value: 'Kick left' })
  assert.equal(kick.stage, 'accepted')
  a.run(175)
  assert.ok((a.joint(22).actual || 0) < homeDegrees[22] - 20)
  assert.ok((a.joint(23).actual || 0) > 20)
  assert.ok((a.joint(12).actual || 0) < homeDegrees[12] - 5)
  assert.ok((a.joint(32).actual || 0) > 15)
  assert.equal(a.send('action', { value: 'Chirp' }).stage, 'rejected')
  a.run(325)
  assert.equal(a.ok('query', { value: kick.id }).stage, 'executed')
  const repeat = { ...command(a.d, pilot.session, 700, 'action', { value: 'Kick left' }), id: kick.id }
  assert.equal(a.unit.command(repeat, pilot).reason, 'Duplicate action')
  assert.equal(a.unit.command({ ...repeat, seq: 699 }, pilot).reason, 'Out of order')
  assert.equal(a.unit.command({ ...repeat, seq: 701, at: a.d.now - 1001 }, pilot).reason, 'Expired input')
  assert.equal(a.d.action, '')
  const original = a.unit.command(command(a.d, pilot.session, 702, 'query', { value: kick.id }), pilot)
  assert.equal(original.stage, 'executed')
  assert.equal(original.reason, 'Kick left complete')
  assert.equal(
    a.unit.command(command(a.d, pilot.session, 703, 'query', { value: 'unseen' }), pilot).stage,
    'unknown',
  )
})
test('05 three terminals, zero before handoff, GameSir and external owners preempt all', () => {
  const a = rig()
  a.take()
  a.ok('drive', { y: 0.8 })
  a.ok('request', { confirm: true }, phone)
  assert.equal(a.send('request', { confirm: true }, web).stage, 'rejected')
  assert.equal(a.send('drive', { x: 1 }, phone).stage, 'rejected')
  a.ok('handoff', { value: phone.session })
  assert.deepEqual(a.d.vel, zero())
  assert.equal(a.d.owner, 'phone')
  a.ok('drive', { x: 1 }, phone)
  assert.equal(a.send('drive', { x: -1 }).stage, 'rejected')
  a.ok('stop', {}, web)
  for (const value of ['Original console', 'AI control', 'GameSir', 'Unknown owner', 'Maintenance']) {
    a.take()
    a.ok('drive', { y: 1 })
    a.ok('fault', { value })
    assert.equal(a.d.external, value)
    assert.deepEqual(a.d.vel, zero())
    assert.equal(a.send('claim', { confirm: true }).stage, 'rejected')
    a.ok('recover')
    assert.equal(a.d.owner, '')
  }
})
test('06 measured and target differ, feedback projects to the center and freezes on staleness', () => {
  for (const r of [rig(), rig('Echo')]) {
    r.take()
    const look = angles(r.d.pose, r.d.ball)
    const x = project(r.d.pose, r.d.ball, 960, 540).x
    assert.equal(x > 480, r.d.skin === 'pip')
    assert.ok(!onTarget(r.d))
    r.ok('aim', { yaw: look.yaw, pitch: look.pitch })
    r.run(25)
    assert.notEqual(r.joint(32).actual, r.joint(32).target)
    r.run(380)
    assert.ok(onTarget(r.d))
    assert.deepEqual(
      r.d.joints.map((j) => j.id),
      [...jointIds],
    )
    r.ok('fault', { value: 'Stale telemetry' })
    const frames = structuredClone(r.d.joints)
    r.run(1180)
    assert.deepEqual(r.d.joints, frames)
    assert.ok(r.d.now - r.d.sampled > 1000)
    r.ok('recover')
    r.ok('fault', { value: 'Joint offline' })
    assert.equal(r.joint(13).actual, null)
  }
})
test('06 HOME and look commands use the V377 axes even with reordered telemetry', () => {
  const r = rig()
  for (const id of jointIds) assert.equal(r.joint(id).actual, homeDegrees[id])
  r.d.joints.reverse()
  r.take()
  for (const [yaw, pitch] of [
    [-72, 34],
    [72, -44],
    [0, 0],
  ]) {
    r.ok('aim', { yaw, pitch })
    r.run(700)
    assert.ok(Math.abs(r.d.pose.yaw - yaw) < 0.1)
    assert.ok(Math.abs(r.d.pose.pitch - pitch) < 0.1)
    if (yaw) assert.ok(yaw * (r.joint(32).actual ?? 0) < 0)
    for (const { id, target } of r.d.joints) {
      const [min, max] = jointById[id].range
      assert.ok(target !== null && target >= min && target <= max)
    }
  }
  r.ok('fault', { value: 'Joint offline' })
  assert.deepEqual(
    r.d.joints.filter((j) => j.actual === null).map((j) => j.id),
    [13],
  )
})
test('V377 sit settles at the official angles, leaves the head free and rises neck first', () => {
  const r = rig()
  r.take()
  const p = r.d.pose
  p.heading = 90
  const start = eye(p)
  const action = (value: string) => r.ok('action', { value })
  const seat = () => {
    for (const [i, angle] of [0, 0, 23.37, -77.35, 0].entries()) {
      assert.ok(Math.abs((r.joint(10 + i).actual ?? Infinity) - angle) < 0.02)
      assert.ok(Math.abs((r.joint(20 + i).actual ?? Infinity) + angle) < 0.02)
    }
  }
  for (const rise of ['Stand', 'HOME']) {
    assert.equal(action('Stand').stage, 'executed')
    assert.equal(action('Sit').stage, 'accepted')
    assert.equal(r.d.actionEnd - r.d.actionAt, 2000)
    r.run(400)
    assert.ok(eye(p).x < start.x - 0.04 && eye(p).h > start.h - 0.05)
    r.run(350)
    assert.ok((r.joint(13).actual ?? 0) < -45)
    r.run(1100)
    seat()
    assert.equal(r.d.action, 'Sit')
    r.run(150)
    assert.equal(r.d.sitting, true)
    assert.equal(r.d.walk, false)
    assert.equal(r.send('drive', { y: 1 }).stage, 'rejected')
    assert.ok(Math.abs(eye(p).h - start.h + 0.54) < 0.01)
    assert.ok(Math.abs(eye(p).x - start.x + 0.625) < 0.01)
    assert.ok(Math.abs(eye(p).z - start.z) < 0.01)
    assert.equal(action('Sit').stage, 'executed')
    assert.equal(r.d.action, '')
    action('Nod')
    r.run(390)
    assert.ok((r.joint(31).actual ?? 0) > 56)
    assert.ok(Math.abs((r.joint(30).actual ?? 0) - 20) < 0.05)
    seat()
    r.run(500)
    r.ok('aim', { yaw: 40, pitch: 8 })
    r.run(500)
    assert.ok(Math.abs(p.yaw - 40) < 0.1 && Math.abs(p.pitch - 8) < 0.1)
    seat()
    action(rise)
    assert.equal(r.d.actionEnd - r.d.actionAt, 1000)
    r.run(280)
    assert.ok((r.joint(30).actual ?? 0) < 0 && p.pitch < -25)
    assert.ok(Math.abs(p.yaw) < 1 && (r.joint(13).actual ?? 0) < -64)
    r.run(230)
    assert.ok((r.joint(13).actual ?? -90) > -20)
    r.run(490)
    assert.equal(r.d.sitting, false)
    assert.equal(r.d.walk, false)
    assert.deepEqual([p.x, p.z, p.heading], [0, 0, 90])
    assert.ok(Math.abs(eye(p).x - start.x) < 0.01)
    assert.ok(Math.abs(eye(p).h - start.h) < 0.01)
    assert.ok(Math.abs(p.pitch) < 1)
  }
})
test('starting to sit blocks both pending and new remote handoffs until walking is restored', () => {
  for (const elapsed of [200, 1600]) {
    const r = rig()
    r.take()
    r.ok('camera', { enable: true }, web)
    const request = () => r.send('request', { confirm: true }, web)
    assert.equal(request().stage, 'executed')
    r.ok('action', { value: 'Sit' })
    assert.equal(r.d.walk, false)
    assert.equal(r.d.ready, false)
    r.run(elapsed)
    assert.equal(r.send('handoff', { value: web.session }).stage, 'rejected')
    assert.equal(r.d.owner, pilot.session)
    assert.equal(r.d.requester, '')
    assert.equal(r.d.action, 'Sit')
    assert.equal(request().stage, 'rejected')
    r.run(2000 - elapsed)
    r.ok('action', { value: 'Stand' })
    r.run(1000)
    assert.equal(request().stage, 'rejected')
    r.ok('walk', { enable: true })
    assert.equal(request().stage, 'executed')
    r.ok('handoff', { value: web.session })
    r.ok('drive', { y: 0.1 }, web)
  }
})
test('relative seated gaze starts at the resting pitch and explicit zero still aims level', () => {
  const r = rig()
  r.take()
  r.ok('action', { value: 'Sit' })
  r.run(2050)
  const rest = r.d.pose.pitch
  assert.ok(rest < -3)
  r.ok('drive', { pitch: -0.1 })
  r.run(200)
  assert.ok(r.d.pose.pitch < rest - 0.4)
  r.ok('center')
  r.run(500)
  assert.ok(Math.abs(r.d.pose.pitch - rest) < 0.05)
  r.ok('drive', { yaw: 0.1 })
  r.run(200)
  assert.ok(r.d.pose.yaw > 0.5)
  assert.ok(Math.abs(r.d.pose.pitch - rest) < 0.05)
  r.ok('aim', { pitch: 0 })
  r.run(500)
  assert.ok(Math.abs(r.d.pose.pitch) < 0.05)
})
test('stopping during a settle window never replays the opposite posture', () => {
  const r = rig()
  for (const [value, wait, sitting] of [
    ['Sit', 1600, true],
    ['Stand', 850, false],
  ] as const) {
    r.take()
    const id = r.ok('action', { value }).id
    r.run(wait)
    const height = eye(r.d.pose).h
    r.ok('stop')
    r.run(600)
    assert.equal(r.send('query', { value: id }).stage, 'rejected')
    assert.equal(r.d.action, '')
    assert.equal(r.d.sitting, sitting)
    assert.deepEqual(r.d.vel, zero())
    assert.ok(Math.abs(eye(r.d.pose).h - height) < 0.01)
  }
})
test('07 pair, HID and virtual fault, repair, reconnect, priority, forget', () => {
  const r = rig()
  const next = (value: string) => r.ok('pad', { value, confirm: true, start: 2 })
  assert.equal(r.send('pad', { value: 'Slow flash' }).stage, 'rejected')
  assert.equal(r.send('relax', { confirm: true }, web).stage, 'rejected')
  r.ok('relax', { confirm: true })
  assert.equal(r.d.torque, false)
  for (const step of ['Slow flash', 'Fast flash', 'Found', 'Bluetooth']) next(step)
  r.ok('fault', { value: 'HID failure' })
  assert.equal(r.send('pad', { value: 'HID', confirm: true }).stage, 'rejected')
  next('repair')
  next('HID')
  r.ok('fault', { value: 'Virtual input failure' })
  assert.equal(r.send('pad', { value: 'Ready', confirm: true }).stage, 'rejected')
  next('repair')
  next('HID')
  next('Ready')
  assert.equal(r.d.external, 'GameSir')
  next('disconnect')
  assert.equal(r.d.pad, 'Saved')
  r.take()
  r.ok('action', { value: 'HOME' })
  r.run(960)
  r.ok('walk', { enable: true })
  r.ok('drive', { y: 1 })
  r.ok('fault', { value: 'GameSir' })
  assert.deepEqual(r.d.vel, zero())
  next('disconnect')
  assert.equal(r.d.owner, '')
  next('reconnect')
  next('forget')
  assert.equal(r.d.address, '')
})
test('07 controller maintenance cannot clear a safety fault or displace another controller', () => {
  for (const issue of ['Original console', 'Low voltage', 'Joint offline', 'Stale telemetry']) {
    const r = rig()
    r.ok('relax', { confirm: true })
    r.ok('fault', { value: 'GameSir' })
    r.ok('fault', { value: issue })
    for (const value of ['reconnect', 'repair', 'forget']) {
      assert.equal(r.send('pad', { value, confirm: true }).stage, 'rejected')
      assert.equal(r.d.fault, issue)
      assert.equal(r.d.pad, 'Saved')
    }
    assert.equal(r.send('claim', { confirm: true }).stage, 'rejected')
  }
})
test('08 behaviors progress, pause, recover, track and stop with loss of heartbeat', () => {
  for (const mode of modes)
    for (const scenario of ['Network loss', 'Bridge crash', 'client exit', 'timeout']) {
      const r = rig()
      r.take()
      r.ok('mode', { value: mode, confirm: true })
      if (mode === 'Explore') {
        r.run(300)
        assert.ok(r.d.vel.y > 0)
        r.ok('drive', { x: 0.5 })
        r.run(120)
        assert.ok(r.d.paused)
        r.ok('mode', { value: 'Resume' })
        r.run(20000)
        assert.ok(r.d.logs.some((x) => x.text.includes('Turning at obstacle')))
        r.ok('fault', { value: 'Missing ToF' })
        assert.equal(r.d.mode, '')
        r.ok('recover')
        r.take()
        r.ok('mode', { value: mode, confirm: true })
      } else if (mode === 'Football') {
        r.run(1600)
        assert.equal(r.d.soccer?.step, 'approach')
        assert.ok(r.d.vel.y > 0)
      } else {
        r.run(1600)
        if (mode === 'Person') {
          assert.equal(r.d.vel.y, 0)
          r.ok('follow', { confirm: true, enable: true })
          r.run(200)
        }
        assert.ok(r.d.vel.y > 0)
        r.ok('target', { enable: false })
        r.run(100)
        assert.equal(r.d.vel.y, 0)
        r.ok('target', { enable: true, x: 2, y: 9 })
        r.run(1500)
        if (mode === 'Person') assert.equal(r.d.follow, false)
      }
      const last = r.d.now
      if (scenario === 'client exit') r.unit.detach('desk')
      else if (scenario !== 'timeout') r.ok('fault', { value: scenario })
      r.run(1050, false)
      assert.equal(r.d.mode, '')
      assert.deepEqual(r.d.vel, zero())
      assert.equal(r.d.owner, '')
      assert.ok(r.d.lastExit >= last && r.d.lastExit - last <= 1000)
    }
})
test('07/09 first-time setup requires torque feedback from every joint', () => {
  const r = rig()
  r.ok('relax', { confirm: true })
  const missing = r.d.joints.pop()
  assert.ok(missing)
  assert.equal(r.send('prepare', { confirm: true }).stage, 'rejected')
  assert.equal(r.send('pad', { confirm: true, value: 'Fast flash' }).stage, 'rejected')
  assert.equal(r.d.prepared, false)
  r.d.joints.push(missing)
  r.ok('prepare', { confirm: true })
})
test('09 chorus faults block setup and interrupt a performance but allow idle torque release', () => {
  for (const value of ['Missing audio', 'BLE unavailable', 'Audio busy', 'Incompatible version']) {
    const r = rig()
    r.take()
    r.ok('fault', { value })
    const confirm = { confirm: true }
    // When busy the fault remains the first reason reported, even for relax.
    for (const op of ['relax', 'prepare', 'join'] as const) {
      const receipt = r.send(op, confirm)
      assert.equal(receipt.stage, 'rejected')
      assert.equal(receipt.reason, value)
    }
    assert.equal(r.d.torque, true)
    r.ok('release')
    r.ok('relax', confirm)
    assert.equal(r.d.torque, false)
    assert.equal(r.send('prepare', confirm).reason, value)
    assert.equal(r.send('join', confirm).reason, value)
    r.ok('recover')
    assert.equal(r.send('join', confirm).reason, 'Prepare first')
    r.ok('prepare', confirm)
    r.ok('join', { ...confirm, value: 'show', part: 1, start: 401 })
    r.ok('fault', { value })
    assert.equal(r.d.choir, null)
    assert.equal(r.d.phase, 'Holding')
  }
})
test('09 simulated BLE preparation, missing audio, split parts, shared beat, wait and leave', () => {
  const a = rig(),
    b = rig('Echo')
  for (const r of [a, b]) {
    assert.equal(r.send('prepare', { confirm: true }).stage, 'rejected')
    r.ok('relax', { confirm: true })
    r.ok('fault', { value: 'Missing audio' })
    assert.equal(r.send('prepare', { confirm: true }).stage, 'rejected')
    r.ok('recover')
    r.ok('prepare', { confirm: true })
    r.ok('join', { confirm: true, value: 'show', part: r === a ? 1 : 2, start: 401 })
    r.run(50)
    assert.equal(r.d.phase, 'Waiting for partner')
    r.ok('sync', { value: 'show', count: 2 })
    r.run(1350)
  }
  assert.equal(a.d.choir?.beat, b.d.choir?.beat)
  assert.notEqual(a.d.choir?.part, b.d.choir?.part)
  assert.match(a.d.phase, /Singing/)
  assert.ok(Math.abs(a.joint(32).actual || 0) > 1)
  assert.ok((a.joint(32).actual || 0) * (b.joint(32).actual || 0) < 0)
  const high = rig('Dot')
  high.ok('relax', { confirm: true })
  high.ok('prepare', { confirm: true })
  high.ok('join', { confirm: true, value: 'three', part: 3, start: 401 })
  high.ok('sync', { value: 'three', count: 3 })
  high.run(500)
  assert.equal(high.d.choir?.beat, 0)
  assert.ok((high.joint(34).actual || 0) > 8)
  high.run(375)
  assert.equal(high.d.choir?.beat, 1)
  assert.equal(high.joint(34).target, 0)
  assert.ok((high.joint(34).actual ?? 19) < 1)
  high.ok('leave', { value: 'three' })
  b.ok('leave', { value: 'show' })
  a.ok('sync', { value: 'show', count: 1 })
  a.run(50)
  assert.equal(a.d.phase, 'Waiting for partner')
  a.ok('leave', { value: 'show' })
  assert.equal(a.d.choir, null)
  assert.equal(b.d.choir, null)
})
test('10 remote path requires vision, limits speed and rejects on-site actions', () => {
  const r = rig()
  assert.equal(r.send('claim', { confirm: true }, web).stage, 'rejected')
  r.ok('camera', { enable: true }, web)
  r.ok('claim', { confirm: true }, web)
  assert.equal(r.send('action', { value: 'Kick right' }, web).stage, 'rejected')
  r.ok('drive', { y: 1 }, web)
  assert.ok(r.d.vel.y > 0 && r.d.vel.y < 0.4)
  r.ok('camera', { enable: false }, web)
  assert.equal(r.d.owner, '')
  assert.deepEqual(r.d.vel, zero())
})
test('11 video loss and complete simulator fault matrix, recovery is view only', () => {
  for (const value of failures) {
    const r = rig()
    r.take()
    r.ok('drive', { y: 1 })
    assert.equal(r.send('fault', { value }, phone).stage, 'rejected')
    r.ok('fault', { value })
    r.run(1200, false)
    assert.equal(r.d.fault, value)
    assert.deepEqual(r.d.vel, zero())
    r.ok('recover')
    assert.equal(r.d.owner, '')
    assert.ok(r.d.online)
  }
})
test('supply diagnostics preserve the fault sample and never upgrade an uncertain release', () => {
  const r = rig()
  const reason = 'Check servo temperature and voltage on site.'
  const failed = 'Input release unconfirmed. Check the duck on site.'
  const sample = { volts: 6.99, hottest: 60, inputReleased: true, extra: 'privateExtra' }
  r.d.logs.push({ time: 2, source: 'bridge', level: 'warning', text: reason, supplyTrip: sample })
  r.d.volts = 7.5
  r.d.hottest = 36
  const report = JSON.parse(diagnostics(r.d))
  assert.deepEqual(report.events.at(-1).supplyTrip, {
    volts: 6.99,
    hottest: 60,
    inputReleased: true,
    causes: ['low_voltage', 'high_temperature'],
  })
  assert.equal(effectiveSupplyTrip(failed, sample), undefined)
  assert.equal(effectiveSupplyTrip(reason, { ...sample, inputReleased: false }), undefined)
  assert.equal(effectiveSupplyTrip(reason, { ...sample, causes: ['high_voltage'] }), undefined)
  assert.equal(effectiveSupplyTrip(reason, { ...sample, volts: 7, hottest: 59.99 }), undefined)
  assert.equal(effectiveSupplyTrip(reason, { ...sample, volts: Number.NaN }), undefined)
  assert.deepEqual(
    effectiveSupplyTrip(failed, { volts: 8.51, hottest: null, inputReleased: false })?.causes,
    ['high_voltage', 'temperature_unavailable'],
  )
  assert.deepEqual(
    effectiveSupplyTrip(reason, { volts: null, hottest: 36, inputReleased: true })?.causes,
    ['voltage_unavailable'],
  )
})

test('12 redact diagnostics before export', () => {
  const r = rig()
  r.d.logs.push({
    time: 0,
    source: 'network',
    level: 'info',
    text: 'https://localhost/link#abc 192.168.0.1 token=ExampleSecret 12345678 fe80::43:b5',
  })
  r.d.logs.push({
    time: 1,
    source: 'network',
    level: 'warning',
    text: 'Authorization: Bearer short.value.1\nCookie: first=one; second=two\nssid="My home"',
  })
  Object.assign(r.d.logs[0], { debug: 'privateExtra' })
  Object.assign(r.d.joints[0], { raw: 'privateExtra' })
  r.d.bridge = 'token=privateBridge'
  const report = diagnostics(r.d)
  assert.doesNotMatch(report, /localhost|192\.168|ExampleSecret|12345678|fe80/)
  assert.doesNotMatch(report, /short\.value|second=two|home|privateExtra|privateBridge/)
})
test('8.2 virtual clock 20 independent repetitions per failure class', () => {
  const counts = { switch: 0, claim: 0, lock: 0, disconnect: 0, process: 0 }
  let maxZero = 0,
    maxExit = 0
  for (let i = 0; i < 20; i++) {
    const a = rig(),
      b = rig('Echo')
    a.take()
    a.ok('drive', { y: 1 })
    a.run(25 + i * 3)
    const old = command(a.d, 'desk', 999, 'drive', { y: 1 })
    a.ok('release')
    b.take()
    assert.deepEqual(a.d.vel, zero())
    assert.equal(a.unit.command(old, pilot).stage, 'rejected')
    assert.deepEqual(b.d.vel, zero())
    counts.switch++
    assert.equal(b.send('claim', { confirm: true }, phone).stage, 'rejected')
    assert.equal(b.d.owner, 'desk')
    counts.claim++
    b.ok('drive', { x: 1 })
    b.unit.detach('desk')
    assert.deepEqual(b.d.vel, zero())
    counts.lock++
    a.take()
    a.ok('drive', { y: 1 })
    const last = a.d.now
    a.run(350, false)
    assert.deepEqual(a.d.vel, zero())
    maxZero = Math.max(maxZero, a.d.lastZero - last)
    a.ok('fault', { value: 'Network loss' })
    a.ok('recover')
    assert.equal(a.d.owner, '')
    counts.disconnect++
    b.take()
    b.ok('mode', { value: 'Explore', confirm: true })
    const beat = b.d.now
    b.run(1100, false)
    assert.equal(b.d.mode, '')
    maxExit = Math.max(maxExit, b.d.lastExit - beat)
    b.ok('fault', { value: 'Bridge crash' })
    b.ok('restart')
    assert.equal(b.d.owner, '')
    counts.process++
  }
  assert.ok(maxZero <= 300 && maxExit <= 1000)
  console.log({ counts, maxZero, maxExit })
})
test('Auto soccer tracks a live ball, selects the correct leg and only scores across the goal line', () => {
  for (const ms of [16, 50, 120]) {
    for (const x of [-3.1, -2.44, 0, 1.48, 3.1]) {
      const r = rig()
      const bench = structuredClone(r.d.ball)
      r.take()
      r.ok('mode', { value: 'Football', x, y: x === 0 ? 5.9 : 4.75, confirm: true })
      const s = r.d.soccer
      assert.ok(s)
      const phases = new Set<string>()
      let hip = 0,
        other = 0,
        flight = 0
      while (r.d.now < 12500 && s.step !== 'goal') {
        phases.add(s.step)
        r.ok('pulse')
        r.unit.tick(r.d.now + ms)
        if (s.step === 'swing' || s.step === 'flight') {
          const right = (r.joint(12).actual ?? 0) - homeDegrees[12]
          const left = homeDegrees[22] - (r.joint(22).actual ?? 0)
          hip = Math.max(hip, x < 0 ? left : right)
          other = Math.max(other, Math.abs(x < 0 ? right : left))
          flight = Math.max(flight, r.d.ball.h)
        }
        if (r.d.ball.z < goal.z + goal.radius) assert.equal(s.goals, 0)
      }
      assert.deepEqual([...phases], ['scan', 'approach', 'align', 'swing', 'flight'])
      assert.equal(s.foot, x < 0 ? 'left' : 'right')
      // The support hip counter-rotates while the striking knee folds.
      assert.ok(hip > 27 && other > 6 && other < 13)
      assert.ok(flight > goal.radius + 0.23)
      assert.equal(s.goals, 1)
      assert.equal(s.step, 'goal')
      assert.ok(r.d.ball.z >= goal.z + goal.radius)
      assert.deepEqual(r.d.vel, zero())
      r.ok('mode', { value: 'Replay', x: -x, confirm: true })
      assert.equal(r.d.soccer?.goals, 1)
      assert.equal(r.d.soccer?.round, 2)
      assert.equal(r.send('mode', { value: 'Replay', confirm: true }).stage, 'rejected')
      r.ok('mode', { value: 'Exit' })
      assert.deepEqual(r.d.ball, bench)
      assert.equal(r.d.soccer, undefined)
      assert.deepEqual(r.d.vel, zero())
    }
  }
})

test('Soccer rejects wide and high shots, never awards a partial crossing or scores after Stop', () => {
  const a = { x: 0, z: goal.z, h: goal.radius },
    b = { ...a, z: a.z + 1 }
  assert.equal(crossesGoal(a, b), true)
  assert.equal(crossesGoal(a, { ...a, z: a.z + 0.2 }), false)
  assert.equal(crossesGoal({ ...a, x: 2 }, { ...b, x: 2 }), false)
  assert.equal(crossesGoal({ ...a, h: goal.height }, { ...b, h: goal.height }), false)
  for (const scenario of ['miss', 'stop', 'handoff', 'stale', 'disconnect', 'frozen']) {
    const r = rig()
    r.take()
    r.ok('mode', { value: 'Football', confirm: true })
    while (r.d.soccer?.step !== 'flight' && r.d.now < 11000) r.run(20)
    const s = r.d.soccer
    assert.ok(s && s.step === 'flight')
    if (scenario === 'miss') {
      s.velocity.x = 8
      r.run(1700)
      assert.equal(r.d.soccer?.step, 'miss')
      assert.equal(s.goals, 0)
      continue
    }
    if (scenario === 'stop') r.ok('stop')
    if (scenario === 'handoff') {
      r.ok('request', { confirm: true }, phone)
      r.ok('handoff', { value: phone.session })
    }
    if (scenario === 'stale') r.ok('fault', { value: 'Stale telemetry' })
    if (scenario === 'disconnect') r.unit.detach('desk')
    if (scenario === 'frozen') r.ok('fault', { value: 'Frozen video' })
    assert.equal(r.d.soccer, undefined)
    r.run(2200, false)
    assert.deepEqual(r.d.vel, zero())
    assert.equal(s.goals, 0)
    assert.equal(r.d.mode, '')
  }
})

test('Soccer needs an explicit local sandbox claim and cannot be injected into a real duck', () => {
  const r = rig()
  const data = { value: 'Football', confirm: true }
  assert.equal(r.send('mode', data).stage, 'rejected')
  r.take()
  for (const role of [
    { ...pilot, near: false },
    { ...pilot, sandbox: false },
  ])
    assert.equal(r.send('mode', data, role).stage, 'rejected')
  assert.equal(r.send('mode', { value: 'Football' }).stage, 'rejected')
  r.ok('walk', { enable: false })
  assert.equal(r.send('mode', data).stage, 'rejected')
  r.ok('walk', { enable: true })
  r.d.simulated = false
  assert.equal(r.send('mode', data).stage, 'rejected')
  assert.equal(r.d.mode, '')
  assert.deepEqual(r.d.vel, zero())
})

test('virtual gamepad gestures run only in a walking simulator with an on-site operator', () => {
  for (const [value, duration] of [
    ['Forward roll', 1000],
    ['Ground pick', 2800],
    ['Play dead', 5200],
  ] as const) {
    const r = rig()
    assert.equal(r.send('action', { value }).stage, 'rejected')
    r.take()
    r.ok('walk', { enable: false })
    assert.equal(r.send('action', { value }).stage, 'rejected')
    r.ok('walk', { enable: true })
    r.ok('action', { value })
    r.run(duration / 2)
    assert.equal(r.d.action, value)
    assert.ok(Math.abs(r.d.pose.lean) + Math.abs(r.d.pose.roll) > 25)
    r.run(duration / 2 + 180)
    assert.equal(r.d.action, '')
    assert.ok(Math.abs(r.d.pose.lean) + Math.abs(r.d.pose.roll) < 2)
  }
})
