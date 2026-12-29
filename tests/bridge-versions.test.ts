import assert from 'node:assert/strict'
import { type TestContext, test } from 'node:test'
import { Device } from '../src/core/device'
import { canUpgradeForEnrollment, supportsSupplyDetails } from '../src/web/console/bridge-versions'
import { controlAccess } from '../src/web/console/MotionReadback'
import { Farm } from '../src/web/farm'
import { pathInfo } from '../src/web/transport'

// Only render decisions are exercised. No transports, native calls or control sessions.
function pairedMac(t: TestContext) {
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: {} } })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })
  const farm = new Farm(false, true)
  const profile = farm.activeProfile
  profile.link = 'bridge'
  profile.level = 'native'
  const duck = new Device(profile.id, profile.skin).d
  duck.simulated = false
  duck.pilot = {
    enrolled: true,
    paired: true,
    blocked: '',
    notice: '',
    pending: '',
    input: '',
    remainingMs: 0,
  }
  farm.ducks.set(profile.id, duck)
  const info = { ...pathInfo(), route: 'Authenticated LAN', onsiteMac: true }
  farm.routes.set(profile.id, info)
  return {
    duck,
    profile,
    info,
    access(bridge: string) {
      duck.bridge = bridge
      return controlAccess(farm)
    },
  }
}

test('offline, readback upgrade and LAN retry take priority over enrollment', (t) => {
  const { duck, info, access } = pairedMac(t)
  info.route = 'Relay'
  duck.online = false
  assert.match(access('0.1.0').reason, /Offline/)
  duck.online = true
  assert.equal(access('0.1.1').action, 'upgrade')
  assert.equal(access('0.4.5').action, 'connect')
  info.onsiteMac = false
  assert.equal(access('0.1.0').action, 'upgrade')
  assert.equal(access('0.1.1').action, '')
})

test('legacy upgrades distinguish missing enrollment from explicit non-enrollment', (t) => {
  const { duck, access } = pairedMac(t)
  assert.equal(access('0.2.0').action, 'upgradeDrive')
  assert.equal(access('0.2.1').action, 'upgradeDrive')
  assert.ok(duck.pilot)
  duck.pilot.enrolled = false
  assert.equal(access('0.2.0').action, 'enroll')
  assert.equal(access('0.2.1').action, 'enroll')
  delete duck.pilot
  assert.equal(access('0.2.0').action, '')
  assert.equal(access('0.2.1').action, 'upgrade')
})

test('only the earliest 0.3 releases offer an idle paired operator the upgrade prompt', (t) => {
  const { duck, profile, access } = pairedMac(t)
  profile.level = 'operator'
  assert.match(access('0.3.0').reason, /left kicks/)
  assert.match(access('0.3.1').reason, /voltage/)
  assert.equal(access('0.3.2').action, '')
  assert.equal(access('0.4.5').action, '')
  duck.owner = 'other'
  assert.equal(access('0.3.0').action, '')
  profile.level = 'native'
  assert.equal(access('0.4.5').action, '')
})

test('the current release supports supply details without being an upgrade source', (t) => {
  const { access } = pairedMac(t)
  for (const version of [
    '0.2.0',
    '0.2.1',
    '0.3.0',
    '0.3.1',
    '0.3.2',
    '0.4.0',
    '0.4.1',
    '0.4.2',
    '0.4.3',
    '0.4.4',
    '0.4.5',
  ]) {
    assert.equal(canUpgradeForEnrollment(version), true, version)
    assert.equal(supportsSupplyDetails(version), true, version)
    assert.equal(access(version).action, 'upgradeDrive', version)
  }
  assert.equal(canUpgradeForEnrollment('0.4.6'), false)
  assert.equal(supportsSupplyDetails('0.4.6'), true)
  assert.equal(access('0.4.6').action, '')
  for (const version of ['', '0.1.1', '0.3.3', '0.4.5-rc', '0.4.7']) {
    assert.equal(canUpgradeForEnrollment(version), false, version)
    assert.equal(supportsSupplyDetails(version), false, version)
  }
})
