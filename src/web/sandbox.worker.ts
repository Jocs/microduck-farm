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
// A 500 ms kick has only three samples before contact at the idle rate.
// Sample foreground motion at the reference policy cadence. Inactive ducks
// still get a one-second update, independent of the foreground trajectory.
let listAt = 0
function tick() {
  const time = now()
  const all = time >= listAt
  if (all) listAt = time + 1000
  let delay = 50
  for (const { device } of units.values()) {
    const d = device.d
    if (all || d.id === selected || d.owner || d.choir || d.action) {
      device.tick(time)
      publish(device)
      if (d.id === selected && (d.action || d.soccer?.swing || d.vel.x || d.vel.y || d.vel.turn))
        delay = 20
    }
  }
  setTimeout(tick, delay)
}
tick()
