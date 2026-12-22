import { clamp, type Duck, type Point, type VectorState } from './protocol'
export const DEG = Math.PI / 180
export const cameraHeight = 2.19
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
  return {
    x: p.x + 0.23 * Math.sin(a) + 0.53 * Math.sin(b),
    z: p.z + 0.23 * Math.cos(a) + 0.53 * Math.cos(b),
    h: cameraHeight,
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
