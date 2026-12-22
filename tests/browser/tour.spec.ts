import { test, expect, buttons, dialog, pageSize, shot } from './helpers'

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1440, 900],
]) {
  test(
    'guides, mobile navigation, illustrations and installation at ' + width + '×' + height,
    async ({ probe, browser }, info) => {
      const page = await probe(browser, { width, height })
      // A cold simulator worker used to move the Games heading off screen
      // after the jump. Exercise the transition with a real delayed response.
      if (width === 844) {
        await page.route('**/sandbox.worker-*.js', async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 350))
          await route.continue()
        })
      }
      const capture = async (tag: string) => {
        await page.evaluate(async () => {
          for (const img of document.images) {
            const box = img.getBoundingClientRect()
            if (box.top < innerHeight && box.bottom > 0 && box.width > 0) await img.decode()
          }
        })
        await shot(page, info, 'tour-' + width + '-' + tag)
      }
      await page.goto('/')
      const openMenu = buttons(page, 'Open navigation')
      if (await openMenu.isVisible()) {
        await openMenu.click()
        await expect(page.locator('#main-nav')).toBeVisible()
        await capture('navigation')
      }
      await expect(page.locator('#compatibility')).toHaveCount(0)
      const downloads = buttons(page.locator('#main-nav'), 'Downloads')
      await downloads.focus()
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toHaveAccessibleName('Downloads')
      await expect(dialog(page)).toContainText('macOS · Windows')
      await expect(dialog(page)).toContainText('iOS · Android')
      await capture('downloads')
      await page.keyboard.press('Escape')
      await expect(dialog(page)).toBeHidden()
      await expect(downloads).toBeFocused()
      await page.locator('#main-nav').getByRole('link', { name: 'Games' }).click()
      await expect(page).toHaveURL(/#play$/)
      await page.waitForLoadState('networkidle')
      if (width === 844) {
        await expect(page.locator('.game-panel')).toBeAttached()
        const top = await page.locator('#play').evaluate((el) => el.getBoundingClientRect().top)
        expect(Math.abs(top)).toBeLessThan(6)
      }
      await expect(page.locator('#play h2')).toBeInViewport({ ratio: 0.95 })
      await expect(page.locator('#play .mission')).toHaveCount(4)
      await capture('games')
      const panels = page.locator('.stories article')
      await expect(panels).toHaveCount(3)
      // A pending WebKit fragment scroll can undo scrollIntoView when lazy
      // images finish decoding. Exercise browser input and check the framing
      // both before and after a screenshot, including on short viewports.
      await page.mouse.move(width / 2, height / 2)
      for (let i = 0; i < 3; i++) {
        const panel = panels.nth(i)
        const delta = await panel.evaluate((e) =>
          Math.round(e.getBoundingClientRect().top + e.clientHeight / 2 - innerHeight / 2),
        )
        await page.mouse.wheel(0, delta)
        await expect(panel.locator('img')).toBeInViewport({ ratio: 0.75 })
        await panel.locator('img').evaluate((img: HTMLImageElement) => img.decode())
        await capture('story-' + i)
        await expect(panel.locator('img')).toBeInViewport({ ratio: 0.75 })
      }
      const toStart = await page
        .locator('#start')
        .evaluate((e) => Math.round(e.getBoundingClientRect().top))
      await page.mouse.wheel(0, toStart)
      await expect(page.locator('#start h2')).toBeInViewport()
      await capture('start')
      await expect(page.locator('#start h2')).toBeInViewport()
      await expect(page.locator('#start li')).toHaveCount(3)
      await expect(page.locator('#start .instruction svg')).toHaveCount(3)
      await buttons(page, 'Have an invite?').click()
      await expect(page.locator('.steps')).toContainText('eight-digit code')
      await expect(page.locator('#start a[href="/app/add"]')).toBeVisible()
      await capture('invite-steps')
      await buttons(page, 'First setup').click()
      await expect(page.locator('.steps')).toContainText('Install Bridge')
      for (const name of ['Desktop client', 'Mobile app']) {
        await buttons(page, name).click()
        await expect(dialog(page)).toHaveAccessibleName(name)
        await expect(dialog(page)).toContainText('Coming soon')
        await expect(dialog(page).getByRole('link', { name: 'Play in your browser' })).toHaveAttribute(
          'href',
          '/app/demo',
        )
        await buttons(dialog(page), 'Close dialog').click()
        await expect(dialog(page)).toBeHidden()
      }
      await page.locator('#start a[href="/docs#install"]').click()
      await expect(page.locator('#install')).toBeInViewport()
      const sections = page.locator('.docs-body section')
      await expect(sections).toHaveCount(7)
      for (const link of await page
        .getByRole('navigation', { name: 'Guide chapters' })
        .getByRole('link')
        .all()) {
        const hash = await link.getAttribute('href')
        if (!hash || !/^#[a-z-]+$/.test(hash)) throw new Error('Invalid chapter anchor')
        await link.click()
        await expect(page.locator(hash)).toBeInViewport()
        await pageSize(page)
      }
      await capture('privacy')
      const notices = page.getByRole('link', { name: 'Licenses' })
      await expect(notices).toHaveAttribute('href', '/notices.txt')
      await notices.click()
      await expect(page.locator('body')).toContainText('Third-party notices')
      await expect(page.locator('body')).toContainText('meshoptimizer')
      await page.goto('/docs')
      await capture('docs')
      await page.goto('/app/add')
      await expect(dialog(page)).toBeVisible()
      const controls = dialog(page).locator('button,a,input')
      for (const el of await controls.all()) {
        await expect(el).toBeInViewport({ ratio: 0.99 })
      }
      await capture('install')
      await dialog(page)
        .getByRole('button', { name: /Install Duck Bridge/ })
        .click()
      await expect(page).toHaveURL(/\/docs#install$/)
      await expect(page.locator('#install')).toBeInViewport()
    },
  )
}
