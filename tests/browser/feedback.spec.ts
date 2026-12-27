import { expect, test } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Duck } from '../../src/core/protocol'

// Render an isolated, read-only LAN fixture. The status summary arrives less
// often than the separate joint/IMU samples, as on a V377 Bridge.
test('native console keeps guide links external and follows measured angles', async ({ page }) => {
  const id = 'b'.repeat(32)
  const duck: Duck = {
    ...new Device(id, 'pip', 1).d,
    simulated: false,
    ready: false,
    phase: 'control',
    bridge: '0.3.0',
    firmware: 'control.141',
    app: '1.0.377',
    camera: 'off',
    feedback: true,
    cpuTemp: 54,
    hottest: 38,
    volts: 7.8,
    hz: 50,
    reportedJoints: 15,
    tof: [],
    logs: [],
    motionReport: {
      homed: true,
      policyEnabled: false,
      controlled: false,
      gamepad: false,
      input: 'drive',
      active: 'none',
      sourceAgeMs: 25,
    },
  }
  await page.addInitScript((d) => {
    localStorage.setItem(
      'farm.devices.1',
      JSON.stringify({
        current: d.id,
        profiles: [{ id: d.id, name: 'Pip', skin: 'pip', lastSeen: 1, level: 'native', link: 'bridge' }],
      }),
    )
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args: { section?: string }) => {
          const data = document.documentElement.dataset
          if (cmd === 'open_docs') {
            data.guide = 'docs' + args.section
            return
          }
          if (cmd === 'local_open') return { available: true, session: 'fixture', onsiteMac: true }
          if (cmd !== 'local_status') {
            if (cmd === 'local_intent' || cmd === 'local_authorize') data.intent = 'unexpected'
            throw Error('No other operations in fixture')
          }
          const delayed = data.delayed === 'yes'
          const oldSummary = data.oldSummary === 'yes'
          const now = Math.floor(performance.now()) + 2000 - (delayed ? 700 : 0)
          const yaw = Number(data.yaw ?? 17)
          const missing = data.missing === 'yes'
          return {
            type: 'state',
            duck: {
              ...d,
              now,
              sampled: now - (oldSummary ? 1300 : delayed ? 40 : 370),
              tiltAt: now - (delayed ? 450 : 26),
              tof: oldSummary ? [543] : [],
              pose: { ...d.pose, yaw, pitch: 0, lean: 0, roll: -4 },
              joints: d.joints.map((j) => ({
                ...j,
                at: now - (data.stale === 'yes' ? 1300 : delayed ? 450 : 13),
                temp: j.id === 31 ? 38 : 33,
                volt: j.id === 31 ? 7.7 : 7.8,
                actual: j.id === 32 ? (missing ? null : -yaw) : j.actual,
                target: j.id === 32 ? -20 : j.target,
                rpm: 0,
                torque: true,
              })),
            },
          }
        },
      },
    })
  }, duck)
  await page.goto('/app?route=%2Fdocs')
  const guide = page.getByRole('link', { name: 'Docs', exact: true })
  await expect(guide).toHaveAttribute('href', 'https://microduckfarm.dev/docs')
  await guide.click()
  await expect(page.locator('html')).toHaveAttribute('data-guide', 'docs')
  await page.getByRole('button', { name: 'App settings', exact: true }).click()
  await page.getByRole('link', { name: /Controls and safety/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-guide', 'docscontrols')
  await page.keyboard.press('Escape')
  const numbers = page.locator('.summary .numbers')
  await expect(numbers).toContainText('ZERO temp54 °C')
  await expect(numbers).toContainText('Peak servo temp38 °C')
  await expect(numbers).toContainText('Servo bus voltage7.8 V')
  await expect(numbers).toContainText('Control loop50 Hz')
  await expect(numbers).toContainText('Joint feedback15/15')
  await expect(page.locator('.readings').filter({ hasText: 'ToF' })).toContainText(
    'Optional · unavailable',
  )
  await expect(page.locator('.joints tbody tr')).toHaveCount(15)
  const yaw = page.locator('.joints tr').filter({ hasText: '32 Head yaw' })
  await expect(yaw.locator('td').nth(1)).toHaveText('-17.0°')
  await expect(yaw.locator('td').nth(3)).toHaveText('3.0°')
  await expect(page.locator('.readings').filter({ hasText: 'Pitch / roll' })).toContainText('0.0° / 4.0°')
  const readings = page.locator('.readout-grid')
  await expect(readings).toContainText('Head IMUReady')
  await page.evaluate(() => {
    document.documentElement.dataset.oldSummary = 'yes'
  })
  await expect(readings).toContainText('Head IMUUnknown')
  await expect(readings).toContainText('Motion serviceUnknown')
  await expect(readings).toContainText('PolicyUnknown')
  await expect(readings).not.toContainText('543 mm')
  await expect(numbers).toContainText('ZERO temp—')
  await expect(numbers).toContainText('Joint feedback15/15')
  await expect(yaw.locator('td').nth(1)).toHaveText('-17.0°')
  await expect(yaw).not.toContainText('Stale')
  await expect(page.locator('.joint-pose .pose .stale')).toHaveCount(0)
  await page.evaluate(() => {
    delete document.documentElement.dataset.oldSummary
  })
  await expect(readings).toContainText('Head IMUReady')
  await page.getByRole('tab', { name: 'Control', exact: true }).click()
  const canvas = page.locator('.primary-monitor .pose canvas')
  await expect(page.locator('.primary-monitor .pose')).toHaveAttribute('data-renderer', 'ready')
  await expect(canvas).toHaveAccessibleName(/yaw 17 degrees/)
  // Check the rendered head, excluding labels, numeric readouts and tools.
  const box = await canvas.boundingBox()
  if (!box) throw new Error('No 3D viewport')
  const head = () =>
    page.screenshot({
      clip: {
        x: box.x + box.width * 0.29,
        y: box.y + box.height * 0.11,
        width: box.width * 0.42,
        height: box.height * 0.37,
      },
    })
  const initial = await head()
  await page.evaluate(() => {
    document.documentElement.dataset.yaw = '-38'
  })
  await expect(canvas).toHaveAccessibleName(/yaw -38 degrees/)
  await expect.poll(async () => (await head()).equals(initial)).toBe(false)
  // A late delivery can leave a fresh summary but stale IMU and joints.
  await page.evaluate(() => {
    document.documentElement.dataset.delayed = 'yes'
  })
  await expect(numbers).toContainText('Joint feedback0/15')
  await expect(canvas).toHaveAccessibleName('Reference pose · no live feedback')
  await expect(page.locator('.primary-monitor .pose .stale')).toHaveText('Pose frozen')
  await page.evaluate(() => {
    delete document.documentElement.dataset.delayed
  })
  await expect(canvas).toHaveAccessibleName(/yaw -38 degrees/)
  await page.evaluate(() => {
    document.documentElement.dataset.missing = 'yes'
  })
  await expect(canvas).toHaveAccessibleName('3D joint feedback')
  await expect(numbers).toContainText('Joint feedback14/15')
  await page.evaluate(() => {
    document.documentElement.dataset.stale = 'yes'
  })
  await expect(page.locator('.primary-monitor .pose .stale')).toHaveText('Pose frozen')
  await expect(numbers).toContainText('Joint feedback0/15')
  await page.evaluate(() => {
    delete document.documentElement.dataset.stale
  })
  await expect(numbers).toContainText('Joint feedback14/15')
  await page.getByRole('tab', { name: 'Health', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Only issues' }).check()
  await expect(page.locator('.joints tbody tr')).toHaveCount(1)
  await expect(yaw).toContainText('No feedback')
  await expect(yaw.locator('td').nth(1)).toHaveText('—')
  await expect(page.locator('html')).not.toHaveAttribute('data-intent', 'unexpected')
})
