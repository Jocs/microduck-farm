import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { Device } from '../src/core/device'
import { DEG, lookDirection, lookJoints } from '../src/core/geometry'
import {
  command,
  homeDegrees,
  jointById,
  jointName,
  type Action,
  type Args,
  type Operation,
} from '../src/core/protocol'
import { bindRig } from '../src/web/views/kinematics'

const bytes = readFileSync('public/media/duck-console.glb')
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
const asset = loader.parseAsync(Uint8Array.from(bytes).buffer, '')

async function model() {
  const rig = bindRig((await asset).scene.clone(true))
  const node = (name: string) => {
    const object = rig.root.getObjectByName(name)
    assert.ok(object, name)
    return object
  }
  const point = (name: string) => node(name).getWorldPosition(new THREE.Vector3()).multiplyScalar(100)
  const extent = () => new THREE.Box3().setFromObject(rig.root, true)
  return { ...rig, node, point, extent }
}

function near(actual: number, expected: number, tolerance = 0.01) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected} by more than ${tolerance}`,
  )
}

function animate(rig: Awaited<ReturnType<typeof model>>) {
  const unit = new Device('Pip', 'pip', 1)
  const { d } = unit
  const pilot = { session: 'desk', near: true, manager: true, sandbox: true }
  let seq = 0
  function send(op: Operation, args: Args = {}) {
    const receipt = unit.command(command(d, pilot.session, ++seq, op, args), pilot)
    assert.notEqual(receipt.stage, 'rejected', receipt.reason)
  }
  send('claim', { confirm: true })
  rig.feedback(d)
  return {
    d,
    send,
    play: (value: Action) => send('action', { value }),
    advance: (ms: number) => {
      for (let elapsed = 0; elapsed < ms; elapsed += 25) {
        if (d.owner) send('pulse')
        unit.tick(d.now + Math.min(25, ms - elapsed))
      }
      rig.feedback(d)
      rig.root.updateMatrixWorld(true)
    },
  }
}

test('previous lazy chunks can still load the original rig with its J34 hinge', async () => {
  const legacy = readFileSync('public/media/duck.glb')
  const { scene } = await loader.parseAsync(Uint8Array.from(legacy).buffer, '')
  assert.ok(scene.getObjectByName('J34'))
})

test('the console and website models share their V377 joint frames', async () => {
  const site = readFileSync('public/media/duck-v377.glb')
  const { scene } = await loader.parseAsync(Uint8Array.from(site).buffer, '')
  const a = bindRig(scene)
  const b = await model()
  for (const { id, node } of a.links) {
    const other = b.links.find((link) => link.id === id)
    assert.ok(other)
    assert.equal(node.parent?.name, other.node.parent?.name)
    near(node.position.distanceTo(other.node.position), 0, 0.0001)
  }
})

test('shipped glTF matches V377 hinge centres and directions at zero, with a fixed bill', async () => {
  const rig = await model()
  const zero = Object.fromEntries(rig.links.map((j) => [j.id, 0]))
  rig.pose(zero)
  // Independent measurements in mm from the torso, in glTF left/up/forward order.
  const pivots = [
    [10, 0, -17.5, -5, 6, 0, -1, 0],
    [11, 10, -17.5, -17.5, 22.5, 0, 0, 1],
    [12, 11, -42.5, -17.5, 4, -1, 0, 0],
    [13, 12, -38.5, -39.5, -31.777, 1, 0, 0],
    [14, 13, -64.5, -81.5, -31.777, -1, 0, 0],
    [20, 0, 17.5, -5, 6, 0, -1, 0],
    [21, 20, 17.5, -17.5, 22.5, 0, 0, 1],
    [22, 21, 42.5, -17.5, 4, 1, 0, 0],
    [23, 22, 38.5, -39.5, -31.777, -1, 0, 0],
    [24, 23, 64.5, -81.5, -31.777, 1, 0, 0],
    [30, 0, 14.501, 32.442, 26, -1, 0, 0],
    [31, 30, 14.501, 82.442, 26, 1, 0, 0],
    [32, 31, 0.001, 101.135, 26, 0, 1, 0],
    [33, 32, 0.001, 115.635, 8.1, 0, 0, -1],
  ]
  assert.equal(rig.links.filter((j) => j.axis).length, 14)
  assert.equal(rig.root.getObjectByName('J34'), undefined)
  assert.equal(rig.node('S34').parent, rig.node('J33'))
  for (const [id, parent, x, y, z, ax, ay, az] of pivots) {
    const name = 'J' + id
    assert.equal(rig.node(name).parent?.name, parent ? 'J' + parent : 'Torso')
    const { home, range } = jointById[id]
    assert.ok(range[0] <= home && home <= range[1])
    for (const angle of [-10, 10, ...range]) {
      rig.pose({ ...zero, [id]: angle })
      const offset = rig.point(name).sub(rig.point('Torso'))
      near(offset.distanceTo(new THREE.Vector3(x, y, z)), 0)
      const expected = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(ax, ay, az), angle * DEG)
      near(rig.node(name).getWorldQuaternion(new THREE.Quaternion()).angleTo(expected), 0, 1e-5)
    }
  }
  rig.pose(zero)
  const bill = rig.point('S34')
  rig.pose({ ...zero, 34: 30 })
  near(rig.point('S34').distanceTo(bill), 0)
  assert.equal(rig.node('S34').quaternion.w, 1)
})

test('workbench tracking matches a full pose while both feet stay planted', async () => {
  const rig = await model()
  rig.root.rotation.y = -41 * DEG
  rig.root.position.set(1.48, 0.003, 0.12)
  const feet = [rig.point('J14'), rig.point('J24')]
  for (const yaw of [-21, 9, 72]) {
    const angles = { 30: 14, 31: 39, 32: yaw, 33: -7 }
    rig.look(angles)
    const eye = rig.point('Cowl')
    const facing = rig.node('Cowl').getWorldDirection(new THREE.Vector3())
    rig.pose(angles)
    near(rig.point('J14').distanceTo(feet[0]), 0)
    near(rig.point('J24').distanceTo(feet[1]), 0)
    near(rig.point('Cowl').distanceTo(eye), 0)
    near(rig.node('Cowl').getWorldDirection(new THREE.Vector3()).distanceTo(facing), 0, 1e-6)
  }
})

test('HOME proportions, mirrored gait, ground contact, and the mounted eye stay consistent', async () => {
  const rig = await model()
  const size = rig.extent().getSize(new THREE.Vector3()).multiplyScalar(100)
  near(size.x, 142.06, 1.5)
  near(size.y, 271.63, 1)
  near(size.z, 122.69, 1.5)
  for (const [id, x, y, z] of [
    [13, -35.322, -54.746, -18.363],
    [14, -57.931, -94.631, 0.022],
    [24, 57.931, -94.631, 0.022],
    [32, 0.001, 98.12, 8.899],
    [33, 0.001, 112.62, -9.001],
  ]) {
    near(
      rig
        .point('J' + id)
        .sub(rig.point('Torso'))
        .distanceTo(new THREE.Vector3(x, y, z)),
      0,
    )
  }
  for (const [yaw, pitch, lean, roll] of [
    [0, 0, 0, 0],
    [-50, 26, 2, 6],
    [65, -35, -3, 4],
  ]) {
    const head = lookJoints(yaw, pitch, lean, roll)
    rig.pose({ ...head, 33: 9 }, lean, roll)
    const forward = rig.node('Cowl').getWorldDirection(new THREE.Vector3())
    near(Math.atan2(-forward.x, forward.z) / DEG, yaw)
    near(Math.asin(forward.y) / DEG, pitch)
    const pov = lookDirection(head[30] - head[31], head[32], lean, roll)
    near(pov.yaw, yaw)
    near(pov.pitch, pitch)
    near(rig.extent().min.y, 0, 1e-6)
  }
  for (const id of [10, 20]) {
    const side = id === 10 ? 1 : -1
    rig.pose({ [id + 2]: homeDegrees[id + 2] + side * 39, [id + 4]: homeDegrees[id + 4] - side * 26 })
    const foot = rig.point('J' + (id + 4))
    assert.ok(foot.z > 40 && foot.y > 32)
    near(rig.extent().min.y, 0, 1e-6)
  }
})

test('sit rolls over the heels to knee support, then rises without sliding or accumulating travel', async () => {
  const rig = await model()
  const { play, advance, d } = animate(rig)
  const foot = rig.node('J14')
  const soleMeshes: THREE.Mesh[] = []
  foot.traverse((mesh) => {
    if (mesh instanceof THREE.Mesh && mesh.material.name === 'Sole') soleMeshes.push(mesh)
  })
  assert.ok(soleMeshes.length)
  const point = new THREE.Vector3()
  const contact = new THREE.Vector3()
  const start = rig.point('Torso')
  const forward = () => foot.getWorldDirection(new THREE.Vector3()).y
  let seatedNeck = 0
  for (const action of ['Sit', 'Stand'] as const) {
    play(action)
    let slip = 0
    for (let ms = 0; ms <= (action === 'Sit' ? 2000 : 1000); ms += 25) {
      const last = contact.z
      foot.worldToLocal(contact)
      advance(ms ? 25 : 0)
      // Track the previous contact point on the rotating sole, not the
      // ankle centre. The next lowest point moves as the toe lifts.
      if (ms) slip += 100 * (foot.localToWorld(contact).z - last)
      assert.ok(Math.abs(slip) < 3, action + ' heel slip (mm) ' + slip)
      contact.y = Infinity
      for (const mesh of soleMeshes) {
        const positions = mesh.geometry.getAttribute('position')
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld)
          if (point.y < contact.y) contact.copy(point)
        }
      }
      assert.ok(contact.y >= -1e-5 && contact.y < 0.015)
      const trunk = rig.point('Torso')
      near(trunk.y, start.y + 100 * (d.pose.shift?.up ?? 0), 2)
      if (ms % 250 === 0) near(rig.extent().min.y, 0, 1e-6)
      if (action === 'Sit' && ms === 2000) {
        near(trunk.y, 63.5, 1)
        near(trunk.z, -62.5, 0.5)
        near(rig.point('J13').y, 13, 1)
        assert.ok(forward() > 0.98)
        seatedNeck = rig.point('J32').z - trunk.z
      }
      if (action === 'Stand' && ms === 300) {
        assert.ok(trunk.y < 77 && rig.point('J32').z - trunk.z > seatedNeck + 25)
      }
    }
  }
  near(rig.point('Torso').distanceTo(start), 0, 1)
  near(forward(), 0, 0.02)
})

test('both kick trajectories reach the ball on the strike frame and keep the other foot down', async () => {
  for (const left of [true, false]) {
    const rig = await model()
    const { play, advance } = animate(rig)
    const swing = rig.node(left ? 'J24' : 'J14')
    const support = rig.node(left ? 'J14' : 'J24')
    const ball = new THREE.Vector3(left ? 26.8 : -26.8, 38, 124)
    const point = new THREE.Vector3()
    function gap() {
      swing.updateWorldMatrix(true, true)
      let distance = Infinity
      swing.traverse((mesh) => {
        if (!(mesh instanceof THREE.Mesh)) return
        const positions = mesh.geometry.getAttribute('position')
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).multiplyScalar(100)
          distance = Math.min(distance, point.distanceTo(ball))
        }
      })
      return distance - 38
    }
    play(left ? 'Kick left' : 'Kick right')
    advance(75)
    assert.ok(gap() > 30)
    advance(75)
    near(gap(), 0, 4)
    near(new THREE.Box3().setFromObject(support, true).min.y, 0, 1e-6)
    advance(150)
    assert.ok(gap() > 30)
    advance(350)
    near(rig.point(swing.name).y, 23, 1)
  }
})

test('a seated knee holds its last measurement across loss of control, feedback and recovery', async () => {
  const rig = await model()
  const { d, play, send, advance } = animate(rig)
  play('Sit')
  advance(2050)
  const knee = d.joints.find((j) => j.id === 13)
  assert.ok(knee && knee.actual !== null)
  const angle = knee.actual
  const torso = rig.point('Torso')
  const foot = rig.point('J24')
  const stable = () => {
    near(rig.node('J13').rotation.x / DEG, angle)
    near(rig.point('Torso').distanceTo(torso), 0)
    near(rig.point('J24').distanceTo(foot), 0)
  }
  send('fault', { value: 'Joint offline' })
  assert.equal(d.owner, '')
  assert.equal(knee.actual, null)
  assert.deepEqual([...rig.feedback(d)], [13])
  stable()
  advance(60)
  send('recover')
  assert.equal(knee.actual, angle)
  assert.equal(rig.feedback(d).size, 0)
  stable()
  advance(100)
  stable()
})

test('telemetry follows servo IDs across reordering, missing data and device changes', async () => {
  const rig = await model()
  const { d } = new Device('Pip', 'pip', 1)
  d.joints.reverse()
  assert.deepEqual([30, 31, 32, 33, 34].map(jointName), [
    'Neck pitch',
    'Head pitch',
    'Head yaw',
    'Head roll',
    'Bill',
  ])
  const yaw = d.joints.find((j) => j.id === 32)
  const nod = d.joints.find((j) => j.id === 31)
  assert.ok(yaw && nod)
  yaw.actual = 29
  yaw.target = -55
  rig.feedback(d)
  near(rig.node('J32').rotation.y / DEG, 29)
  yaw.actual = null
  nod.actual = 42
  assert.deepEqual([...rig.feedback(d)], [32])
  near(rig.node('J32').rotation.y / DEG, 29)
  near(rig.node('J31').rotation.x / DEG, 42)
  rig.feedback({ ...d, id: 'Echo' })
  near(rig.node('J32').rotation.y, 0)
  // Preserve the feedback even when the sensor is outside the simulator's nominal range.
  const roll = d.joints.find((j) => j.id === 33)
  assert.ok(roll)
  roll.actual = 28
  rig.feedback(d)
  near(rig.node('J33').rotation.z / DEG, -28)
  roll.actual = null
  rig.feedback({ ...d, boot: d.boot + 1 })
  near(rig.node('J33').rotation.z, 0)
})

test('hardware feedback tracks joint and IMU samples independently of targets and mobile summaries', async () => {
  const rig = await model()
  const { d } = new Device('Pip', 'pip', 1)
  d.simulated = false
  d.feedback = true
  d.sampled = 2000
  d.now = 2600
  d.tiltAt = 2560
  for (const j of d.joints) j.at = 2580
  const yaw = d.joints.find((j) => j.id === 32)
  assert.ok(yaw)
  yaw.target = -52
  yaw.actual = 21
  Object.assign(d.pose, { heading: 23, lean: 12, roll: -3 })
  assert.equal(rig.feedback(d).size, 0)
  const torso = rig.node('Torso')
  near(torso.rotation.x / DEG, 12)
  near(torso.rotation.z / DEG, 3)
  near(rig.root.rotation.y / DEG, -23)
  near(rig.node('J32').rotation.y / DEG, 21)
  d.tiltAt = null
  d.pose.lean = 0
  d.pose.heading = 0
  yaw.actual = 37
  rig.feedback(d)
  near(torso.rotation.x / DEG, 12)
  near(rig.root.rotation.y / DEG, -23)
  near(rig.node('J32').rotation.y / DEG, 37)
  yaw.actual = -90
  yaw.at = 100
  assert.deepEqual([...rig.feedback(d)], [32])
  near(rig.node('J32').rotation.y / DEG, 37)
  rig.feedback({ ...d, boot: d.boot + 1 })
  near(torso.rotation.x, 0)
  near(rig.node('J32').rotation.y, 0)
})

test('in-transit time expires each real measurement once, independently of the summary', async () => {
  const rig = await model()
  const { d } = new Device('Pip', 'pip', 1)
  d.simulated = false
  d.feedback = true
  d.now = 3000
  d.sampled = 2900
  d.tiltAt = 2540
  const yaw = d.joints.find((joint) => joint.id === 32)
  assert.ok(yaw)
  for (const j of d.joints) j.at = 2990
  yaw.at = 2550
  yaw.actual = 17
  d.pose.roll = 5
  const torso = rig.node('Torso')
  // 540 ms after the packet, IMU age is exactly 1000 ms, yaw is 990 ms.
  assert.equal(rig.feedback(d, 640).size, 0)
  near(torso.rotation.z / DEG, -5)
  near(rig.node('J32').rotation.y / DEG, 17)
  // Both old channels now hold their last measurements. Others stay live.
  d.pose.roll = 20
  yaw.actual = 45
  assert.deepEqual([...rig.feedback(d, 660)], [32])
  near(torso.rotation.z / DEG, -5)
  near(rig.node('J32').rotation.y / DEG, 17)
  // The mobile service summary can expire while robotd keeps reporting.
  d.now = 4300
  d.tiltAt = 4280
  for (const j of d.joints) j.at = 4290
  assert.equal(rig.feedback(d, 1450).size, 0)
  near(torso.rotation.z / DEG, -20)
  near(rig.node('J32').rotation.y / DEG, 45)
})
