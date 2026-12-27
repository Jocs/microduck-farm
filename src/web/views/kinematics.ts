import * as THREE from 'three'
import { measured, tiltAge } from '../../core/feedback'
import { DEG } from '../../core/geometry'
import joints from '../../core/joints.json' with { type: 'json' }
import type { Duck } from '../../core/protocol'

// The glTF is authored at zero with aligned link frames. Only the named pivot
// nodes rotate. Sxx housings are fixed to their mounting links, including S34.
export function bindRig(asset: THREE.Group) {
  const root = new THREE.Group()
  root.add(asset)
  function find(name: string) {
    const node = asset.getObjectByName(name)
    if (!node) throw new Error('Missing rig node ' + name)
    return node
  }
  const torso = find('Torso')
  const links = joints.map(({ id, axis, home }) => ({
    id,
    home,
    node: find((axis ? 'J' : 'S') + id),
    axis: axis ? new THREE.Vector3().fromArray(axis) : null,
  }))
  const head = links.filter(({ id }) => id >= 30)
  const meshes: THREE.Mesh[] = []
  asset.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox()
      meshes.push(node)
    }
  })
  // Start with the soles. Only scan vertices when a rotated mesh's bounding
  // box could reach below the current support point (e.g. during a fall).
  const sole = (m: THREE.Mesh) => !Array.isArray(m.material) && m.material.name === 'Sole'
  const contacts = [...meshes.filter(sole), ...meshes.filter((m) => !sole(m))]
  function ground() {
    asset.position.y = 0
    root.updateMatrixWorld(true)
    let bottom = Infinity
    for (const m of contacts) {
      const bounds = m.geometry.boundingBox
      if (!bounds) continue
      const { min, max } = bounds
      const e = m.matrixWorld.elements
      const x = e[1],
        y = e[5],
        z = e[9],
        offset = e[13]
      if (
        offset +
          x * (x > 0 ? min.x : max.x) +
          y * (y > 0 ? min.y : max.y) +
          z * (z > 0 ? min.z : max.z) >=
        bottom
      )
        continue
      const p = m.geometry.getAttribute('position')
      for (let i = 0; i < p.count; i++) {
        bottom = Math.min(bottom, offset + x * p.getX(i) + y * p.getY(i) + z * p.getZ(i))
      }
    }
    asset.position.y = root.position.y - bottom
  }
  function rotate(parts: typeof links, angles: Readonly<Record<number, number>>) {
    for (const { node, axis, id, home } of parts) {
      if (axis) node.quaternion.setFromAxisAngle(axis, (angles[id] ?? home) * DEG)
    }
  }
  // The workbench keeps the body in HOME. Its feet stay planted while looking around.
  function look(angles: Readonly<Record<number, number>>) {
    rotate(head, angles)
  }
  function pose(angles: Readonly<Record<number, number>>, lean = 0, roll = 0, left = 0, forward = 0) {
    asset.position.set(left, 0, forward)
    torso.rotation.set(lean * DEG, 0, -roll * DEG)
    rotate(links, angles)
    ground()
  }
  let source = ''
  let angles: Record<number, number> = {}
  let attitude = { lean: 0, roll: 0, heading: 0 }
  function feedback(d: Duck, summaryAge?: number) {
    // Control can change hands on a fault while the same sensors stay mounted.
    const next = [d.id, d.boot].join(':')
    if (source !== next) {
      source = next
      angles = {}
      attitude = { lean: 0, roll: 0, heading: 0 }
    }
    const unavailable = new Set(links.map((link) => link.id))
    for (const joint of d.joints) {
      if (joint.actual !== null && measured(d, joint, summaryAge)) {
        angles[joint.id] = joint.actual
        unavailable.delete(joint.id)
      }
    }
    // A missing channel holds its last measurement. A never-seen angle is
    // shown dimmed at zero. Neither may fall back to a motion target.
    for (const id of unavailable) angles[id] ??= 0
    if (d.simulated || tiltAge(d, summaryAge) <= 1000) {
      const { lean, roll, heading } = d.pose
      if ([lean, roll, heading].every(Number.isFinite)) attitude = { lean, roll, heading }
    }
    root.rotation.y = -attitude.heading * DEG
    const shift = d.simulated ? d.pose.shift : undefined
    pose(angles, attitude.lean, attitude.roll, shift?.left, shift?.forward)
    return unavailable
  }
  pose({})
  return { root, links, meshes, pose, look, feedback }
}
