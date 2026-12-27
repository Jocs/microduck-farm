import { DEG } from './geometry'
import { clamp, homeDegrees, type Action, type Duck } from './protocol'

// Display trajectories for the simulator only. Times are on the device clock.
// The settle windows include time at rest, not a constant-speed joint sweep.
export const kickMs = 500
export const actionMs: Record<Action, number> = {
  Sit: 2000,
  Stand: 1000,
  HOME: 930,
  'Kick left': kickMs,
  'Kick right': kickMs,
  Nod: 800,
  Chirp: 510,
  'Ground pick': 2800,
  'Play dead': 5200,
  'Forward roll': 1000,
}

// Shape-preserving cubic interpolation. Adjacent segments share a velocity,
// with zero velocity at a reversal or a hold (no overshoot at a joint limit).
function slope(a: number[], b: number[], c: number[], i: number) {
  if (a === b || b === c) return 0
  const u = (b[i] - a[i]) / (b[0] - a[0])
  const v = (c[i] - b[i]) / (c[0] - b[0])
  return u * v <= 0 ? 0 : (2 * u * v) / (u + v)
}
function sample(keys: number[][], ms: number) {
  const k = keys.findIndex((key) => key[0] > ms)
  if (k < 1) return keys[k === 0 ? 0 : keys.length - 1]
  const a = keys[k - 2] ?? keys[k - 1],
    b = keys[k - 1],
    c = keys[k],
    d = keys[k + 1] ?? c
  const dt = c[0] - b[0]
  const t = (ms - b[0]) / dt
  const ease = t * t * (3 - 2 * t)
  return b.map(
    (v, i) =>
      v + (c[i] - v) * ease + dt * t * (1 - t) * ((1 - t) * slope(a, b, c, i) - t * slope(b, c, d, i)),
  )
}

// Right-leg convention in degrees. Mirror the complete chain for the left.
// V377 robotd SEAT_POSITION / official sitstand SITTING_TARGET_OVERRIDES.
const home = [homeDegrees[11], homeDegrees[12], homeDegrees[13], homeDegrees[14]]
const seat = [0, 0.4079 / DEG, -1.35 / DEG, 0]
// ms, forward and vertical displacement (mm), trunk pitch, hip roll, hip
// pitch, knee, ankle, neck and head pitch offsets. The glTF supplies final
// ground contact. The vertical track locates the simulator's camera.
const upright = [0, 0, 0, ...home, 0, 0]
const seated = [-62.5, -54, 3.2, ...seat, 0, 0]
const sit = [
  [0, ...upright],
  [220, -1.5, -1, -2, 5.4, 23, -3, -28, 1, -5],
  [390, -8, -2, -3.5, 5.5, 20, -10, -25, 1, -10],
  [570, -28.5, -10, -1, 5, 20.5, -32, -19, -3, -7],
  [700, -45, -23, 1, 3.5, 22, -51, -14, -8, -3],
  [840, -57, -42, 2.6, 1, 24, -68, -8, -12, 2],
  [960, -60, -52, 4.5, -0.6, 25, -76, -5, -10, 4],
  [1140, -61, -52, 3, 0, 24, -76, -3, -3, 1],
  [1420, ...seated],
]
// Rising has its own weight transfer. Reach forward with the neck while
// still seated, roll over the heels, extend the knees, then lift the head.
const stand = [
  [0, ...seated],
  [110, -63, -52, 4, 0, 29, -76, -9, -7, 3],
  [225, -64, -50, 5, 0, 35, -72, -16, -24, 6],
  [300, -62, -42, 5, 1.6, 39, -65, -24, -33, 5],
  [400, -39, -16, 2, 2.6, 34, -38, -39, -16, 3],
  [510, -6.5, -3, 1, 4, 25, -11, -30, 1, -2],
  [630, 2, 0, 0.6, 5, 25.5, 0, -25, 3, -1],
  [860, ...upright],
]

// Swing and support legs have different timing. The strike is early in the
// 500 ms policy window. Leave the last part for landing and recentering.
export const kickContactMs = 150
// ms, yaw/roll/pitch/knee/ankle of the striking leg, then the supporting leg.
const legs = [
  [0, 0, ...home, 0, ...home],
  [70, -16, 0, 29, -13, -36, -5, 4, 30, 12, -14],
  [125, -26, -15, 54, -35, -40, -2, 1, 21, 17, -4],
  [165, -20, -18, 61, -26, -38, -3, -5, 17, 13, -9],
  [210, -7, -18, 43, -10, -34, -5, -14, 15, 2, -18],
  [270, -3, -15, 26, 1, -27, -5, -14, 19, -5, -26],
  [355, -1, -4, 24, 1, -24, 0, -4, 26, 4, -21],
  [kickMs, 0, ...home, 0, ...home],
]
// ms, forward/right/up (mm), pitch, roll, neck, nod, pan, head roll.
const balance = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [75, 5, 1, 3, 2, 0, -4, -2, -14, 3],
  [145, 13, 10, 0, -4, 2, -6, 8, -30, 6],
  [220, 12, 26, -5, 1, 4, -3, 5, -10, 4],
  [290, 5, 25, -7, 2, 0, -4, 3, 2, 1],
  [370, 2, 11, -3, -1, -1, -5, 1, 1, 1],
  [kickMs, 0, 0, 0, 0, 0, 0, 0, 0, 0],
]

function leg(targets: Record<number, number>, side: number, angles: number[]) {
  const id = side === 1 ? 10 : 20
  for (let i = 0; i < 5; i++) targets[id + i] = side * angles[i]
}

export function bodyMotion(d: Duck, phase: number, stride: number) {
  const ms = d.now - d.actionAt
  const joints: Record<number, number> = {}
  const body = { joints, forward: 0, left: 0, up: 0, lean: 0, roll: 0, neck: 0, nod: 0, pan: 0, tilt: 0 }
  if (d.action === 'Sit' || d.sitting) {
    const rise = d.action === 'Stand' || d.action === 'HOME'
    const at = d.action === 'Sit' || rise ? ms : actionMs.Sit
    const [, forward, up, lean, roll, hip, knee, ankle, neck, nod] = sample(rise ? stand : sit, at)
    const angles = [0, roll, hip, knee, ankle]
    leg(joints, 1, angles)
    leg(joints, -1, angles)
    return { ...body, forward, up, lean, neck, nod }
  }
  // Simulator-only gestures, never sent to a servo. Tuck both legs before
  // rotating the body. Lead the return to standing with the neck.
  if (d.action === 'Ground pick' || d.action === 'Play dead' || d.action === 'Forward roll') {
    const t = clamp(ms / actionMs[d.action], 0, 1)
    const ease = (x: number) => (1 - Math.cos(Math.PI * clamp(x, 0, 1))) / 2
    const rolling = d.action === 'Forward roll'
    const crouch = rolling ? ease(t * 4) * ease((1 - t) * 4) : ease(t * 3) * ease((1 - t) * 3)
    const pick = d.action === 'Ground pick'
    const legs = [
      0,
      home[0] * (1 - crouch),
      home[1] + (pick ? 8 : 19) * crouch,
      home[2] - (pick ? 62 : 84) * crouch,
      home[3] + (pick ? 12 : 38) * crouch,
    ]
    leg(joints, 1, legs)
    leg(joints, -1, legs)
    return {
      ...body,
      up: -49 * crouch,
      forward: (pick ? 28 : 0) * crouch,
      lean: rolling ? 360 * ease((t - 0.1) / 0.8) : pick ? 44 * crouch : 0,
      roll: !pick && !rolling ? 86 * ease(t * 5) * ease((1 - t) * 5) : 0,
      neck: (rolling ? -58 : pick ? -40 : -16) * crouch,
      nod: (rolling ? 42 : pick ? 14 : -20) * crouch,
    }
  }
  if (d.action === 'Kick left' || d.action === 'Kick right' || d.soccer?.swing) {
    const side = d.action === 'Kick left' || d.soccer?.foot === 'left' ? -1 : 1
    // The match resets its phase clock at ball contact. Keep following the
    // same trajectory while the ball is already in flight.
    const at = d.soccer ? d.soccer.elapsed * 1000 + (d.soccer.step === 'flight' ? kickContactMs : 0) : ms
    const angles = sample(legs, at)
    leg(joints, side, angles.slice(1, 6))
    leg(joints, -side, angles.slice(6))
    const [, forward, right, up, lean, roll, neck, nod, pan, tilt] = sample(balance, at)
    return {
      joints,
      forward,
      left: -side * right,
      up,
      lean,
      roll: side * roll,
      neck,
      nod,
      pan: side * pan,
      tilt: side * tilt,
    }
  }
  const t = (d.now - d.boot) / 1000
  // One foot pushes while the other knee folds. Reverse the reach, but
  // keep the lift on the same phase, when the operator walks backwards.
  const swing = Math.sin(phase) * stride
  body.lean = 0.9 * stride + Math.sin(t * 1.9) * 0.45
  body.roll = -swing * 3.5 + Math.sin(t * 1.33) * 0.24
  body.left = -6 * swing
  body.up = 6 * Math.abs(swing)
  const v = d.vel
  for (const side of [1, -1]) {
    const lift = Math.max(0, -side * swing)
    const push = Math.max(0, side * swing)
    const reach = side * Math.cos(phase) * (v.y * 12 + side * v.turn * 0.1)
    const hip = reach - lift * 11 + body.lean
    leg(joints, side, [
      side * v.turn * 0.092,
      home[0] + side * (body.roll * 0.8 - v.x * 7) + stride * 3,
      home[1] + hip,
      home[2] - lift * 22 + push * 8,
      home[3] - hip - lift * 19 + push * 7,
    ])
  }
  return body
}

// The official "yes" gesture pitches the head down by 0.7 radians, holds
// briefly and releases more slowly. Leave the neck and legs independent.
const nod = [
  [50, 0],
  [300, 0.7],
  [400, 0.7],
  [750, 0],
]
export function gesture(action: Duck['action'], ms: number) {
  if (action === 'Nod') return sample(nod, ms)[1] / DEG
  if (action === 'Chirp') return -8 * Math.sin(Math.PI * clamp(ms / actionMs.Chirp, 0, 1)) ** 2
  return 0
}
