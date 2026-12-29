import type { Duck, Failure, Pad } from './protocol'

// Shared by the simulator and its console. Hardware control is authorized separately.
export const limits = { manual: 215, session: 845, video: 500, stale: 1000, grace: 20 }
export const padSteps: Pad[] = [
  'None',
  'Slow flash',
  'Fast flash',
  'Found',
  'Bluetooth',
  'HID',
  'Ready',
  'Saved',
]

const external = new Set<Failure>([
  'GameSir',
  'Original console',
  'AI control',
  'Maintenance',
  'Unknown owner',
])
const disruptive = new Set<Failure>([
  ...external,
  'Low voltage',
  'High temperature',
  'Fall',
  'Lifted',
  'Network loss',
  'Bridge crash',
  'Motion offline',
  'Joint offline',
  'Stale telemetry',
  'Frozen video',
  'Camera busy',
])
const choirFaults = new Set<Failure>([
  'Missing audio',
  'BLE unavailable',
  'Audio busy',
  'Incompatible version',
])

export function externalOwner(fault: Duck['fault']) {
  return fault && external.has(fault) ? fault : ''
}

export function interruptsActivity(d: Duck, fault: Failure) {
  return (
    disruptive.has(fault) ||
    (d.mode === 'Explore' && fault === 'Missing ToF') ||
    (!!d.choir && choirFaults.has(fault))
  )
}

export function blocker(d: Duck) {
  if (!d.online) return 'Duck offline'
  if (d.external) return d.external + ' has control'
  if (d.fault && disruptive.has(d.fault)) return d.fault
  if (!d.service) return 'Motion service unavailable'
  if (!d.calibrated || !d.model) return 'Check calibration and model'
  if (!d.imu || d.fall || d.lifted) return 'Check balance and IMU'
  if (d.joints.some((j) => j.actual === null)) return 'Missing joint feedback'
  if (d.now - d.sampled > limits.stale) return 'Stale telemetry'
  if (d.choir) return 'Leave the chorus first'
  return ''
}

export function setupBlock(d: Duck, op: 'relax' | 'prepare' | 'join') {
  const reason = blocker(d)
  if (reason) return reason
  const busy = d.mode || d.owner || d.action
  // Releasing torque on an idle duck doesn't depend on audio or BLE.
  if (op === 'relax' && !busy) return ''
  if (d.fault && choirFaults.has(d.fault)) return d.fault
  if (busy) return 'Stop driving first'
  if (op === 'join' && !d.prepared) return 'Prepare first'
  return ''
}

export function choirBlock(d: Duck, preparing = false) {
  return setupBlock(d, preparing ? 'prepare' : 'join')
}
