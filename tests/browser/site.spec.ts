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
  await expect(page.locator('.game-tools')).toContainText('You found it!')
  await expect(page.locator('.next-turn')).toBeInViewport({ ratio: 0.98 })
}
test('poster to Pip, geometry target, center, retry, Echo, Dot, full console and isolated empty list', async ({
  page,
}, info) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(page.locator('.tagline')).toHaveText('Raise your ducks. Share the fun.')
  await expect(page.locator('.lead')).toHaveText(
    'Bring your Microduck robots to the farm, play from anywhere, and pass the controls to a friend.',
  )
  await expect(page.getByRole('heading', { name: 'Microduck Farm', level: 1 })).toBeVisible()
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://microduckfarm.dev/')
  await expect(
    page.getByText('Browser simulation · No robot required · Real robot controls are disabled', {
      exact: true,
    }),
  ).toBeVisible()
  const demoLink = page.locator('.hero').getByRole('link', { name: 'Try the demo', exact: true })
  await expect(demoLink).toHaveCSS('background-color', 'rgb(255, 122, 47)')
  await expect(demoLink).toHaveCSS('box-shadow', 'rgb(255, 47, 168) 5px 5px 0px 0px')
  await demoLink.click()
  await expect(page).toHaveURL(/#demo$/)
  await expect(buttons(page, 'Take control')).toHaveCSS('min-height', '40px')
  await expect(page.locator('.skin-pip')).toHaveAttribute('aria-pressed', 'true')
  await click(page, 'Take control')
  await expect(page.locator('.game-caption')).toContainText('You have control')
  await aim(page)
  await shot(page, info, 'target')
  await click(page, 'Center head')
  await expect.poll(async () => Math.abs((await read(page)).pose.yaw)).toBeLessThan(0.7)
  await click(page, 'Retry')
  await expect(page.locator('.game-tools')).not.toContainText('You found it!')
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
  await expect(page.locator('.game-tools')).toContainText('Dot is offline for this simulation.')
  await expect(buttons(page, 'Take control')).toBeDisabled()
  await page.getByRole('link', { name: 'Full demo console' }).click()
  await expect(page.locator('.desktop-identity strong')).toHaveText('Pip')
  await expect(page.locator('.desktop-sandbox')).toContainText('Native manager')
  await page.getByRole('link', { name: 'Exit demo' }).click()
  await expect(page.getByRole('heading', { name: 'Meet your first duck.' })).toBeVisible()
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('farm.devices.1') || '{}').profiles?.length,
    ),
  ).toBe(0)
})
test('finding the ball offers a handoff or a new view without creating an invite', async ({ page }) => {
  const calls: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) calls.push(request.method())
  })
  await page.goto('/#demo')
  await click(page, 'Take control')
  await aim(page)
  await click(page, 'Try Echo')
  await expect(page.locator('.skin-echo')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.next-turn')).toHaveCount(0)
  await expect(page.locator('.game-caption')).toContainText('Echo / View only')
  // A fresh round uses the original ball position. Retry randomizes it.
  await page.reload()
  await click(page, 'Take control')
  await aim(page)
  await page.getByRole('link', { name: 'See how to take turns' }).click()
  await expect(page).toHaveURL(/#share$/)
  await expect(page.locator('#share h2')).toBeInViewport()
  await expect(page.locator('.game-caption')).toContainText('View only')
  await expect(page.locator('#share')).toContainText('One duck per invite. One driver at a time.')
  await page.locator('#share a[href="#faq-4"]').click()
  await expect(page.locator('#faq-4 summary')).toBeFocused()
  await expect(page.locator('#faq-4 p')).toBeInViewport()
  await page.keyboard.press('Space')
  await expect(page.locator('#faq-4 p')).toBeHidden()
  await page.locator('#share a[href="#faq-4"]').click()
  await expect(page.locator('#faq-4 p')).toBeInViewport()
  expect(calls).toEqual([])
})

test('navigation puts play and FAQ first, with GitHub beside the console and in the footer and developer guide', async ({
  page,
}) => {
  for (const path of ['/', '/docs']) {
    await page.goto(path)
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      if (width <= 390) await click(page, 'Open navigation')
      const nav = page.getByRole('navigation', { name: 'Main navigation' })
      await expect(nav.getByRole('link')).toHaveText([
        'Demo',
        'Play together',
        'Games',
        'Get started',
        'FAQ',
        'Docs',
      ])
      expect(
        await nav.locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href'))),
      ).toEqual(['/#demo', '/#share', '/#play', '/#start', '/#faq', '/docs'])
      await expect(page.locator('header a[href="/app"]')).toBeInViewport()
      await expect(page.locator('header')).not.toContainText('Downloads')
      const headerGitHub = page.locator('header').getByRole('link', { name: 'GitHub', exact: true })
      await expect(headerGitHub).toBeInViewport({ ratio: 1 })
      expect(await headerGitHub.evaluate((link) => link.nextElementSibling?.getAttribute('href'))).toBe(
        '/app',
      )
      if (width <= 390) {
        await expect(nav.getByRole('link').first()).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(buttons(page, 'Open navigation')).toBeFocused()
      }
      const headerBounds = await page.locator('.nav-wrap').evaluate((el) => ({
        width: el.clientWidth,
        content: el.scrollWidth,
      }))
      expect(headerBounds.content).toBeLessThanOrEqual(headerBounds.width + 1)
      for (const where of path === '/' ? ['header', 'footer'] : ['header', 'footer', 'aside']) {
        const link = page.locator(where).getByRole('link', { name: 'GitHub', exact: true })
        await expect(link).toBeVisible()
        await expect(link.locator('svg:first-child')).toBeVisible()
        await expect(link).toHaveAttribute('href', 'https://github.com/Jocs/microduck-farm')
        await expect(link).toHaveAttribute('target', '_blank')
        await expect(link).toHaveAttribute('rel', /\bnoopener\b/)
      }
      const footer = page.locator('footer')
      await expect(footer.getByRole('navigation').getByRole('link')).toHaveText([
        'Privacy',
        'Licenses',
        'GitHub',
      ])
      await expect(footer.locator('a')).toHaveCount(4)
      await expect(footer.locator('.footer-main')).toContainText(
        'Microduck Farm is an independent community project.',
      )
      await expect(footer.locator('.language-trigger')).toBeVisible()
      if (width === 1440) {
        const centers = await footer.locator('.footer-main > *').evaluateAll((items) =>
          items.map((item) => {
            const { top, height } = item.getBoundingClientRect()
            return top + height / 2
          }),
        )
        expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1)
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
      const code = dialog(page).getByRole('textbox', { name: 'Pairing code' })
      await expect(code).toHaveCSS('text-align', 'center')
      await expect(code).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      await expect(buttons(page, 'Check invitation')).toBeDisabled()
      await click(page, 'Cancel')
    } else if (path.includes('ducks/')) await expect(page.getByText(/not paired here/)).toBeVisible()
    else if (path === '/app/settings') await expect(dialog(page)).toHaveAccessibleName('Settings')
    else if (path === '/docs') await expect(page.locator('.docs-body section')).toHaveCount(7)
    await pageSize(page)
  }
  await page.goto('/')
  await expect(page.locator('#faq h3')).toHaveCount(0)
  const answers = page.locator('#faq .faq-list > details')
  await expect(answers).toHaveCount(10)
  await expect(page.locator('#faq details[open]')).toHaveCount(1)
  await expect(page.locator('#faq-1')).toHaveJSProperty('open', true)
  for (const el of (await answers.all()).slice(1)) {
    await el.locator('summary').press('Enter')
    await expect(el).toHaveJSProperty('open', true)
  }
  await expect(page.locator('#faq details[open]')).toHaveCount(10)
  await expect(page.locator('main')).not.toContainText('MCP')
  await expect(page.locator('.stories')).toContainText('Real-world testing is still ahead.')
  await expect(page.locator('.panel-shot')).toHaveCount(2)
  await page.locator('.panel-shot').first().click()
  await expect(page).toHaveURL(/panel=control$/)
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await page.goto('/')
  await page.locator('.panel-shot').last().click()
  await expect(page).toHaveURL(/docs#network$/)
  await expect(page.locator('#network')).toBeInViewport()
  await page.locator('#controls a[href="/app/demo?panel=controller"]').click()
  await expect(page).toHaveURL(/panel=controller$/)
  await expect(dialog(page)).toBeVisible()
  await close(page)
})
for (const [width, height] of sizes) {
  test(
    'visual ' + width + '×' + height + ' · responsive poster, playable camera, pairing and console',
    async ({ browser, probe }, info) => {
      const page = await probe(browser, { width, height })
      const snap = (name: string) => shot(page, info, width + '-' + name)
      await page.goto('/')
      await page.evaluate(() => document.fonts.ready)
      const remote = page.getByRole('heading', { name: 'Away from home?', exact: true })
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
      await expect(page.locator('footer')).toContainText(
        'Microduck Farm is an independent community project.',
      )
      await expect(page.locator('header .language-trigger')).toHaveCount(0)
      await expect(page.locator('footer .language-trigger')).toBeVisible()
      await snap('home')
      await page.locator('.hero').getByRole('link', { name: 'Try the demo', exact: true }).click()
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
      await expect(page.locator('.desktop-identity strong')).toHaveText('Pip')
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
        await tab(page, 'Device settings')
        await expect(page.getByRole('heading', { name: 'Connect another device' })).toBeVisible()
        await page.setViewportSize({ width: 390, height: 844 })
        await expect(page.locator('.health-head')).toBeVisible()
        await page.setViewportSize({ width, height })
        await expect(buttons(page, 'Take control')).toBeVisible()
      }
      await tab(page, 'Health')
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
  await expect(page.locator('.desktop-identity strong')).toHaveText('Pip')
  const first = await page.locator('.desktop-identity code').innerText()
  await tab(page, 'Device settings')
  await page.getByLabel('Duck name', { exact: true }).fill('Scout')
  await click(page, 'Save name')
  await expect(page.locator('.desktop-identity strong')).toHaveText('Scout')
  await expect(page.locator('.desktop-identity code')).toHaveText(first)
  await tab(page, 'Control')
  const generation = (await read(page)).gen
  await click(page, 'Simulator lab')
  await click(page, 'Restart Bridge')
  await expect.poll(async () => (await read(page)).gen).toBeGreaterThan(generation)
  await zero(page)
  await expect(page.locator('.desktop-identity code')).toHaveText(first)
  await select(page, 'dot')
  await expect(buttons(page, 'Take control')).toBeDisabled()
  await click(page, 'Bring online')
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await page.locator('.desktop-switcher').click()
  await click(page.locator('.desktop-picker'), 'Add a duck')
  await dialog(page).getByText('Create a simulated duck').click()
  await dialog(page).getByRole('textbox').fill('Scout')
  await click(dialog(page), 'Mint')
  await click(dialog(page), 'Add to my farm')
  await expect(page.locator('.desktop-link small')).toHaveText('4')
  await page.locator('.desktop-switcher').click()
  await expect(page.locator('.desktop-picker strong').filter({ hasText: /^Scout$/ })).toHaveCount(2)
  await page.keyboard.press('Escape')
  const id = await page.locator('.desktop-identity code').innerText()
  expect(id).not.toBe(first)
  await page.reload()
  await expect(page.locator('.desktop-identity code')).toHaveText(id)
  await select(page, 'pip')
  await expect(page.locator('.desktop-identity code')).toHaveText(first)
  await expect(page.locator('.desktop-identity strong')).toHaveText('Scout')
  await zero(page)
  await click(page, 'Reset demo')
  await click(dialog(page), 'Restore demo')
  await expect(page.locator('.desktop-link small')).toHaveText('3')
  await page.locator('.desktop-switcher').click()
  await expect(page.locator('.desktop-picker [data-duck="dot"]')).toContainText('Offline')
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Exit demo' }).click()
  await expect(page.locator('.empty-farm')).toBeVisible()
})
