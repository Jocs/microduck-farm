import { angle, angles, DEG } from './geometry'
import { kickMs, kickContactMs } from './motion'
import { clamp, zero, type Duck, type Point } from './protocol'

// The demo switches to a clear miniature pitch, with dimensions in decimetres.
// Goal posts lie on the same world plane used by the camera and the pitch map.
export const goal = { z: 10, halfWidth: 1.94, height: 1.97, radius: 0.38 }
const shotRange = 1.24
const lateral = 0.268
export type Football = {
  step: 'scan' | 'approach' | 'align' | 'swing' | 'flight' | 'goal' | 'miss'
  elapsed: number
  foot: 'left' | 'right'
  round: number
  goals: number
  spot: Point
  velocity: Point
  swing: number
}

export function kickOff(d: Duck, x = 1.48, z = 4.75) {
  const spot = { x: clamp(x, -3.1, 3.1), z: clamp(z, 3.6, 6.3), h: goal.radius }
  d.soccer = {
    step: 'scan',
    elapsed: 0,
    round: (d.soccer?.round ?? 0) + 1,
    goals: d.soccer?.goals ?? 0,
    foot: spot.x < 0 ? 'left' : 'right',
    spot,
    velocity: { x: 0, z: 0, h: 0 },
    swing: 0,
  }
  d.ball = { ...spot }
  d.vel = zero()
  d.pose = { x: 0, z: 0, heading: 0, yaw: 0, pitch: 0, roll: 0, lean: 0 }
  d.phase = 'Finding the ball'
}

function enter(s: Football, step: Football['step']) {
  s.step = step
  s.elapsed = 0
}

// Only a ball fully over the line and inside the posts and bar counts.
// Interpolate the crossing within a physics step, including on slow frames.
export function crossesGoal(a: Point, b: Point) {
  const line = goal.z + goal.radius
  if (a.z >= line || b.z < line) return false
  const t = (line - a.z) / (b.z - a.z)
  const x = a.x + (b.x - a.x) * t
  const height = a.h + (b.h - a.h) * t
  return (
    Math.abs(x) + goal.radius <= goal.halfWidth &&
    height + goal.radius <= goal.height &&
    height >= goal.radius
  )
}
function fly(ball: Point, s: Football, dt: number) {
  // Small fixed substeps avoid tunnelling through the floor on a late tick.
  const speed = s.velocity
  while (dt > 0) {
    const t = Math.min(dt, 1 / 120)
    dt -= t
    const prev = { ...ball }
    ball.x += speed.x * t
    ball.z += speed.z * t
    ball.h += speed.h * t - 49.05 * t * t
    speed.h -= 98.1 * t
    if (ball.h <= goal.radius) {
      ball.h = goal.radius
      speed.h = Math.abs(speed.h) < 2 ? 0 : Math.abs(speed.h) * 0.45
      const friction = Math.exp(-1.6 * t)
      speed.x *= friction
      speed.z *= friction
    }
    if (ball.z >= goal.z + goal.radius || s.elapsed > 2.8) {
      const scored = crossesGoal(prev, ball)
      if (scored) s.goals++
      enter(s, scored ? 'goal' : 'miss')
      s.velocity = { x: 0, z: 0, h: 0 }
      return
    }
  }
}

export function playFootball(d: Duck, s: Football, dt: number) {
  const { pose: p, ball } = d
  s.elapsed += dt
  const v = zero()
  d.vel = v
  const look = angles(p, ball)
  const aim = {
    yaw: clamp(look.yaw, -70, 70),
    pitch: clamp(look.pitch, -44, 30),
  }
  const footX = (s.foot === 'right' ? 1 : -1) * lateral
  const heading = Math.atan2(-ball.x, goal.z - ball.z)
  const facing = p.heading * DEG
  const forward = Math.sin(heading),
    depth = Math.cos(heading)
  if (s.step === 'scan') {
    d.phase = 'Finding the ball'
    if (s.elapsed < 0.23) aim.yaw = 0
    if (s.elapsed > 0.48 && Math.abs(angle(aim.yaw - p.yaw)) < 3) enter(s, 'approach')
  } else if (s.step === 'approach') {
    d.phase = 'Approaching the ball'
    // Stop behind the ball, offset by the distance from the middle to the selected foot.
    const dx = ball.x - forward * shotRange - depth * footX - p.x
    const dz = ball.z - depth * shotRange + forward * footX - p.z
    const range = Math.hypot(dx, dz)
    if (range < 0.036) {
      enter(s, 'align')
    } else {
      const error = angle(Math.atan2(dx, dz) / DEG - p.heading)
      v.turn = clamp(error * 4, -68, 68)
      v.y = Math.abs(error) > 32 ? 0 : Math.min(1.12, range * 3.8)
    }
  } else if (s.step === 'align') {
    d.phase = 'Lining up · ' + s.foot + ' foot'
    const error = angle(heading / DEG - p.heading)
    if (Math.abs(error) > 1) v.turn = clamp(error * 5, -74, 74)
    else if (s.elapsed > 0.6) enter(s, 'swing')
  } else if (s.step === 'swing') {
    d.phase = 'Kicking · ' + s.foot + ' foot'
    // Sample the contact pose even when a late tick crosses it.
    s.swing = Math.min(1, (s.elapsed * 1000) / kickContactMs)
    if (s.swing === 1) {
      const dx = ball.x - p.x,
        dz = ball.z - p.z
      const offAxis = dx * Math.cos(facing) - dz * Math.sin(facing) - footX
      const reach = dx * Math.sin(facing) + dz * Math.cos(facing)
      if (Math.abs(offAxis) > 0.18 || Math.abs(reach - shotRange) > 0.16) {
        enter(s, 'miss')
      } else {
        s.velocity = { x: Math.sin(facing) * 9.6, z: Math.cos(facing) * 9.6, h: 9.3 }
        enter(s, 'flight')
      }
    }
  } else if (s.step === 'flight') {
    d.phase = 'Shot on goal'
    s.swing = Math.max(0, 1 - (s.elapsed * 1000) / (kickMs - kickContactMs))
    fly(ball, s, dt)
    const follow = angles(p, ball)
    aim.pitch = clamp(follow.pitch, -44, 30)
    aim.yaw = clamp(follow.yaw, -70, 70)
  }
  if (s.step === 'goal' || s.step === 'miss') {
    s.swing = 0
    d.phase = s.step === 'goal' ? 'Goal!' : 'Missed the goal'
  }
  return aim
}
