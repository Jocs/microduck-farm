import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { LinkStats, selectedPath } from '../src/core/connection'
test('10 relay share counts measured duration only and bitrate uses the actual sample interval', () => {
  const stats = new LinkStats()
  assert.deepEqual(stats.sample(100, false, 123), { bitrate: 0, relayPercent: null })
  assert.deepEqual(stats.sample(1600, true, 150123), { bitrate: 800, relayPercent: 0 })
  assert.deepEqual(stats.sample(2100, true, 250123), { bitrate: 1600, relayPercent: 25 })
  stats.disconnect()
  assert.deepEqual(stats.sample(3300, true, 50), { bitrate: 0, relayPercent: 25 })
  assert.deepEqual(stats.sample(9900, true, 100050), { bitrate: 0, relayPercent: 25 })
  assert.deepEqual(stats.sample(10900, false, 0), { bitrate: 0, relayPercent: 50 })
})

test('control and video use their own selected ICE pairs, with a nominated fallback', () => {
  function stats(a: string, b: string, selected = true) {
    const pair = {
      id: 'pair',
      type: 'candidate-pair',
      state: 'succeeded',
      nominated: true,
      localCandidateId: 'local',
      remoteCandidateId: 'peer',
      currentRoundTripTime: 0.047,
    }
    const report = new Map<string, unknown>([
      ['local', { candidateType: a }],
      ['peer', { candidateType: b }],
      ['pair', pair],
    ])
    if (selected) {
      report.set('unused', { ...pair, id: 'unused', remoteCandidateId: 'other' })
      report.set('other', { candidateType: 'relay' })
      report.set('transport', { type: 'transport', selectedCandidatePairId: 'pair' })
    }
    return report as RTCStatsReport
  }
  assert.deepEqual(selectedPath(stats('srflx', 'host')), {
    route: 'Direct · ICE',
    relay: false,
    delay: 47,
  })
  assert.equal(selectedPath(stats('host', 'relay'))?.route, 'TURN relay')
  assert.equal(selectedPath(stats('relay', 'host', false))?.route, 'TURN relay')
  assert.equal(selectedPath(stats('host', 'host'))?.route, 'Direct · host pair')
  assert.equal(selectedPath(stats('host', '')), undefined)
})
