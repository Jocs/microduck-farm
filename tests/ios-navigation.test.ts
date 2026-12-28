import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { completesSwipe, IOSNavigation } from '../src/web/console/ios/navigation'
import { Farm } from '../src/web/farm'

test('iOS drawer accepts a deliberate pull or flick but ignores taps and short drags', () => {
  assert.equal(completesSwipe(0, 320, 0), false)
  assert.equal(completesSwipe(24, 320, 9), false)
  assert.equal(completesSwipe(62, 320, 410), false)
  assert.equal(completesSwipe(62, 320, 80), true)
  assert.equal(completesSwipe(112, 320, 800), true)
  assert.equal(completesSwipe(112, 348, 800), false)
})

test('iOS scroll offsets and filters are per duck, tab and farm and are discarded on removal', () => {
  const navigation = new IOSNavigation()
  const logs = navigation.page(false, 'a', 'Logs')
  logs.scroll = 200
  logs.filters = { query: 'volts', level: 'info', source: 'bridge' }
  assert.deepEqual(navigation.page(false, 'b', 'Logs'), { scroll: 0 })
  assert.deepEqual(navigation.page(false, 'a', 'Health'), { scroll: 0 })
  assert.deepEqual(navigation.page(true, 'a', 'Logs'), { scroll: 0 })
  navigation.retain(true, [])
  navigation.retain(false, [{ id: 'a' }])
  assert.equal(navigation.page(false, 'a', 'Logs'), logs)
  navigation.retain(false, [])
  assert.deepEqual(navigation.page(false, 'a', 'Logs'), { scroll: 0 })
})

test('switching ducks cannot resurrect a revoked target or replace a newer selection', async () => {
  for (const revoke of [true, false]) {
    const farm = new Farm(true, true)
    const [source, target, other] = farm.profiles
    const switching = farm.select(target.id)
    if (revoke) farm.profiles = [source, other]
    else farm.current = other.id
    await switching
    assert.equal(farm.current, revoke ? source.id : other.id)
    assert.ok(farm.selected)
  }
})
