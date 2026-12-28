import {
  test,
  expect,
  buttons,
  click,
  close,
  dialog,
  read,
  shot,
  zero,
  tab,
  take,
  fault,
  recover,
  chorus,
  visibleTarget,
  select,
} from './helpers'
import type { Page } from '@playwright/test'
import { failures } from '../../src/core/protocol'
import { checkScore, observeScore } from './sound'
import { readFileSync } from 'node:fs'

async function drive(page: Page) {
  await page.locator('.screens').focus()
  await page.keyboard.down('w')
  await expect.poll(async () => (await read(page)).vel.y).toBeGreaterThan(0)
}
test.beforeEach(async ({ page }) => {
  await page.goto('/app/demo')
  await expect(buttons(page, 'Take control')).toBeEnabled()
})
test('04 / 06 camera release, orbit and zoom, left and right kicks, chirp, sit, HOME, hold and torque', async ({
  page,
}, info) => {
  await click(page, 'Close video')
  await expect(buttons(page, 'Open camera')).toBeVisible()
  await click(page, 'Open camera')
  await click(page, 'Swap')
  const pose = page.locator('.primary-monitor .pose')
  await expect(pose).toHaveAttribute('data-renderer', 'ready', { timeout: 17500 })
  const canvas = pose.locator('canvas')
  const before = await canvas.screenshot()
  const b = await canvas.boundingBox()
  if (!b) throw Error('Missing preview')
  await page.mouse.move(b.x + b.width * 0.36, b.y + b.height * 0.4)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.6, { steps: 10 })
  await page.mouse.up()
  await click(pose, 'Zoom in')
  await page.waitForTimeout(280)
  expect((await canvas.screenshot()).equals(before)).toBe(false)
  await shot(page, info, 'orbit')
  await click(pose, 'Zoom out')
  await click(pose, 'Reset 3D view')
  await click(page, 'Full view')
  await expect(page.locator('.cockpit')).toHaveClass(/expanded/)
  await page.keyboard.press('Escape')
  await expect(page.locator('.cockpit')).not.toHaveClass(/expanded/)
  await click(page, 'Swap')
  // A real device can take longer than the lease to open. Observe when it
  // opens without stalling the browser or changing any heartbeat deadlines.
  const audio = await page.evaluateHandle(() => {
    const owners: boolean[] = []
    const Context = window.AudioContext
    window.AudioContext = class extends Context {
      constructor(options?: AudioContextOptions) {
        super(options)
        owners.push(window.observed.pip.owned)
      }
    }
    return owners
  })
  await observeScore(page)
  await take(page)
  const lease = (await read(page)).gen
  expect(await page.evaluate(() => window.scoreVoices.length)).toBe(0)
  const actions = page.locator('.action-buttons')
  for (const act of ['Kick left', 'Kick right', 'Chirp', 'Nod', 'Sit', 'Stand', 'HOME']) {
    const other = buttons(actions, act === 'Sit' ? 'Chirp' : 'Sit')
    await expect(other).toBeEnabled()
    // Chirp lasts 510 ms. Capture the telemetry at the actual button transition,
    // even if the test runner only regains control after the action has finished.
    const during = await other.evaluateHandle((button) => {
      const sample = { action: '', disabled: false }
      const observer = new MutationObserver(() => {
        sample.action = window.observed.pip.action
        sample.disabled = button.matches(':disabled')
        observer.disconnect()
      })
      observer.observe(button, { attributes: true, attributeFilter: ['disabled'] })
      return sample
    })
    await click(actions, act)
    await expect(page.locator('.receipt')).toContainText(act + ' complete')
    expect(await during.jsonValue()).toEqual({ action: act, disabled: true })
    await during.dispose()
    await expect.poll(async () => (await read(page)).action).toBe('')
    const { owned, gen, pose } = await read(page)
    expect({ owned, gen }, act + ' should retain control').toEqual({ owned: true, gen: lease })
    await expect(other, act + ' complete').toBeEnabled()
    if (act === 'Chirp') {
      expect(await audio.jsonValue()).toEqual([false])
      expect(await page.evaluate(() => window.scoreVoices.length)).toBeGreaterThan(0)
      await audio.dispose()
    }
    if (act === 'Sit' || act === 'Stand') {
      expect(pose.shift?.up).toBeCloseTo(act === 'Sit' ? -0.54 : 0, 2)
      expect(pose.shift?.forward).toBeCloseTo(act === 'Sit' ? -0.625 : 0, 2)
      expect(pose.z).toBe(0)
    }
  }
  await click(page.locator('.action-buttons'), 'Enable walking')
  await expect.poll(async () => (await read(page)).walk).toBe(true)
  await click(page, 'Hold stance')
  await expect.poll(async () => (await read(page)).walk).toBe(false)
  await click(page, 'Stop')
  await zero(page)
  expect((await read(page)).torque).toBe(true)
  await click(page, 'Torque off')
  await expect(buttons(page, 'Confirm torque off')).toBeDisabled()
  await dialog(page).getByRole('checkbox').check()
  await click(page, 'Confirm torque off')
  await expect.poll(async () => (await read(page)).torque).toBe(false)
  await take(page)
  await click(page, 'Return HOME')
  await expect(page.locator('.receipt')).toContainText('HOME complete')
  expect((await read(page)).torque).toBe(true)
  await click(page, 'Stop')
  await zero(page)
})
test('04 / 11 keyboard focus, pointer cancellation, switching, background, loss and recovery', async ({
  page,
}, info) => {
  await take(page)
  await drive(page)
  await page.keyboard.down('Alt')
  await page.keyboard.up('w')
  await page.keyboard.up('Alt')
  await expect.poll(async () => (await read(page)).vel.y).toBe(0)
  await drive(page)
  await buttons(page, 'Swap').focus()
  await expect.poll(async () => (await read(page)).vel.y).toBe(0)
  await page.keyboard.up('w')
  await page.keyboard.press('w')
  expect((await read(page)).vel.y).toBe(0)
  const stick = page.locator('[data-stick=move]')
  await stick.evaluate((el) =>
    el.addEventListener(
      'pointerdown',
      (e) => el.setAttribute('data-last-id', String((e as PointerEvent).pointerId)),
      { once: true },
    ),
  )
  const pos = await stick.boundingBox()
  if (!pos) throw Error('Missing left stick')
  await page.mouse.move(pos.x + pos.width / 2, pos.y + pos.height * 0.19)
  await page.mouse.down()
  await expect.poll(async () => (await read(page)).vel.y).toBeGreaterThan(0)
  await stick.dispatchEvent('pointercancel', {
    pointerId: Number(await stick.getAttribute('data-last-id')),
    pointerType: 'touch',
    bubbles: true,
  })
  await expect.poll(async () => (await read(page)).vel.y).toBe(0)
  await page.mouse.up()
  await drive(page)
  await select(page, 'echo')
  await expect(page.locator('.desktop-identity strong')).toHaveText('Echo')
  await page.keyboard.up('w')
  await zero(page)
  await zero(page, 'echo')
  await select(page, 'pip')
  await take(page)
  await drive(page)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.keyboard.up('w')
  await zero(page)
  await take(page)
  await drive(page)
  await page.context().setOffline(true)
  await zero(page)
  await page.context().setOffline(false)
  await page.keyboard.up('w')
  await zero(page)
  await take(page)
  await fault(page, 'Frozen video')
  await zero(page)
  await expect(page.locator('.camera .stale')).toContainText('Frozen video')
  await shot(page, info, 'frozen')
  await recover(page)
  await take(page)
  await fault(page, 'Bridge crash')
  await zero(page)
  await expect(page.locator('.banner.error')).toContainText('Stop unconfirmed')
  await shot(page, info, 'crash')
  await recover(page)
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await zero(page)
  await tab(page, 'Logs')
  await expect(page.locator('.log-box')).toContainText('Bridge crash')
})
test('06 health, missing joint and ToF, scoped logs, pause, search and redacted file', async ({
  page,
}, info) => {
  await tab(page, 'Health')
  await expect(page.getByRole('heading', { name: '15 joint signals' })).toBeVisible()
  await expect(page.locator('.joints tbody tr')).toHaveCount(15)
  for (const name of ['30 Neck pitch', '31 Head pitch', '32 Head yaw', '33 Head roll', '34 Bill']) {
    const button = buttons(page.locator('.joints'), name)
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.joint-pose > span')).toContainText(name.replace(' ', ' · '))
  }
  await expect(page.locator('.joint-pose > span')).toContainText('Fixed in 3D')
  await click(page.locator('.joints'), '34 Bill')
  await page.getByText('Only issues').click()
  await expect(page.locator('.joints tbody tr')).toHaveCount(0)
  await tab(page, 'Control')
  await fault(page, 'Joint offline')
  await tab(page, 'Health')
  await page.getByText('Only issues').click()
  await expect(page.locator('.joints tbody')).toContainText('No feedback')
  await recover(page)
  await tab(page, 'Control')
  await fault(page, 'Missing ToF')
  await tab(page, 'Health')
  await expect(page.locator('.readout-grid')).toContainText(
    /not reported|Unavailable|Missing|Not installed/i,
  )
  await recover(page)
  await tab(page, 'Logs')
  await click(page, 'Pause')
  await expect(page.getByText(/events · newest first/)).toContainText('paused')
  await page.getByRole('searchbox').fill('Joint offline')
  await expect(page.locator('.log-line').first()).toContainText('Joint offline')
  await page.getByLabel('Log level').selectOption('warning')
  await expect(page.locator('.log-line').first()).toContainText('warning')
  await page.getByLabel('Event source').selectOption('network')
  await expect(page.getByText('No matching events.')).toBeVisible()
  await page.getByLabel('Event source').selectOption('bridge')
  await click(page, 'Resume')
  await shot(page, info, 'logs')
  await click(page, 'Export diagnostics')
  const report = await dialog(page).locator('pre').innerText()
  expect(report).not.toMatch(/https?:|(?:[0-9]{1,3}\.){3}[0-9]+|[a-f0-9]{32,}/i)
  const data = JSON.parse(report)
  expect(data.joints).toHaveLength(15)
  expect(data.source).toBe('simulator')
  await shot(page, info, 'report')
  const downloaded = page.waitForEvent('download', { timeout: 12000 })
  await click(dialog(page), 'Save JSON')
  const file = await downloaded
  const path = await file.path()
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(data)
  await close(page)
  await select(page, 'echo')
  await tab(page, 'Logs')
  await expect(page.locator('.log-box')).not.toContainText('Joint offline')
})
test('07 controller from slow flash to HID, virtual input, reconnect, repair and forget', async ({
  page,
}, info) => {
  await click(page, 'Gamepad')
  const d = dialog(page)
  await expect(buttons(d, 'Confirm torque off')).toBeDisabled()
  await d.getByRole('checkbox').check()
  await click(d, 'Confirm torque off')
  await click(d, 'Pair new gamepad')
  await expect(d.locator('.lamp')).toHaveClass(/slow/)
  await click(d, 'Confirm fast flash')
  await expect(d.locator('.lamp')).toHaveClass(/fast/)
  await click(d, 'Scan on ZERO')
  await d.getByRole('combobox').selectOption('2')
  for (const op of ['Connect selected', 'Check physical HID', 'Verify virtual input']) await click(d, op)
  await expect(d).toContainText('Solid yellow')
  await expect(d).toContainText('4B:9A')
  await shot(page, info, 'pad')
  await click(d, 'Disconnect gamepad')
  await click(d, 'Reconnect')
  await click(d, 'Disconnect gamepad')
  await close(page)
  await fault(page, 'HID failure')
  await click(page, 'Gamepad')
  await d.getByRole('checkbox').check()
  await click(d, 'Check physical HID')
  await expect(d.locator('.receipt')).toContainText('No physical HID')
  await click(d, 'Repair HID')
  await click(d, 'Check physical HID')
  await close(page)
  await fault(page, 'Virtual input failure')
  await click(page, 'Gamepad')
  await d.getByRole('checkbox').check()
  await click(d, 'Verify virtual input')
  await expect(d.locator('.receipt')).toContainText('Virtual Xbox input missing')
  await click(d, 'Repair virtual input')
  await click(d, 'Check physical HID')
  await click(d, 'Verify virtual input')
  await click(d, 'Disconnect gamepad')
  await d.getByRole('button', { name: /Forget …/ }).click()
  await click(d, 'Confirm forget')
  await expect.poll(async () => (await read(page)).pad).toBe('None')
  await close(page)
  await zero(page)
})
test('08 exploration manual override, laser motion, person consent, tracking loss and explicit exit', async ({
  page,
}, info) => {
  await take(page)
  for (const name of ['Explore', 'Laser', 'Person']) {
    if (name !== 'Explore') {
      await click(page, 'Stop')
      await zero(page)
      await page.reload()
      await take(page)
    }
    await click(page, 'Activities')
    await dialog(page).getByText(name, { exact: true }).click()
    await dialog(page).getByRole('checkbox').check()
    await click(page, 'Start ' + name)
    await expect.poll(async () => (await read(page)).mode).toBe(name)
    if (name === 'Explore') {
      await expect.poll(async () => (await read(page)).vel.y).toBeGreaterThan(0)
      await drive(page)
      await expect.poll(async () => (await read(page)).paused).toBe(true)
      await page.keyboard.up('w')
      await click(page, 'Resume')
      await expect.poll(async () => (await read(page)).paused).toBe(false)
      await expect(page.locator('.playing')).toContainText('Turning at obstacle', { timeout: 14500 })
    } else {
      const map = page.locator('.floor-map')
      await map.scrollIntoViewIfNeeded()
      const r = await map.boundingBox()
      if (!r) throw Error('tracking surface missing')
      await page.mouse.move(r.x + r.width * 0.45, r.y + r.height * 0.25)
      await page.mouse.down()
      await page.mouse.move(r.x + r.width * 0.62, r.y + r.height * 0.21, { steps: 6 })
      await page.mouse.up()
      await shot(page, info, name.toLowerCase())
      if (name === 'Person') {
        await expect(page.locator('.playing')).toContainText('Head only')
        expect((await read(page)).vel.y).toBe(0)
        await click(page, 'Follow on foot')
        await click(page, 'Confirm following')
        await expect.poll(async () => (await read(page)).follow).toBe(true)
      }
      await expect.poll(async () => (await read(page)).vel.y, { timeout: 6000 }).toBeGreaterThan(0)
      const { pose: p } = await read(page)
      await page.mouse.click(
        r.x + (r.width * (p.x + 6.5)) / 13,
        r.y + (r.height * (13.5 - p.z - 1.4)) / 17,
      )
      await expect(page.locator('.playing')).toContainText('In range · holding')
      expect((await read(page)).vel.y).toBe(0)
      await page.mouse.click(r.x + r.width * 0.62, r.y + r.height * 0.21)
      await expect.poll(async () => (await read(page)).vel.y).toBeGreaterThan(0)
      await click(page, 'Lose target')
      await expect.poll(async () => (await read(page)).found).toBe(false)
      await expect.poll(async () => (await read(page)).vel.y).toBe(0)
      expect((await read(page)).follow).toBe(false)
      await click(page, 'Restore target')
      await expect.poll(async () => (await read(page)).found).toBe(true)
    }
    await click(page, 'End activity')
    await expect.poll(async () => (await read(page)).mode).toEqual('')
  }
  await click(page, 'Stop')
  await zero(page)
})
test('09 synchronized parts, audio consent, mute, one leaves, waiting, stop all, missing library and trio', async ({
  page,
}) => {
  await observeScore(page)
  await chorus(page, false)
  expect((await read(page)).part).toBe(1)
  expect((await read(page, 'echo')).part).toBe(2)
  await checkScore(page)
  const original = page.viewportSize()
  await page.setViewportSize({ width: 568, height: 320 })
  const panel = dialog(page)
  await panel.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await visibleTarget(buttons(panel, 'Stop all'))
  await panel.evaluate((el) => {
    el.scrollTop = 0
  })
  await visibleTarget(buttons(panel, 'Stop all'))
  if (original) await page.setViewportSize(original)
  await buttons(dialog(page), 'Leave chorus').nth(1).click()
  await expect(dialog(page)).toContainText('Waiting for partner')
  await zero(page, 'echo')
  await buttons(dialog(page), 'Stop all').focus()
  await page.keyboard.press('Enter')
  await zero(page)
  await expect(dialog(page).getByText('All participating ducks stopped.')).toBeFocused()
  await expect(buttons(panel, 'Start chorus')).toBeDisabled()
  await expect(panel.getByRole('checkbox').first()).not.toBeChecked()
  // Ending an in-panel drag on the backdrop is not a dismissal.
  await panel.getByRole('heading', { name: 'Chorus' }).hover()
  await page.mouse.down()
  await page.mouse.move(3, 3, { steps: 4 })
  await page.mouse.up()
  await expect(panel).toBeVisible()
  await page.mouse.click(3, 3)
  await expect(panel).toHaveCount(0)
  await fault(page, 'Missing audio')
  await click(page, 'Chorus')
  await expect(dialog(page).locator('.member').first()).toContainText('Missing audio')
  const unavailable = panel.getByRole('checkbox', { name: /Pip/ })
  await expect(unavailable).toBeDisabled()
  await expect(unavailable).not.toBeChecked()
  await expect(panel).toContainText('Choose at least two compatible ducks nearby.')
  await expect(buttons(dialog(page), 'Start chorus')).toBeDisabled()
  await close(page)
  await recover(page)
  await select(page, 'dot')
  await click(page, 'Bring online')
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await click(page, 'Chorus')
  await panel.getByRole('checkbox').first().check()
  await panel.getByRole('checkbox', { name: /Dot/ }).check()
  await click(panel, 'Torque off Dot')
  await click(panel, 'Prepare Dot')
  await click(panel, 'Start chorus')
  await expect(panel.getByText(/^Singing/)).toHaveCount(3)
  expect((await read(page, 'dot')).part).toBe(3)
  await page.setViewportSize({ width: 844, height: 390 })
  await visibleTarget(buttons(panel, 'Stop all'))
  const exits = buttons(panel, 'Leave chorus')
  await expect(exits).toHaveCount(3)
  for (const exit of await exits.all()) await visibleTarget(exit)
  await exits.nth(1).click()
  await zero(page, 'echo')
  await expect(panel.getByText(/^Singing/)).toHaveCount(2)
  await click(panel, 'Stop all')
  for (const duck of ['pip', 'echo', 'dot']) await zero(page, duck)
  await expect(buttons(panel, 'Start chorus')).toBeDisabled()
  if (original) await page.setViewportSize(original)
  await page.evaluate(() => {
    AudioContext.prototype.resume = () =>
      Promise.reject(new DOMException('Playback blocked', 'NotAllowedError'))
  })
  await click(panel, 'Enable sound')
  await expect(panel).toContainText('Audio unavailable')
  await expect(buttons(panel, 'Enable sound')).toHaveAttribute('aria-pressed', 'false')
})
test('11 simulator lab fault matrix, recovery, restart', async ({ page }) => {
  test.setTimeout(150000)
  for (const f of failures) {
    await fault(page, f)
    expect((await read(page)).fault).toBe(f)
    await recover(page)
    await expect.poll(async () => (await read(page)).fault).toBe('')
  }
  const gen = (await read(page)).gen
  await click(page, 'Simulator lab')
  await click(page, 'Restart Bridge')
  await expect.poll(async () => (await read(page)).gen).toBeGreaterThan(gen)
  await zero(page)
})
