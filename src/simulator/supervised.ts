import { createConnection, type Socket } from 'node:net'
import { once } from 'node:events'
import { Device } from '../core/device'
import type { Command, Role } from '../core/protocol'

/** This side channel is confined to host processes. It cannot be created,
 * renewed or configured by a page, a network message or a WebSocket client. */
export class SimulatedBridge extends Device {
  private monitor?: Socket
  private failed = false
  private active = false
  override tick(time: number) {
    const before = this.d.lastZero
    const driving =
      this.active && (!this.d.mode || this.d.paused) && Object.values(this.d.vel).some(Boolean)
    super.tick(time)
    // A process stall can queue fresh-looking datagrams behind an expired
    // velocity. Device.command ticks before checking the packet generation.
    // Drop the driver here so every queued packet belongs to the old lease.
    // An explicit neutral command still just releases the stick.
    if (driving && this.d.owner && this.d.lastZero > before) {
      this.stop('Input stream expired · take control again')
    }
  }
  async monitorAt(path: string) {
    const socket = createConnection(path)
    await once(socket, 'connect')
    this.monitor = socket
    // Keep the idle *process* link alive. A 'p' never renews a velocity
    // or autonomous lease. Those require accepted device commands below.
    const heartbeat = setInterval(() => socket.write('p'), 1000)
    heartbeat.unref()
    const lost = () => {
      clearInterval(heartbeat)
      if (this.failed) return
      this.failed = true
      this.stop('Independent monitor unavailable')
    }
    socket.on('error', lost)
    socket.on('close', lost)
  }
  override command(c: Command, role: Role, time = this.d.now) {
    if (this.failed)
      return {
        op: c.op,
        id: c.id,
        stage: 'rejected' as const,
        at: this.d.now,
        reason: 'Safety monitor unavailable',
      }
    const result = super.command(c, role, time)
    if (result.stage === 'executed' && this.monitor) {
      const d = this.d
      if (d.owner === role.session || d.choir) {
        const armed = d.mode || d.choir
        if (c.op === 'drive' && Object.values(d.vel).some(Boolean)) {
          this.monitor.write('v')
          this.active = true
        }
        if (armed && ['mode', 'join', 'pulse', 'follow'].includes(c.op)) {
          this.monitor.write('a')
          this.active = true
        }
        if (this.active && !armed && !Object.values(d.vel).some(Boolean)) {
          this.monitor.write('x')
          this.active = false
        }
      }
    }
    return result
  }
  override stop(note: string) {
    super.stop(note)
    if (this.monitor && !this.failed && this.active) this.monitor.write('x')
    this.active = false
  }
}
