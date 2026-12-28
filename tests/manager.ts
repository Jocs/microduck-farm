import { chromium, expect, type Page } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
const address = process.env.FARM_MANAGER ?? ''
const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
assert.match(address || '', /^http:\/\/127\.0\.0\.1:\d+\/$/)
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const report: { started: Date; ended?: Date; verified: string[]; browser: string; ok: boolean } = {
  started: new Date(),
  verified: [],
  browser: '',
  ok: false,
}
const browser = await chromium.launch({ executablePath: chromium.executablePath() })
try {
  report.browser = browser.version()
  const manager = await browser.newPage(),
    controller = await browser.newPage({ locale: 'en-US' })
  const errors = []
  for (const page of [manager, controller]) {
    page.setDefaultTimeout(20000)
    page.on('pageerror', (e) => errors.push(e.name))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.type())
    })
  }
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
  const click = (page: Page, name: string) => button(page, name).click()
  const refresh = async () => manager.getByRole('link', { name: 'Refresh' }).click()
  const record = (v: string) => report.verified.push(v)
  const denied = await fetch(address, {
    method: 'POST',
    body: 'op=issue',
    headers: { 'content-type': 'application/x-www-form-urlencoded', Origin: 'https://untrusted.invalid' },
  })
  assert.equal(denied.status, 403)
  record('local origin check')
  await manager.goto(address)
  await click(manager, 'Generate code')
  const value = await manager.locator('output').innerText()
  assert.ok(/^\d{8}$/.test(value))
  await controller.goto(origin + '/app/add?simulator=1')
  await controller.getByRole('textbox', { name: 'Pairing code' }).fill(value)
  await click(controller, 'Check invitation')
  await click(controller, 'Request access')
  await controller.getByText(/Waiting for approval/).waitFor()
  await refresh()
  await click(manager, 'Approve')
  record('single-device approval')
  await controller
    .locator('.health-head')
    .getByText(/Simulated telemetry/)
    .waitFor({ timeout: 35000 })
  await controller.getByRole('tab', { name: 'Control' }).click()
  await click(controller, 'Open camera')
  await controller.waitForFunction(
    () => (document.querySelector('video')?.currentTime ?? 0) > 0.5,
    null,
    {
      timeout: 35000,
    },
  )
  record('decoded WebRTC video after idle')
  await click(controller, 'Take control')
  await controller.getByRole('checkbox').check()
  await click(controller, 'Confirm control')
  await button(controller, 'Release').waitFor()
  await controller.locator('.screens').focus()
  await controller.keyboard.down('w')
  await controller.waitForTimeout(500)
  await controller.keyboard.up('w')
  await click(controller, 'Stop')
  await expect(controller.locator('.receipt')).toContainText('Stopped', { timeout: 5000 })
  record('driver, keyboard, explicit stop receipt')
  await refresh()
  await click(manager, 'Revoke')
  await controller.getByText(/authorization ended/).waitFor()
  await controller.locator('.empty-farm').waitFor()
  record('manager revoke and controller cleanup')
  assert.equal(errors.length, 0, 'Unexpected script or console errors')
  report.ok = true
} finally {
  await browser.close()
  report.ended = new Date()
  writeFileSync('docs/evidence/manager.json', JSON.stringify(report, null, 2))
}
