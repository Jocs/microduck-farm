import { clamp, homeDegrees, type Duck, type Point, type VectorState } from './protocol'
export const DEG = Math.PI / 180
// Standing reference, in decimetres. The sensor is 64 mm ahead of the yaw axis.
export const cameraHeight = 2.45
export const horizFov = 76
export const obstacles = [
  { x: -2.42, z: 6.24, r: 0.87 },
  { x: 5.76, z: 6.8, r: 0.86 },
  { x: 0.7, z: 11, r: 1.1 },
]
/** Right-handed camera with local X to the right. World Z increases towards the back of the bench. */
export function eye(p: VectorState) {
  const a = p.heading * DEG,
    b = (p.heading + p.yaw) * DEG
  const forward = 0.089 + (p.shift?.forward ?? 0)
  const left = p.shift?.left ?? 0
  return {
    x: p.x + forward * Math.sin(a) - left * Math.cos(a) + 0.64 * Math.sin(b),
    z: p.z + forward * Math.cos(a) + left * Math.sin(a) + 0.64 * Math.cos(b),
    h: cameraHeight + (p.shift?.up ?? 0),
  }
}
// The yaw bearing rides on the pitch linkage. Resolve the desired sight line in the
// torso frame before splitting pitch between the two oppositely wound servos.
export function lookJoints(yaw: number, pitch: number, lean = 0, roll = 0) {
  const [y, p, l, r] = [yaw, pitch, lean, roll].map((n) => n * DEG)
  const x = -Math.sin(y) * Math.cos(p)
  const up = Math.sin(p) * Math.cos(l) + Math.cos(y) * Math.cos(p) * Math.sin(l)
  const forward = Math.cos(y) * Math.cos(p) * Math.cos(l) - Math.sin(p) * Math.sin(l)
  const left = x * Math.cos(r) - up * Math.sin(r)
  const tilt = Math.atan2(up * Math.cos(r) + x * Math.sin(r), forward) / DEG
  // For deep downward looks, move the neck forward to clear the chest.
  // This sharing of the two hinges is a simulator pose, not a hardware stop.
  const nod = Math.min(44, homeDegrees[31] - tilt * 0.69)
  return {
    30: tilt + nod,
    31: nod,
    32: Math.asin(clamp(left)) / DEG,
  }
}

export function lookDirection(tilt: number, pan: number, lean: number, roll: number) {
  const [t, y, l, r] = [tilt, pan, lean, roll].map((n) => n * DEG)
  const left = Math.sin(y) * Math.cos(r) + Math.sin(t) * Math.cos(y) * Math.sin(r)
  const up = Math.sin(t) * Math.cos(y) * Math.cos(r) - Math.sin(y) * Math.sin(r)
  const forward = Math.cos(t) * Math.cos(y)
  return {
    yaw: Math.atan2(-left, forward * Math.cos(l) + up * Math.sin(l)) / DEG,
    pitch: Math.asin(clamp(up * Math.cos(l) - forward * Math.sin(l))) / DEG,
  }
}
export function angle(n: number) {
  return ((n + 540) % 360) - 180
}
export function angles(p: VectorState, pt: Point) {
  const e = eye(p),
    dx = pt.x - e.x,
    dz = pt.z - e.z
  return {
    yaw: angle(Math.atan2(dx, dz) / DEG - p.heading),
    pitch: Math.atan2(pt.h - e.h, Math.hypot(dx, dz)) / DEG,
    range: Math.hypot(dx, dz),
  }
}
export function project(p: VectorState, pt: Point, w: number, h: number, fov = horizFov) {
  const e = eye(p),
    dx = pt.x - e.x,
    dz = pt.z - e.z,
    dy = pt.h - e.h
  const y = (p.heading + p.yaw) * DEG,
    t = p.pitch * DEG,
    r = p.roll * DEG
  const u = dx * Math.cos(y) - dz * Math.sin(y),
    f = dx * Math.sin(y) + dz * Math.cos(y)
  const v = dy * Math.cos(t) - f * Math.sin(t),
    depth = f * Math.cos(t) + dy * Math.sin(t)
  const fpx = w / (2 * Math.tan((fov * DEG) / 2)),
    scale = fpx / Math.max(0.001, depth)
  return {
    x: w / 2 + scale * (u * Math.cos(r) + v * Math.sin(r)),
    y: h / 2 - scale * (v * Math.cos(r) - u * Math.sin(r)),
    scale,
    depth,
  }
}
export function onTarget(d: Duck) {
  const pos = project(d.pose, d.ball, 960, 540)
  return pos.depth > 0 && Math.hypot(pos.x - 480, pos.y - 270) < Math.max(16, pos.scale * 0.29)
}
export function rangeGrid(p: VectorState) {
  return Array.from({ length: 16 }, (_, i) => {
    const a = (p.heading + p.yaw + ((i % 4) - 1.5) * 12) * DEG,
      vx = Math.sin(a),
      vz = Math.cos(a)
    let dist = Math.min(
      (vx > 0 ? 7 - p.x : -7 - p.x) / (vx || 1e-5),
      (vz > 0 ? 14 - p.z : -4 - p.z) / (vz || 1e-5),
    )
    for (const o of obstacles) {
      const dx = o.x - p.x,
        dz = o.z - p.z,
        k = dx * vx + dz * vz,
        b = o.r * o.r - (dx * dx + dz * dz - k * k)
      if (b > 0 && k > 0) dist = Math.min(dist, k - Math.sqrt(b))
    }
    return Math.round(clamp(dist * 100 + Math.floor(i / 4) * 5, 25, 4000))
  })
}
