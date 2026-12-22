import { SimulatedBridge } from '../src/simulator/supervised'
import { command, modes, type Operation, type Args } from '../src/core/protocol'
import { strict as assert } from 'node:assert'
import { setTimeout as sleep } from 'node:timers/promises'

const mode = modes.find((name) => name === process.argv[2])
const sim = new SimulatedBridge('local-driver', 'pip', performance.now())
const session = 'local-test'
let seq = 0
await sim.monitorAt(process.argv[3])
function intent(op: Operation, args: Args = {}) {
  const now = performance.now()
  const c = command(sim.d, session, ++seq, op, args, now)
  const ack = sim.command(c, { session, near: true, sandbox: true, manager: true }, now)
  assert.equal(ack.stage, 'executed', ack.reason)
}
intent('claim', { confirm: true })
if (mode) intent('mode', { value: mode, confirm: true })
else intent('drive', { y: 1 })
if (mode === 'Laser' || mode === 'Person' || mode === 'Football') {
  const start = performance.now()
  while (performance.now() - start < 1480) {
    intent('pulse')
    await sleep(80)
  }
  if (mode === 'Person') intent('follow', { enable: true, confirm: true })
}
intent('pulse')
sim.tick(performance.now())
assert.ok(sim.d.vel.y > 0)
process.send?.({ armed: true, mode: sim.d.mode, speed: sim.d.vel.y })
// A dead client never renews the lease. Leave the Bridge running until
// a separate process has observed the watchdog request, or SIGKILL arrives.
const gen = sim.d.gen
let checked = false
setInterval(() => {
  const now = performance.now()
  sim.tick(now)
  if (checked || sim.d.owner) return
  checked = true
  const late = { ...command(sim.d, session, ++seq, 'drive', { y: 1 }, now), gen }
  const refused = sim.command(late, { session, near: true, sandbox: true, manager: true }, now)
  process.send?.({
    stopped: !sim.d.mode && !sim.d.owner && Object.values(sim.d.vel).every((v) => v === 0),
    revoked: sim.d.gen > gen,
    rejectedLateInput: refused.stage === 'rejected' && refused.reason === 'Old control generation',
  })
}, 20)
