import { goal } from './football'
import { obstacles, project } from './geometry'
import type { Duck, Point } from './protocol'

type Ctx = CanvasRenderingContext2D
/** Rasterize the same pinhole model in a browser or in the independent VP8 sender. */
export function drawFrame(c: Ctx, d: Duck, w: number, h: number) {
  const p = d.pose
  // A wider lens keeps the close-up at the striking foot in view.
  const fov = d.soccer ? 110 : undefined
  const point = (x: number, z: number, height = 0) => project(p, { x, z, h: height }, w, h, fov)
  const polygon = (pts: Point[], color: string, stroke = '', weight = 1) => {
    const projected = pts.map((o) => project(p, o, w, h, fov))
    if (projected.every((v) => v.depth < 0.1)) return
    c.beginPath()
    for (const [i, v] of projected.entries()) {
      if (i === 0) c.moveTo(v.x, v.y)
      else c.lineTo(v.x, v.y)
    }
    c.closePath()
    c.fillStyle = color
    c.fill()
    if (stroke) {
      c.lineWidth = weight
      c.strokeStyle = stroke
      c.stroke()
    }
  }
  const cube = (
    x: number,
    z: number,
    y: number,
    sx: number,
    sz: number,
    sy: number,
    colors: string[],
  ) => {
    const vs = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => ({ x: x + (a * sx) / 2, z: z + (b * sz) / 2, h: y }))
    const us = vs.map((v) => ({ ...v, h: y + sy }))
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      if ((vs[j].x - vs[i].x) * (p.z - vs[i].z) - (vs[j].z - vs[i].z) * (p.x - vs[i].x) >= 0) continue
      polygon([vs[i], vs[j], us[j], us[i]], colors[i % 2], 'rgba(9,10,16,.42)', w / 960)
    }
    polygon(us, colors[2], 'rgba(9,10,16,.4)', w / 920)
  }
  const horizon = point(
    p.x + Math.sin((p.heading * Math.PI) / 180) * 10000,
    p.z + Math.cos((p.heading * Math.PI) / 180) * 10000,
  ).y
  const falloff = c.createLinearGradient(0, 0, 0, h)
  falloff.addColorStop(0, '#161d30')
  falloff.addColorStop(0.49, '#795244')
  falloff.addColorStop(0.59, '#b57043')
  falloff.addColorStop(1, '#533021')
  c.fillStyle = falloff
  c.fillRect(0, 0, w, h)
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  const floor = c.createLinearGradient(0, 0, 0, h)
  floor.addColorStop(0, '#d59762')
  floor.addColorStop(1, '#7e4327')
  c.fillStyle = floor
  c.fillRect(0, horizon, w, h * 2)
  const strips = [
    ['#1a202b', '#30394a', '#414955'],
    ['#314754', '#223443', '#537483'],
    ['#aa4e25', '#79351e', '#ee9556'],
  ]
  for (let n = -5; n <= 5; n++) {
    const x = n * 2.85
    cube(x, 16.1, -0.35, 2.84, 0.59, 7.2, ['#795640', '#4d3a2e', '#a0785e'])
    for (let i = 0; i < 7; i++) {
      const q = point(x - 0.95, 15.77, i * 0.51 + 2)
      if (q.depth > 0.2) {
        c.fillStyle = '#382d2a'
        for (let j = 0; j < 6; j++)
          c.fillRect(q.x + j * 0.39 * q.scale, q.y, 0.063 * q.scale, 0.063 * q.scale)
      }
    }
    cube(x, 15.12, 0.03, 2.78, 1.14, 1.12, strips[(n + 6) % 3])
    cube(x, 14.55, 0.34, 1.12, 0.04, 0.31, ['#e1d9bf', '#eac98e', '#fff'])
    cube(x, 14.95, 1.22, 2.86, 1.32, 0.17, strips[0])
    cube(x, 14.26, 1.205, 2.83, 0.05, 0.08, ['#fff1b8', '#ffb752', '#fff'])
    for (let i = 0; i < 3; i++)
      cube(x + (i - 1) * 0.88, 15.12, 1.39, 0.83, 0.74, 1.61 - i * 0.36, strips[(n + i + 6) % 3])
  }
  for (const side of [-1, 1])
    for (let z = -4; z <= 15; z += 2.5) {
      if (Math.abs(z - p.z) < 0.8) continue
      cube(side * 8.75, z, -0.1, 1.85, 2.46, 1.7, strips[1])
      cube(side * 8.71, z, 1.6, 1.94, 2.46, 0.09, ['#ffbe56', '#ffe9ab', '#ffffff'])
      cube(side * 8.5, z, 1.75, 1.02, 1.62, 0.83, strips[2])
    }
  const quad = (x: number, z: number, width: number, depth: number, color: string) => {
    polygon(
      [
        { x, z, h: 0 },
        { x: x + width, z, h: 0 },
        { x: x + width, z: z + depth, h: 0 },
        { x, z: z + depth, h: 0 },
      ],
      color,
    )
  }
  quad(-6.88, -3.5, 13.76, 17.1, '#356a67')
  for (let x = -6; x <= 6; x++) quad(x, -3.5, 0.014, 17.09, '#75a497')
  for (let z = -3; z <= 13; z++) quad(-6.88, z, 13.76, 0.014, '#75a497')
  for (const side of [-1, 1]) {
    quad(side * 6.71, -3.38, 0.036, 16.84, '#ffdf8b')
    for (let z = -3; z < 14; z += 0.5) quad(side === 1 ? 6.43 : -6.71, z, 0.28, 0.046, '#ffdf8b')
  }
  for (const z of [1, 12.9]) {
    quad(-6.68, z, 13.39, 0.035, '#edcf84')
    for (let x = -6; x <= 6; x += 0.5) quad(x, z, 0.075, 0.145, '#f4df98')
  }
  function shadow(x: number, z: number, r: number) {
    const q = point(x, z)
    if (q.depth < 0.2) return
    c.save()
    c.translate(q.x, q.y)
    c.scale(q.scale * r, q.scale * r * 0.31)
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1.32)
    g.addColorStop(0, '#090d18aa')
    g.addColorStop(1, '#07102100')
    c.fillStyle = g
    c.fillRect(-1.35, -1.35, 2.7, 2.7)
    c.restore()
  }
  const net = d.soccer
  if (net) {
    quad(-6.9, -3.5, 13.8, 17.1, '#157768')
    for (let j = 0; j < 8; j++) quad(-6.89, j * 2 - 3.4, 13.78, 1, '#19856c')
    const white = '#fff8dd'
    for (const side of [-1, 1]) {
      quad(side * 5.7, -2, 0.06, 12, white)
      quad(side * 3.2, 7.3, 0.06, 2.7, white)
    }
    quad(-3.2, 7.3, 6.46, 0.06, white)
    quad(-5.7, goal.z, 11.46, 0.06, white)
    quad(-5.7, 1, 11.46, 0.06, white)
    const post = (
      x: number,
      z: number,
      h: number,
      u: number,
      v: number,
      y: number,
      weight: number,
      color: string,
    ) => {
      const a = point(x, z, h),
        b = point(u, v, y)
      if (a.depth < 0.1 || b.depth < 0.1) return
      c.beginPath()
      c.moveTo(a.x, a.y)
      c.lineTo(b.x, b.y)
      c.strokeStyle = color
      c.lineWidth = Math.max(0.5, (weight * (a.scale + b.scale)) / 2)
      c.stroke()
    }
    const { halfWidth: gw, z: gz, height: gh } = goal
    const netting = '#e8ffff85'
    const frame = ['#ffe473', '#fff', '#ffd852']
    for (let i = 0; i <= 16; i++) {
      const x = gw * (i / 8 - 1)
      post(x, gz + 0.93, 0, x, gz + 0.93, gh, 0.016, netting)
      post(x, gz + 0.93, gh, x, gz, gh, 0.013, netting)
    }
    for (let i = 0; i <= 9; i++) {
      const h = (i * gh) / 9
      post(-gw, gz + 0.93, h, gw, gz + 0.93, h, 0.016, netting)
      for (const side of [-gw, gw]) post(side, gz, h, side, gz + 0.93, h, 0.016, netting)
    }
    for (const side of [-gw, gw]) {
      cube(side, gz, 0, 0.105, 0.105, gh, frame)
      post(side, gz + 0.93, 0, side, gz + 0.93, gh, 0.054, white)
      post(side, gz, gh, side, gz + 0.93, gh, 0.054, white)
    }
    cube(0, gz, gh, gw * 2 + 0.12, 0.11, 0.115, frame)
  }
  const objects = [
    ...(net ? [] : obstacles).map((o, i) => ({ ...o, i })),
    { x: d.ball.x, z: d.ball.z, r: goal.radius, i: 3 },
  ]

  objects.sort((a, b) => point(b.x, b.z).depth - point(a.x, a.z).depth)
  for (const o of objects) {
    if (point(o.x, o.z).depth < 0.16) continue
    shadow(o.x, o.z, o.r * 1.45)
    if (o.i === 3) {
      const q = point(d.ball.x, d.ball.z, d.ball.h),
        r = q.scale * goal.radius
      c.save()
      c.translate(q.x, q.y)
      c.scale(r, r)
      const g = c.createRadialGradient(-0.35, -0.58, 0.028, -0.08, -0.1, 1.06)
      g.addColorStop(0, net ? '#ffffff' : '#edd4ff')
      g.addColorStop(0.24, net ? '#fffcea' : '#bb65ff')
      g.addColorStop(0.66, net ? '#e0e7f6' : '#7f1de9')
      g.addColorStop(1, net ? '#667799' : '#300c64')
      c.beginPath()
      c.arc(0, 0, 1, 0, Math.PI * 2)
      c.clip()
      c.fillStyle = g
      c.fill()
      if (net) {
        c.fillStyle = '#10152d'
        c.strokeStyle = '#182139'
        c.lineWidth = 0.047
        c.rotate(Math.hypot(d.ball.x - net.spot.x, d.ball.z - net.spot.z) / goal.radius)
        c.beginPath()
        for (let i = 0; i < 5; i++) {
          const a = i * Math.PI * 0.4
          c.lineTo(0.39 * Math.sin(a), -0.39 * Math.cos(a))
        }
        c.fill()
        for (let i = 0; i < 5; i++) {
          c.beginPath()
          c.moveTo(0, -0.36)
          c.lineTo(0, -0.79)
          c.stroke()
          c.beginPath()
          c.moveTo(0, -0.75)
          c.lineTo(-0.32, -0.89)
          c.lineTo(-0.3, -1.1)
          c.lineTo(0.3, -1.1)
          c.lineTo(0.32, -0.89)
          c.fill()
          c.rotate(Math.PI * 0.4)
        }
      } else {
        c.lineWidth = 0.044
        c.strokeStyle = '#f9ceffab'
        c.beginPath()
        c.ellipse(-0.24, -0.86, 1.2, 0.65, -0.39, 0, Math.PI * 2)
        c.stroke()
        c.beginPath()
        c.ellipse(0.91, 0.73, 1.32, 0.7, 0.15, 0, Math.PI * 2)
        c.stroke()
      }

      c.restore()
    } else {
      const y = o.r * 1.18
      cube(o.x, o.z, 0, o.r * 1.49, o.r * 1.49, y, strips[o.i % 2 ? 2 : 0])
      cube(o.x, o.z, y - 0.21, o.r * 1.52, o.r * 1.52, 0.11, ['#ffbc24', '#ce8414', '#ffd75b'])
      cube(o.x, o.z, y, o.r * 1.55, o.r * 1.55, 0.07, strips[1])
      const q = point(o.x, o.z - o.r * 0.76, y * 0.41)
      if (q.depth > 0 && p.z < o.z - o.r * 0.76) {
        c.fillStyle = '#f3e2ad'
        c.textAlign = 'center'
        c.font = 'bold ' + Math.min(200, 0.29 * q.scale) + 'px monospace'
        c.fillText('0' + (o.i + 1), q.x, q.y)
      }
    }
  }
  if (d.mode === 'Laser' && d.found) {
    const q = project(p, d.laser, w, h)
    if (q.depth > 0) {
      const r = 0.178 * q.scale,
        g = c.createRadialGradient(q.x, q.y, 0, q.x, q.y, r)
      g.addColorStop(0, '#ffffff')
      g.addColorStop(0.27, '#ff1919')
      g.addColorStop(1, '#ff171700')
      c.fillStyle = g
      c.fillRect(q.x - r, q.y - r, r * 2, r * 2)
    }
  }
  if (d.mode === 'Person' && d.found) {
    const t = d.person
    shadow(t.x, t.z, 0.7)
    const q = project(p, t, w, h)
    if (q.depth > 0) {
      c.save()
      c.translate(q.x, q.y)
      c.scale(q.scale, q.scale)
      c.lineCap = 'round'
      c.lineWidth = 0.21
      c.strokeStyle = '#161e32'
      for (const s of [-1, 1]) {
        c.beginPath()
        c.moveTo(0.17 * s, 0.91)
        c.lineTo(0.23 * s, 2.39)
        c.stroke()
        c.beginPath()
        c.moveTo(0.29 * s, 0.36)
        c.lineTo(0.58 * s, 1.12)
        c.stroke()
      }
      c.fillStyle = '#ffc443'
      c.fillRect(-0.36, 0.25, 0.72, 1.05)
      c.beginPath()
      c.arc(0, -0.04, 0.285, 0, Math.PI * 2)
      c.fillStyle = '#bd764e'
      c.fill()
      c.strokeStyle = '#39ffdc'
      c.lineWidth = 0.018
      c.setLineDash([0.09, 0.05])
      c.strokeRect(-0.79, -0.52, 1.58, 3.15)
      c.restore()
    }
  }
  c.restore()
  const vig = c.createRadialGradient(w / 2, h / 2, w * 0.17, w / 2, h / 2, w * 0.62)
  vig.addColorStop(0, 'rgba(4,12,22,0)')
  vig.addColorStop(1, 'rgba(3,7,12,.56)')
  c.fillStyle = vig
  c.fillRect(0, 0, w, h)
}
