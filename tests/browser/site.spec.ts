import {
  test,
  expect,
  buttons,
  click,
  close,
  dialog,
  read,
  shot,
  pageSize,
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
const sizes = [
  [390, 844],
  [844, 390],
  [768, 1024],
  [1440, 900],
  [1920, 1080],
]
async function aim(page: Page) {
  const el = page.locator('.camera')
  const box = await el.boundingBox()
  if (!box) throw Error('camera missing')
  const target = { x: box.width * 0.764, y: box.height * 0.834 }
  await el.click({ position: target })
  await expect(page.locator('.target-hit')).toBeVisible()
  await expect.poll(async () => Math.abs((await read(page)).angle || 0)).toBeGreaterThan(10)
  await expect(page.locator('.game-tools')).toContainText('Nice aim')
}
test('poster to Pip, geometry target, center, retry, Echo, Dot, full console and isolated empty list', async ({
  page,
}, info) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(page.locator('.tagline')).toHaveText('Raise your ducks. Share the fun.')
  await expect(page.locator('.lead')).toHaveText(
    'Bring your MicroDucks to the farm, play from anywhere, and pass the controls to a friend.',
  )
  await expect(page.getByRole('heading', { name: 'MicroDuck Farm', level: 1 })).toBeVisible()
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://microduckfarm.dev/')
  await expect(page.getByText('Simulated preview · No robot required', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Try the demo', exact: true }).click()
  await expect(page).toHaveURL(/#demo$/)
  await page.locator('.skin-pip').click()
  await click(page, 'Take control')
  await expect(page.locator('.game-caption')).toContainText('You have control')
  await aim(page)
  await shot(page, info, 'target')
  await click(page, 'Center head')
  await expect.poll(async () => Math.abs((await read(page)).pose.yaw)).toBeLessThan(0.7)
  await click(page, 'Retry')
  await expect(page.locator('.game-tools')).not.toContainText('Nice aim')
  await page.locator('.game-views').focus()
  await page.keyboard.down('ArrowRight')
  await expect.poll(async () => (await read(page)).vel.yaw).toBeGreaterThan(0)
  await page.keyboard.up('ArrowRight')
  await expect.poll(async () => (await read(page)).vel.yaw).toEqual(0)
  await page.locator('.skin-echo').click()
  await zero(page)
  await expect(page.locator('.game-caption')).toContainText('Echo / View only')
  expect((await read(page, 'echo')).pose.x).not.toEqual((await read(page)).pose.x)
  await page.locator('.skin-dot').click()
  await expect(buttons(page, 'Take control')).toBeDisabled()
  await page.getByRole('link', { name: 'Full demo console' }).click()
  await expect(page.locator('.detail-title h1')).toHaveText('Pip')
  await expect(page.locator('.demo-banner')).toContainText('Native manager')
  await page.getByRole('link', { name: 'Exit demo' }).click()
  await expect(page.getByRole('heading', { name: 'Meet your first duck.' })).toBeVisible()
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('farm.devices.1') || '{}').profiles?.length,
    ),
  ).toBe(0)
})
test('GitHub links in the main menu and footer lead to the Farm repository', async ({ page }) => {
  for (const path of ['/', '/docs']) {
    await page.goto(path)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 })
      if (width === 390) await click(page, 'Open navigation')
      for (const name of ['Main navigation', 'Footer']) {
        const nav = page.getByRole('navigation', { name })
        const link = nav.getByRole('link', { name: 'GitHub', exact: true })
        await expect(link).toBeVisible()
        await expect(link).toHaveAttribute('href', 'https://github.com/Jocs/microduck-farm')
        await expect(link).toHaveAttribute('target', '_blank')
        await expect(link).toHaveAttribute('rel', /\bnoopener\b/)
      }
    }
  }
})

test('legal routes, fresh navigation, deep links, guides, FAQ and story panels', async ({ page }) => {
  for (const path of [
    '/',
    '/docs',
    '/app',
    '/app/add',
    '/app/settings',
    '/app/ducks/0123456789abcdef0123456789abcdef',
    '/app/demo',
  ]) {
    const r = await page.goto(path)
    expect(r?.status(), path).toBe(200)
    await expect(page.locator('h1')).toBeAttached()
    const refreshed = await page.reload()
    expect(refreshed?.status()).toBe(200)
    await expect(page.locator('h1')).toBeAttached()
    if (path === '/app/add') {
      await expect(dialog(page)).toHaveAccessibleName('Add a duck')
      await expect(page.locator('input[type=password]')).toHaveCount(0)
      await click(page, 'Cancel')
    } else if (path.includes('ducks/')) await expect(page.getByText(/not paired here/)).toBeVisible()
    else if (path === '/app/settings') await expect(dialog(page)).toHaveAccessibleName('Settings')
    else if (path === '/docs') await expect(page.locator('.docs-body section')).toHaveCount(7)
    await pageSize(page)
  }
  await page.goto('/')
  const answers = page.locator('details')
  expect(await answers.count()).toBeGreaterThanOrEqual(5)
  for (const el of await answers.all()) {
    await el.locator('summary').click()
    await expect(el).toHaveAttribute('open', '')
  }
  await expect(page.locator('.stories')).toContainText('AI Agent control via MCP')
  await expect(page.locator('.stories')).toContainText('Remote control awaits hardware')
  for (const [n, mode] of ['control', 'remote', 'controller'].entries()) {
    await page.locator('.panel-shot').nth(n).click()
    if (mode === 'remote') {
      await expect(page).toHaveURL(/docs#network$/)
      await expect(page.locator('#network')).toBeInViewport()
      await page.goto('/')
      continue
    }
    await expect(page).toHaveURL(new RegExp('panel=' + mode + '$'))
    if (n === 0) await expect(buttons(page, 'Take control')).toBeEnabled()
    else {
      await expect(dialog(page)).toBeVisible()
      await close(page)
    }
    await page.goto('/')
  }
})
for (const [width, height] of sizes) {
  test(
    'visual ' + width + '×' + height + ' · responsive poster, playable camera, pairing and console',
    async ({ browser, probe }, info) => {
      const page = await probe(browser, { width, height })
      const snap = (name: string) => shot(page, info, width + '-' + name)
      await page.goto('/')
      await page.evaluate(() => document.fonts.ready)
      const remote = page.getByRole('heading', { name: 'Beyond home Wi-Fi.', exact: true })
      const title = await remote.evaluate((el) => {
        const text = document.createRange()
        text.selectNodeContents(el)
        return {
          lines: text.getClientRects().length,
          overflow: el.scrollWidth - el.clientWidth,
          font: getComputedStyle(el).fontFamily.split(',')[0],
        }
      })
      expect(title).toEqual({ lines: 1, overflow: 0, font: 'Anton' })
      const credit = page.locator('footer p')
      await expect(credit).toHaveText('Unofficial app for kissqy’s Microduck')
      await expect(credit.getByRole('link')).toHaveCount(2)
      expect(
        await credit.evaluate((el) => {
          const box = el.getBoundingClientRect()
          return (
            box.height <= parseFloat(getComputedStyle(el).lineHeight) + 1 &&
            el.scrollWidth <= el.clientWidth &&
            box.left >= 0 &&
            box.right <= innerWidth
          )
        }),
      ).toBe(true)
      await snap('home')
      await page.getByRole('link', { name: 'Try the demo', exact: true }).click()
      await page.locator('.game-panel').waitFor()
      await expect(page.locator('.pose')).toHaveAttribute('data-renderer', /ready|fallback/, {
        timeout: 15500,
      })
      await snap('demo')
      if (width === 390) {
        await click(page, 'Take control')
        await aim(page)
        await click(page, 'Stop')
        await zero(page)
      }
      await page.goto('/app')
      await expect(page.getByRole('heading', { name: 'My farm', exact: true })).toBeVisible()
      await snap('empty')
      await click(page, 'Add a duck')
      await expect(dialog(page)).toBeVisible()
      await snap('pair')
      await close(page)
      await page.getByRole('link', { name: 'Try the demo', exact: true }).click()
      await expect(page.locator('.detail-title h1')).toHaveText('Pip')
      if (width === 390) {
        await expect(page.locator('.health-head')).toBeVisible()
        await snap('health')
        await tab(page, 'Control')
      }
      await expect(buttons(page, 'Take control')).toBeEnabled()
      await expect(page.locator('.pose')).toHaveAttribute('data-renderer', /ready|fallback/, {
        timeout: 15000,
      })
      await take(page)
      await snap('drive')
      await click(page, 'Stop')
      await zero(page)
      if (width === 844) {
        await click(page, 'Menu')
        await click(dialog(page), 'Device settings')
        await expect(page.getByRole('heading', { name: 'Connect another device' })).toBeVisible()
        await page.setViewportSize({ width: 390, height: 844 })
        await expect(page.locator('.health-head')).toBeVisible()
        await page.setViewportSize({ width, height })
        await expect(buttons(page, 'Take control')).toBeVisible()
      }
      if (width === 844) {
        await click(page, 'Menu')
        await click(dialog(page), 'Health')
      } else {
        await tab(page, 'Health')
      }
      await expect(page.locator('.health-head')).toBeVisible()
      if (width !== 390) await snap('health')
      await page.locator('.joint').nth(2).click()
      await expect(page.locator('.pose')).toHaveAttribute('data-renderer', /ready|fallback/, {
        timeout: 15000,
      })
      await snap('joints')
      await tab(page, 'Control')
      await fault(page, 'Low voltage')
      await page.evaluate(() => window.scrollTo(0, 0))
      await snap('fault')
      await recover(page)
      await chorus(page)
      if (width === 844) {
        for (const el of await buttons(dialog(page), 'Leave chorus').all()) await visibleTarget(el)
      }
      await snap('chorus')
      if (width === 844 || width === 390) await buttons(dialog(page), 'Stop all').tap()
      else await click(dialog(page), 'Stop all')
      await zero(page)
      await zero(page, 'echo')
      await expect(dialog(page).getByText('All participating ducks stopped.')).toBeFocused()
      await close(page)
      await page.evaluate(() => window.scrollTo(0, 0))
      await snap('stop')
    },
  )
}
test('03 rename, restart, two ducks with the same name, Dot recovery, reset and isolated storage', async ({
  page,
}) => {
  await page.goto('/app/demo')
  await expect(page.locator('.duck-title h1')).toHaveText('Pip')
  const first = await page.locator('.duck-title code').innerText()
  await tab(page, 'Device settings')
  await page.getByLabel('Duck name', { exact: true }).fill('Scout')
  await click(page, 'Save name')
  await expect(page.locator('.duck-title h1')).toHaveText('Scout')
  await expect(page.locator('.duck-title code')).toHaveText(first)
  await tab(page, 'Control')
  const generation = (await read(page)).gen
  await click(page, 'Simulator lab')
  await click(page, 'Restart Bridge')
  await expect.poll(async () => (await read(page)).gen).toBeGreaterThan(generation)
  await zero(page)
  await expect(page.locator('.duck-title code')).toHaveText(first)
  await select(page, 'dot')
  await expect(buttons(page, 'Take control')).toBeDisabled()
  await click(page, 'Bring online')
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await page.locator('.add-dashed').click()
  await dialog(page).getByText('Create a simulated duck').click()
  await dialog(page).getByRole('textbox').fill('Scout')
  await click(dialog(page), 'Mint')
  await click(dialog(page), 'Add to my farm')
  await expect(page.locator('.duck-card')).toHaveCount(4)
  await expect(page.locator('.duck-card strong').filter({ hasText: /^Scout$/ })).toHaveCount(2)
  const id = await page.locator('.duck-title code').innerText()
  expect(id).not.toBe(first)
  await page.reload()
  await expect(page.locator('.duck-title code')).toHaveText(id)
  await select(page, 'pip')
  await expect(page.locator('.duck-title code')).toHaveText(first)
  await expect(page.locator('.duck-title h1')).toHaveText('Scout')
  await zero(page)
  await click(page, 'Reset demo')
  await click(dialog(page), 'Restore demo')
  await expect(page.locator('.duck-card')).toHaveCount(3)
  await expect(page.locator('.duck-card[data-duck="dot"]')).toContainText('Offline')
  await page.getByRole('link', { name: 'Exit demo' }).click()
  await expect(page.locator('.empty-farm')).toBeVisible()
})
