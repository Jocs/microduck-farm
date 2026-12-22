import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { DeviceClock } from '../src/core/clock'

test('11 delayed batches and reconnects cannot hide stale telemetry or roll command time back', () => {
  const a = new DeviceClock()
  const b = new DeviceClock()
  assert.equal(a.age(0, 1), Infinity)
  a.observe({ boot: 7, now: 625 }, 100)
  a.observe({ boot: 7, now: 775 }, 245)
  assert.equal(a.age(775, 255), 10)
  const before = a.now(1399)
  // A delayed batch arrives together, the newest device sample is still >1s old.
  for (const now of [825, 875, 900]) a.observe({ boot: 7, now }, 1400)
  assert.equal(a.now(1400), before + 1)
  assert.equal(a.age(900, 1400), 1030)
  b.observe({ boot: 7, now: 123 }, 1400)
  assert.equal(b.now(1410), 133)
  assert.equal(a.now(1410), 1940)
  a.observe({ boot: 8, now: 10 }, 1410)
  assert.equal(a.age(10, 1411), 1)
  assert.equal(a.now(1411), 11)
})
import {
  fixtureFrameAge,
  frameAge,
  hasLiveFrame,
  stampMarker,
  stampMod,
  stampWidth,
} from '../src/core/frame-age'

test('11 a decoded frame that is old, unreadable, missing or from the future never permits driving', () => {
  const capture = stampMod - 21
  const bits = capture | (stampMarker << 24)
  const row = new Uint8ClampedArray(stampWidth * 4)
  for (let i = 0; i < 32; i++) row[(i * 8 + 4) * 4] = bits & (1 << i) ? 236 : 8
  assert.equal(fixtureFrameAge(row, stampMod + 19), 40)
  assert.equal(fixtureFrameAge(row, stampMod + 780), 801)
  assert.equal(hasLiveFrame(100, 599.99), true)
  assert.equal(hasLiveFrame(100, 600), false)
  for (const at of [0, NaN, Infinity, 601]) assert.equal(frameAge(at, 600), Infinity)
  row[(31 * 8 + 4) * 4] = 0
  assert.equal(fixtureFrameAge(row), Infinity)
  row[(31 * 8 + 4) * 4] = 119
  assert.equal(fixtureFrameAge(row), Infinity)
})
