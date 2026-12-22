/**
 * Estimate a device's time from that device's own samples. A packet delayed
 * by a network stall can only lower the measured offset. Never let it make
 * telemetry look new or re-date a command, even on a reconnect. A new boot
 * has an independent clock. The device still enforces its own deadlines.
 */
export class DeviceClock {
  private boot?: number
  private offset = -Infinity

  observe(sample: { boot: number; now: number }, received = performance.now()) {
    if (this.boot !== sample.boot) {
      this.boot = sample.boot
      this.offset = -Infinity
    }
    this.offset = Math.max(this.offset, sample.now - received)
  }

  now(local = performance.now()) {
    return local + this.offset
  }

  age(sampled: number, local = performance.now()) {
    return this.boot === undefined ? Infinity : Math.max(0, this.now(local) - sampled)
  }
}
