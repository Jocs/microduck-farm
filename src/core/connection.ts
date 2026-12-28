// Each peer negotiates its own path. Never infer a route from available
// candidates or from another connection's selected pair.
export function selectedPath(report: RTCStatsReport) {
  let selected: string | undefined
  let fallback: string | undefined
  report.forEach((r) => {
    if (r.type === 'transport' && r.selectedCandidatePairId) selected = r.selectedCandidatePairId
    if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) fallback = r.id
  })
  const pair = report.get(selected || fallback || '')
  const local = report.get(pair?.localCandidateId)?.candidateType
  const remote = report.get(pair?.remoteCandidateId)?.candidateType
  const relay = local === 'relay' || remote === 'relay'
  if (!pair || (!relay && (!local || !remote))) return undefined
  const route = relay
    ? 'TURN relay'
    : local === 'host' && remote === 'host'
      ? 'Direct · host pair'
      : 'Direct · ICE'
  const delay = pair.currentRoundTripTime == null ? null : Math.round(pair.currentRoundTripTime * 1000)
  return { route, relay, delay }
}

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
