import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { LinkStats } from '../src/core/connection'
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
