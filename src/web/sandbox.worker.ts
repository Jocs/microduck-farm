import { Device } from '../core/device'
import type { Command, Profile, Role } from '../core/protocol'
const units = new Map<string, { device: Device; role: Role }>()
let selected = ''
const now = () => performance.timeOrigin + performance.now()
function publish(device: Device) {
  postMessage({ type: 'state', duck: device.d })
}
self.onmessage = (
  event: MessageEvent<{ op: string; profile: Profile; id: string; session: string; c: Command }>,
) => {
  const { op, profile, id, session, c } = event.data
  if (op === 'add') {
    const device = new Device(profile.id, profile.skin, now())
    const role = { session, manager: true, near: true, sandbox: true }
    units.set(profile.id, { device, role })
    publish(device)
  } else if (op === 'select') selected = id
  else if (op === 'remove') units.delete(id)
  else {
    const entry = units.get(id)
    if (!entry) return
    const { device, role } = entry
    const receipt = device.command(c, role, now())
    postMessage({ type: 'receipt', id, receipt })
    if (!['drive', 'pulse'].includes(c.op)) publish(device)
  }
}
let cycle = 0
setInterval(() => {
  cycle = (cycle + 1) % 20
  for (const { device } of units.values()) {
    const d = device.d
    if (cycle === 0 || d.id === selected || d.owner || d.choir || d.action) {
      device.tick(now())
      publish(device)
    }
  }
}, 50)
