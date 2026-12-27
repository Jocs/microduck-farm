import type { Duck, Joint } from './protocol'

// Age is measured from the status summary. robotd can have a *newer* sample
// in the same packet. Keep the two timestamps separate, including in transit.
export function sampleAge(d: Duck, at: number | null | undefined, age = d.now - d.sampled) {
  if (!d.online || at == null || !Number.isFinite(at) || at > d.now) return Infinity
  return Math.max(0, age + d.sampled - at)
}

export function measured(d: Duck, j: Joint, age?: number) {
  return Number.isFinite(j.actual) && sampleAge(d, j.at, age) <= 1000
}

export function tiltAge(d: Duck, age?: number) {
  return sampleAge(d, d.simulated && d.imu ? d.sampled : d.tiltAt, age)
}
