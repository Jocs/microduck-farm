/** Local diagnostics. No ICE addresses, raw candidate IDs or credentials leave the peer. */
export class LinkStats {
  private prev?: { at: number; relayed: boolean; bytes: number }
  private online = 0
  private relayed = 0

  disconnect() {
    this.prev = undefined
  }

  sample(at: number, relayed: boolean, bytes: number) {
    let bitrate = 0
    if (this.prev) {
      const dt = at - this.prev.at
      // Ignore sleep/background gaps and resets of the receiver byte counter.
      if (dt > 0 && dt < 3500) {
        this.online += dt
        if (this.prev.relayed) this.relayed += dt
        bitrate = Math.round((Math.max(0, bytes - this.prev.bytes) * 8) / dt)
      }
    }
    this.prev = { at, relayed, bytes }
    return { bitrate, relayPercent: this.online ? Math.round((100 * this.relayed) / this.online) : null }
  }
}
