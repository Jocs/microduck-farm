import type { Page } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Duck } from '../../src/core/protocol'
import type { Access } from '../../src/web/api'
import { buttons, click, dialog, expect, pageSize, read, tab, take, test, visibleTarget } from './helpers'

const pip = 'a'.repeat(32)
const echo = 'b'.repeat(32)

async function desktopShot(page: Page, name: string) {
  const dir = process.env.FARM_DESKTOP_SHOTS
  if (!dir) return
  const pose = page.locator('.pose:visible').first()
  if (await pose.isVisible()) await expect(pose).toHaveAttribute('data-renderer', /ready|fallback/)
  await expect
    .poll(() =>
      page
        .locator('.desktop-avatar img:visible')
        .evaluateAll((images: HTMLImageElement[]) =>
          images.every((img) => img.complete && img.naturalWidth),
        ),
    )
    .toBe(true)
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.screenshot({
    path: `${dir}/${test.info().project.name}-${name}.png`,
    mask: [page.locator('.invitation-code output')],
  })
}

// The shell's /index.html routes use the same React console as the Worker's
// /app entry. Only simulated workers or in-memory, read-only IPC replies run.
async function desktop(page: Page, demo = false, sharing?: Access) {
  await page.route(/\/index\.html\?route=/, (route) => {
    const url = new URL(route.request().url())
    url.pathname = '/app'
    return route.continue({ url: url.href })
  })
  const ducks: Duck[] = [new Device(pip, 'pip', 1).d, new Device(echo, 'echo', 1).d]
  for (const d of ducks) {
    d.simulated = false
    d.bridge = '0.3.0'
    d.app = '1.0.377'
    d.model = 'FT6'
    d.availability = {
      Camera: 'On demand · mediad',
      'Joint angles': 'Read only',
      'Head IMU': 'Optional · not reported',
      Motion: 'Disabled · requires verified V377 commands, ownership and independent stop receipts',
      Gamepad: 'Status only · no verified pairing or repair API',
    }
    d.volts = d.id === pip ? 7.7 : 8.4
    d.logs = Array.from({ length: 24 }, (_, index) => ({
      time: 1000 + index,
      level: 'info',
      source: 'bridge',
      text: d.skin + ' event ' + index,
    }))
  }
  const fixture = { ducks, sharing }
  await page.addInitScript(({ ducks, sharing }) => {
    if (!localStorage.getItem('farm.devices.1')) {
      const profiles = ducks.map(({ id, skin }) => ({
        id,
        skin,
        name: 'Same name',
        level: 'native',
        link: 'bridge',
        lastSeen: 1,
      }))
      localStorage.setItem('farm.devices.1', JSON.stringify({ profiles, current: profiles[0].id }))
    }
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (op: string, args: { id: string; path?: string; section?: string }) => {
          const data = document.documentElement.dataset
          if (op === 'local_open') return { available: true, session: 'fixture-' + args.id }
          if (op === 'local_close') return
          if (op === 'local_status') {
            const duck = ducks.find((d) => d.id === args.id)
            if (!duck) throw Error('Unknown test profile')
            const now = performance.now() + 5000
            const sampled = now - (duck.skin === 'echo' ? 2100 : 0)
            return {
              type: 'state',
              duck: { ...duck, now, sampled, joints: duck.joints.map((j) => ({ ...j, at: sampled })) },
            }
          }
          if (op === 'open_docs') {
            data.opened = 'docs' + args.section
            return
          }
          if (op === 'forget') {
            data.forgotten = args.id
            return
          }
          if (op === 'service' && sharing && args.path === 'd/' + ducks[0].id + '/issue')
            return { code: '0'.repeat(8), ticket: '0'.repeat(64), expires: Date.now() + 300_000 }
          if (op === 'service' && args.path?.endsWith('/terminals'))
            return {
              terminals: sharing?.terminals ?? [],
              pending: data.claimed ? sharing?.pending : null,
            }
          data.unexpected = op
          throw Error('Unsupported in the read-only desktop fixture')
        },
      },
    })
  }, fixture)
  await page.goto(demo ? '/app?route=/app/demo' : '/app')
  await expect(page.locator('.console.desktop .desktop-sidebar')).toBeVisible()
  await expect(page.locator('.console-header, .desktop-main .tabs')).toHaveCount(0)
}

const switchDuck = async (page: Page, skin: string) => {
  await page.locator('.desktop-switcher').click()
  await page.locator(`.desktop-picker [data-duck="${skin}"]`).click()
}

test('desktop switching keeps the current section but never the previous duck’s data', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1320, height: 850 })
  await desktop(page)
  const health = page.getByRole('tab', { name: 'Health' })
  await expect(health).toHaveAttribute('aria-selected', 'true')
  const rows = page.locator('.joints tbody tr')
  await expect(rows).toHaveCount(15)
  await expect(rows.last()).toBeInViewport({ ratio: 0.99 })
  await desktopShot(page, 'health')
  await health.press('ArrowDown')
  await expect(page.getByRole('tab', { name: 'Logs' })).toBeFocused()
  await expect(health).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  const logs = page.locator('.log-line')
  await expect(logs.first()).toContainText('pip event 23')
  await expect(logs.nth(17)).toBeInViewport({ ratio: 0.99 })
  await expect(page.locator('.event-log > small')).toBeInViewport({ ratio: 0.99 })
  await desktopShot(page, 'logs')
  await click(page, 'Pause')
  await page.locator('.desktop-switcher').click()
  await expect(page.locator('.desktop-picker [data-duck="pip"]')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.desktop-picker [data-duck="echo"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true')
  await expect(logs.first()).toContainText('echo event 23')
  await expect(buttons(page, 'Pause')).toBeVisible()
  await click(page, 'Export diagnostics')
  await expect(dialog(page)).toContainText('BBBBBB')
  await page.keyboard.press('Escape')
  await tab(page, 'Device settings')
  const name = page.getByRole('textbox', { name: 'Duck name' })
  await expect(name).toBeVisible()
  await desktopShot(page, 'settings')
  await name.fill('An unsaved local edit')
  const toggle = page.locator('.desktop-toggle')
  const sidebar = page.locator('.desktop-sidebar')
  await toggle.click()
  await expect(name).toHaveValue('An unsaved local edit')
  await expect(sidebar).toHaveCSS('width', '64px')
  await expect(page.locator('.desktop-main .sticky-head')).toContainText('#BBBBBB')
  await desktopShot(page, 'collapsed')
  await page.reload()
  await expect(sidebar).toHaveCSS('width', '64px')
  await page.locator('.desktop-switcher').click()
  await expect(page.getByRole('button', { name: 'My farm', exact: true })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.desktop-switcher')).toBeFocused()
  await click(sidebar, 'My farm')
  await expect(buttons(sidebar, 'My farm')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.desktop-farm')).toBeVisible()
  await switchDuck(page, 'pip')
  await expect(page.locator('.desktop-main .sticky-head')).toContainText('#AAAAAA')
  await toggle.click()
  await expect(sidebar).toHaveCSS('width', '224px')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected')
})

test('desktop farm removes the requested ID, keeps stale volts hidden and returns to the empty farm', async ({
  page,
}) => {
  await desktop(page)
  const shell = page.locator('.desktop-sidebar')
  await shell.getByRole('button', { name: /My farm/ }).click()
  const farm = page.locator('.desktop-farm')
  const row = (id: string) => farm.locator(`[data-farm-id="${id}"]`)
  await expect(row(pip)).toContainText('7.7 V')
  await expect(row(echo)).toContainText('#BBBBBB')
  await expect(row(echo)).toContainText('Stale feedback')
  await expect(row(echo)).not.toContainText('8.4 V')
  await desktopShot(page, 'farm')
  const selected = row(pip).locator('.farm-name')
  for (const id of [echo, pip]) {
    await row(id).locator('.farm-row-more').click()
    await page.getByRole('button', { name: /Remove from this device/ }).click()
    await expect(selected).toHaveAttribute('aria-current', 'true')
    await expect(dialog(page)).toContainText(id === echo ? '#BBBBBB' : '#AAAAAA')
    await click(dialog(page), 'Confirm removal')
    await expect(page.locator('html')).toHaveAttribute('data-forgotten', id)
    await expect(row(id)).toHaveCount(0)
    if (id === echo) await expect(selected).toHaveAttribute('aria-current', 'true')
  }
  await expect(page.getByRole('heading', { name: 'Meet your first duck.' })).toBeVisible()
  await desktopShot(page, 'empty')
  await click(page.locator('.desktop-main'), 'Add a duck')
  await expect(dialog(page).getByRole('textbox', { name: 'Pairing code' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected')
})

test('desktop demo keeps both joysticks on screen and releases the old simulator when switching', async ({
  page,
}) => {
  await desktop(page, true)
  await expect(page.locator('.console.simulation')).toBeVisible()
  for (const [width, height] of [
    [1280, 720],
    [1320, 850],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await pageSize(page)
    await visibleTarget(buttons(page, 'Take control'))
    await visibleTarget(buttons(page, 'Stop'))
    for (const name of ['move', 'look']) {
      const stick = page.locator(`[data-stick="${name}"]`)
      await expect(stick).toBeInViewport({ ratio: 0.999 })
      await expect
        .poll(() => stick.evaluate((el) => el.getBoundingClientRect().bottom))
        .toBeLessThan(height - 12)
    }
    await desktopShot(page, 'control-' + width)
  }
  await expect(page.locator('.primary-monitor .pose')).toBeVisible()
  await page.locator('.swap-preview').click()
  await expect(page.locator('.primary-monitor .camera')).toBeVisible()
  await click(page, 'Swap')
  await expect(page.locator('.primary-monitor .pose')).toBeVisible()
  await take(page)
  const leftKick = page.getByRole('button', { name: 'LB Kick left', exact: true })
  const rightKick = page.getByRole('button', { name: 'RB Kick right', exact: true })
  await visibleTarget(leftKick)
  await visibleTarget(rightKick)
  await leftKick.click()
  await expect.poll(() => read(page, 'pip')).toMatchObject({ action: 'Kick left' })
  await expect(rightKick).toBeEnabled()
  const stick = await page.locator('[data-stick="move"]').boundingBox()
  if (!stick) throw Error('Missing simulator joystick')
  await page.mouse.move(stick.x + stick.width / 2, stick.y + stick.height * 0.2)
  await page.mouse.down()
  await expect.poll(async () => (await read(page)).vel.y).toBeGreaterThan(0)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect.poll(async () => (await read(page)).vel.y).toBe(0)
  await page.mouse.up()
  // Even at the minimum desktop size, the drawer must not cover the only Stop.
  await page.setViewportSize({ width: 350, height: 360 })
  await page.locator('.desktop-menu').click()
  const drawerStop = page.locator('.desktop-sidebar > .stop')
  await visibleTarget(drawerStop)
  await drawerStop.click()
  await expect.poll(() => read(page, 'pip')).toMatchObject({ owned: false })
  await page.setViewportSize({ width: 1280, height: 720 })
  await take(page)
  await page.locator('.desktop-toggle').click()
  await expect(buttons(page, 'Release')).toBeVisible()
  await expect.poll(() => read(page, 'pip')).toMatchObject({ owned: true, watching: 1 })
  await switchDuck(page, 'echo')
  await expect.poll(() => read(page, 'pip')).toMatchObject({ owned: false, watching: 0 })
  await expect(buttons(page, 'Take control')).toBeVisible()
  await expect(page.locator('.desktop-main .sticky-head')).toContainText('Echo')
  await take(page)
  await page.evaluate(() => window.dispatchEvent(new Event('farm-suspend')))
  await expect.poll(() => read(page, 'echo')).toMatchObject({ owned: false, watching: 0 })
  await page.evaluate(() => window.dispatchEvent(new Event('farm-resume')))
  await expect.poll(() => read(page, 'echo')).toMatchObject({ owned: false, watching: 1 })
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await page.locator('.desktop-toggle').click()
  const docs = page.locator('.desktop-sidebar').getByRole('link', { name: 'Docs', exact: true })
  await expect(docs).toHaveAttribute('href', 'https://microduckfarm.dev/docs')
  await docs.click()
  await expect(page.locator('html')).toHaveAttribute('data-opened', 'docs')
  await expect(page.locator('.console.simulation')).toBeVisible()
  await page.locator('.desktop-sidebar').getByText('Exit demo', { exact: true }).click()
  await expect(page.locator('.console.live .desktop-switcher')).toContainText('Same name')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected')
})

test('desktop demo can add a local duck and restore the previous live view without retaining control', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('farm.language', 'zh-Hans'))
  await page.setViewportSize({ width: 1320, height: 850 })
  await desktop(page)
  const side = page.locator('.desktop-sidebar')
  await tab(page, '日志')
  await side.getByText('体验演示', { exact: true }).click()
  await expect(page.locator('.console.simulation')).toBeVisible()
  await expect(page.getByRole('tab', { name: '控制', selected: true })).toBeVisible()
  await expect(page.locator('.pilot-face')).toBeVisible()
  await desktopShot(page, 'zh-control')
  await side.locator('.desktop-switcher').click()
  const picker = page.locator('.desktop-picker')
  await expect(picker.locator('[data-duck]')).toHaveCount(3)
  await expect(picker.getByText('我的农场', { exact: true })).toHaveCount(0)
  await desktopShot(page, 'zh-switcher')
  await page.keyboard.press('Escape')
  await side.getByRole('button', { name: /我的农场/ }).click()
  const farm = page.locator('.desktop-farm')
  await expect(farm.locator('[data-farm-id]')).toHaveCount(3)
  await expect(farm).toContainText('离线')
  await desktopShot(page, 'zh-farm')
  await click(page.locator('.desktop-main'), '添加 Microduck')
  await dialog(page)
    .getByRole('button', { name: /创建模拟鸭/ })
    .click()
  const label = '荷塘巡逻队 · 北湖观测站三号模拟鸭'
  await dialog(page).getByRole('textbox').fill(label)
  await click(dialog(page), '添加到我的农场')
  await expect(farm.locator('[data-farm-id]')).toHaveCount(4)
  await expect(farm).toContainText(label)
  await tab(page, '健康')
  await expect(page.locator('.joints tbody tr')).toHaveCount(15)
  await desktopShot(page, 'zh-health')
  await tab(page, '设备设置')
  await expect(page.locator('.settings-grid')).toBeVisible()
  await desktopShot(page, 'zh-settings')
  for (const [width, height] of [
    [1024, 768],
    [844, 390],
    [350, 360],
    [1320, 850],
  ]) {
    await page.setViewportSize({ width, height })
    await pageSize(page)
    await expect(page.locator('.settings-grid')).toBeVisible()
  }
  await tab(page, '控制')
  await click(page, '接管控制')
  await dialog(page).getByRole('checkbox').check()
  await click(dialog(page), '确认接管')
  await expect(buttons(page, '释放控制')).toBeVisible()
  await side.getByText('退出演示', { exact: true }).click()
  await expect(page.locator('.console.live')).toBeVisible()
  await expect(page.getByRole('tab', { name: '日志', selected: true })).toBeVisible()
  await expect(page.locator('.log-line').first()).toContainText('pip event 23')
  await desktopShot(page, 'zh-logs')
  await side.getByText('体验演示', { exact: true }).click()
  await expect(page.locator('.console.simulation')).toBeVisible()
  await expect(buttons(page, '接管控制')).toBeVisible()
  await expect(buttons(page, '释放控制')).toHaveCount(0)
})

test('macOS sharing keeps pairing, approval and long terminal lists usable while resizing', async ({
  page,
}) => {
  await page.route('**/api/**', (route) => route.abort())
  await page.routeWebSocket(/^wss:/, (socket) => socket.close())
  await page.clock.install()
  await page.addInitScript(() => {
    Object.assign(window, { __FARM_MACOS__: true })
  })
  await page.setViewportSize({ width: 1728, height: 1080 })
  const label = 'NorthGardenObservationPost01'
  const terminals = Array.from({ length: 12 }, (_, i) => ({
    id: String(i).padStart(32, '0'),
    label: i ? 'GardenMonitoringTerminal' + i : 'Native manager',
    manager: !i,
    online: i % 2 === 0,
  }))
  await desktop(page, false, {
    terminals,
    pending: { claim: 'c'.repeat(32), label, expires: Date.now() + 300_000 },
  })
  await tab(page, 'Device settings')
  const name = page.getByRole('textbox', { name: 'Duck name' })
  const draft = 'Unsaved garden duck name'
  await name.fill(draft)
  const list = page.locator('.device-terminals')
  const rows = list.locator('.terminal')
  await expect(rows).toHaveCount(terminals.length)
  await click(page, 'Generate pairing code')
  const code = page.locator('.invitation-code output')
  await expect(code).toHaveText(/^\d{8}$/)
  const toggle = page.locator('.console.desktop.mac .desktop-toggle')
  for (const stage of ['code', 'approval']) {
    if (stage === 'approval') {
      // Deliver a request through the normal terminal poll, without sharing a link.
      await page.evaluate(() => {
        document.documentElement.dataset.claimed = 'true'
      })
      await page.clock.fastForward(8_000)
      await expect(page.locator('.device-sharing .request')).toContainText(label)
      await expect(code).toHaveCount(0)
    }
    const card = page.locator(stage === 'code' ? '.invitation-code' : '.device-sharing .request')
    for (const [width, height, folded] of [
      [1728, 1080, false],
      [1728, 1080, true],
      [1024, 768, true],
      [350, 360, true],
    ] as const) {
      await page.setViewportSize({ width, height })
      if (width === 1728 && folded) await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', String(!folded))
      await expect(name).toHaveValue(draft)
      await list.evaluate((el) => {
        el.scrollTop = 0
      })
      const top = await page.locator('.sticky-head').evaluate((el) => el.getBoundingClientRect().bottom)
      await card.evaluate((el, top) => {
        el.scrollIntoView({ block: 'center' })
        window.scrollBy(0, -top / 2)
      }, top)
      await expect(card).toBeInViewport({ ratio: 0.99 })
      expect(await card.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(top)
      for (const label of stage === 'code' ? ['Copy link'] : ['Approve', 'Decline'])
        await buttons(card, label).click({ trial: true })
      await pageSize(page)
      const panels = page.locator(
        '.settings-grid, .device-sharing, .invitation-code, .request, .device-terminals',
      )
      expect(
        await panels.evaluateAll((els) =>
          els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
        ),
      ).toEqual([])
      await desktopShot(page, 'share-' + stage + '-' + width + (folded ? '-folded' : ''))
      const revoke = buttons(rows.last(), 'Revoke')
      await revoke.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await expect(revoke).toBeInViewport({ ratio: 0.99 })
      await revoke.click({ trial: true })
      expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      if (width === 1728 && folded) await toggle.click()
    }
  }
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected')
})

test('macOS window controls stay clear of the sidebar, drawer and duck menus', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { __FARM_MACOS__: true })
  })
  await page.setViewportSize({ width: 1320, height: 850 })
  await desktop(page, true)
  const sidebar = page.locator('.console.desktop.mac .desktop-sidebar')
  const toggle = sidebar.locator('.desktop-toggle')
  const brand = sidebar.locator('.desktop-brand[data-tauri-drag-region]')
  const title = page.locator('.desktop-title[data-tauri-drag-region]')
  const checkRail = async () => {
    await visibleTarget(toggle)
    // The native buttons start at (12, 12). Only the blank draggable strip
    // and its side padding can sit under them, even when the rail scrolls.
    expect(
      await brand.locator('.brand').evaluate((el) => el.getBoundingClientRect().top),
    ).toBeGreaterThanOrEqual(35)
    expect(await toggle.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(35)
    expect(
      await brand.evaluate((el) =>
        [12, 40, 70].every((x) =>
          [12, 28].every((y) => {
            const hit = document.elementFromPoint(x, y)
            return hit === el || hit === el.parentElement
          }),
        ),
      ),
    ).toBe(true)
    await pageSize(page)
  }
  await expect(title).toBeVisible()
  expect(await title.evaluate((el) => el.getBoundingClientRect().top)).toBe(0)
  await expect(sidebar).toHaveCSS('width', '224px')
  await checkRail()
  await desktopShot(page, 'mac-expanded')
  await toggle.click()
  await expect(sidebar).toHaveCSS('width', '84px')
  await checkRail()
  await desktopShot(page, 'mac-collapsed')
  await toggle.click()
  await expect(sidebar).toHaveCSS('width', '224px')

  await page.setViewportSize({ width: 350, height: 360 })
  const menu = title.locator('.desktop-menu')
  await visibleTarget(menu)
  expect(await menu.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(84)
  await pageSize(page)
  await menu.click()
  const rail = sidebar.locator('.desktop-rail')
  await expect(rail).toBeInViewport({ ratio: 0.999 })
  await checkRail()
  await rail.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await checkRail()
  await rail.evaluate((el) => {
    el.scrollTop = 0
  })
  const switcher = sidebar.locator('.desktop-switcher')
  await visibleTarget(switcher)
  await switcher.click()
  const picker = page.locator('.desktop-picker')
  await expect(picker).toBeInViewport({ ratio: 0.999 })
  expect(await picker.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(35)
  await visibleTarget(picker.locator('[data-duck="pip"]'))
  await expect(buttons(picker, 'My farm')).toHaveCount(0)
  await visibleTarget(buttons(picker, 'Add a duck'))
  await pageSize(page)
  await desktopShot(page, 'mac-narrow-switcher')
  await page.keyboard.press('Escape')
  await sidebar.getByRole('button', { name: /My farm/ }).click()
  await expect(toggle).toBeHidden()
  await page.locator('.farm-row-more').first().click()
  await expect(page.locator('.farm-row-menu')).toBeInViewport({ ratio: 0.999 })
  await visibleTarget(buttons(page, 'Remove from this device'))
  await pageSize(page)
})

test('narrow desktop windows keep the drawer, duck menu and farm actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await desktop(page)
  const sidebar = page.locator('.desktop-sidebar')
  const toggle = sidebar.locator('.desktop-toggle')
  const menu = page.locator('.desktop-menu')
  const picker = page.locator('.desktop-picker')
  await expect(sidebar).toHaveCSS('width', '64px')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await tab(page, 'Logs')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.log-line').first()).toContainText('pip event 23')

  await page.setViewportSize({ width: 780, height: 430 })
  await expect(toggle).toBeHidden()
  await menu.click()
  await sidebar.locator('.desktop-switcher').click()
  await expect(picker).toBeInViewport({ ratio: 0.99 })
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(toggle).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(toggle).toBeHidden()
  await expect(menu).toBeFocused()

  await page.setViewportSize({ width: 350, height: 360 })
  await menu.click()
  await sidebar.locator('.desktop-switcher').click()
  await visibleTarget(picker.locator('[data-duck="echo"]'))
  await expect(buttons(picker, 'My farm')).toHaveCount(0)
  await visibleTarget(buttons(picker, 'Add a duck'))
  await desktopShot(page, 'narrow-switcher')
  await page.keyboard.press('Escape')
  await sidebar.getByRole('button', { name: /My farm/ }).click()
  await expect(toggle).toBeHidden()
  await page.locator(`[data-farm-id="${echo}"] .farm-row-more`).click()
  await visibleTarget(buttons(page, 'Remove from this device'))
  await click(page, 'View health')
  await expect(page.locator('.desktop-main .sticky-head')).toContainText('#BBBBBB')
  await pageSize(page)
  await page.setViewportSize({ width: 1320, height: 850 })
  await expect(sidebar).toHaveCSS('width', '224px')
  await expect(page.getByRole('tab', { name: 'Health', selected: true })).toBeVisible()
})

test('web uses desktop navigation and browser routes while native phones keep their own shell', async ({
  page,
}) => {
  await page.goto('/app')
  const rail = page.locator('.desktop-rail')
  await expect(rail).toBeVisible()
  await expect(rail.locator('.brand')).toHaveAttribute('href', '/')
  await expect(rail.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs')
  await expect(
    page.locator('.console-header, .desktop-main .tabs, [data-tauri-drag-region]'),
  ).toHaveCount(0)
  await expect(buttons(page, 'Connect nearby')).toHaveCount(0)
  await click(page, 'Setup guide')
  await expect(page).toHaveURL(/\/docs#install$/)
  await page.addInitScript(() => {
    Object.assign(window, { __TAURI_INTERNALS__: {}, __FARM_MOBILE__: true })
  })
  await page.goto('/app')
  await expect(page.locator('.console-header')).toBeVisible()
  await expect(page.locator('.desktop-sidebar')).toHaveCount(0)
})

test('web shares the desktop farm, persists folding and keeps the current section when switching', async ({
  page,
}) => {
  await page.goto('/app/demo')
  const sidebar = page.locator('.desktop-sidebar')
  await expect(sidebar).toHaveCSS('width', '224px')
  await expect(page.locator('.primary-monitor .pose')).toBeVisible()
  await expect(page.locator('.secondary-monitor .camera')).toBeVisible()
  await visibleTarget(buttons(page, 'Take control'))
  const monitor = await page.locator('.monitor-pane').boundingBox()
  const pad = await page.locator('.input-pane').boundingBox()
  if (!monitor || !pad) throw Error('Missing monitor or virtual gamepad')
  expect(monitor.x + monitor.width).toBeLessThan(pad.x)
  await click(sidebar, 'Collapse sidebar')
  await page.reload()
  await expect(sidebar).toHaveCSS('width', '64px')
  await click(sidebar, 'My farm')
  await expect(page.locator('.farm-row')).toHaveCount(3)
  await page.locator('.farm-name').first().click()
  await expect(page.getByRole('tab', { name: 'Health', selected: true })).toBeVisible()
  await tab(page, 'Logs')
  await switchDuck(page, 'echo')
  await expect(page.locator('.desktop-identity strong')).toHaveText('Echo')
  await expect(page.getByRole('tab', { name: 'Logs', selected: true })).toBeVisible()
  await expect(page.locator('.event-log')).toBeVisible()
  await click(sidebar, 'Expand sidebar')
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(sidebar).toHaveCSS('width', '64px')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(sidebar).toBeHidden()
  await tab(page, 'Device settings')
  await expect(page.locator('.settings-grid .pair-steps')).toBeVisible()
  await expect(sidebar).toBeHidden()
  await pageSize(page)
})

test('web landscape keeps both sticks, preview, zoom and stop reachable without scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.goto('/app/demo')
  await expect(page.locator('.health-head')).toBeVisible()
  for (const [width, height] of [
    [480, 320],
    [568, 320],
    [667, 375],
    [844, 390],
    [932, 430],
  ]) {
    await page.setViewportSize({ width, height })
    await pageSize(page)
    await visibleTarget(buttons(page, 'Stop'))
    await visibleTarget(buttons(page, 'Take control'))
    await visibleTarget(page.locator('.swap-preview'))
    await visibleTarget(buttons(page, 'Reset 3D view'))
    for (const name of ['move', 'look']) {
      const stick = page.locator(`[data-stick="${name}"]`)
      await expect(stick).toBeInViewport({ ratio: 0.999 })
      await expect
        .poll(() =>
          stick.evaluate((el) => {
            const r = el.getBoundingClientRect()
            return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          }),
        )
        .toBe(true)
    }
  }
})

test('a duck offline before the first reading can be identified, renamed and removed', async ({
  page,
}) => {
  await page.addInitScript((id) => {
    const profile = { id, name: 'Garden', skin: 'pip', level: 'native', link: 'bridge', lastSeen: 1 }
    localStorage.setItem('farm.devices.1', JSON.stringify({ current: id, profiles: [profile] }))
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (op: string, args: { id: string; path?: string }) => {
          const data = document.documentElement.dataset
          if (op === 'local_open') return { available: true, session: 'offline-fixture' }
          if (op === 'local_status') throw Error('Local link lost')
          if (op === 'local_close') return
          if (op === 'service' && args.path?.endsWith('/terminals')) return { terminals: [] }
          if (op === 'open_docs') throw Error('No browser available')
          if (op === 'forget') {
            data.forgotten = args.id
            return
          }
          data.unexpected = op
          throw Error('Unsupported operation')
        },
      },
    })
  }, pip)
  await page.goto('/app')
  await expect(page.locator('.desktop-identity')).toContainText('Offline')
  await tab(page, 'Device settings')
  await page.getByRole('textbox', { name: 'Duck name' }).fill('Garden 2')
  await click(page, 'Save name')
  await click(page, 'My farm 1')
  const row = page.locator('.farm-row')
  await expect(row).toContainText('Garden 2')
  await expect(row).toContainText('Offline')
  await expect(row.locator('.farm-voltage')).not.toContainText(/\d V/)
  await row.locator('.farm-row-more').click()
  await click(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('#AAAAAA')
  await click(dialog(page), 'Confirm removal')
  await expect(page.locator('html')).toHaveAttribute('data-forgotten', pip)
  await page.locator('.desktop-toggle').click()
  await page.getByRole('link', { name: 'Docs', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('https://microduckfarm.dev/docs')
  await expect(page.getByRole('alert')).toBeInViewport()
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected')
})

test('Mac Health and Device settings use the available height and stack at narrow widths', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, { __FARM_MACOS__: true })
    localStorage.setItem('farm.language', 'zh-Hans')
  })
  await page.setViewportSize({ width: 1320, height: 850 })
  await desktop(page)
  const pose = page.locator('.joint-pose')
  const table = page.locator('.scroll-table')
  const grid = page.locator('.readout-grid')
  const settings = page.locator('.settings-grid')
  const hardware = settings.locator('.device-hardware')
  const sharing = settings.locator('.device-sharing')
  const toggle = page.locator('.desktop-toggle')
  const row = page.locator('.joints tbody tr').last()
  const bounds = (selector: string) =>
    page.locator(selector).evaluate((el) => el.getBoundingClientRect().toJSON())
  let previous = 0
  for (const [width, height] of [
    [1320, 850],
    [1728, 1080],
    [1920, 1200],
  ]) {
    await page.setViewportSize({ width, height })
    await tab(page, '健康')
    await expect(row).toBeInViewport({ ratio: 0.99 })
    await expect(grid).toBeInViewport({ ratio: 0.99 })
    await expect(grid.getByRole('button')).toHaveCount(4)
    const model = await bounds('.joint-pose')
    const data = await bounds('.scroll-table')
    expect(model.height).toBeGreaterThan(previous)
    previous = model.height
    expect(model.height).toBeCloseTo(data.height, 0)
    expect((await bounds('.readout-grid')).bottom).toBeCloseTo(height - 16, 0)
    if (width === 1728) {
      await desktopShot(page, 'mac-health-wide')
      await grid.getByRole('button', { name: /ZERO/ }).click()
      await expect(grid.locator('.zero-services')).toBeVisible()
      expect((await bounds('.zero-services')).width).toBeCloseTo((await bounds('.readout-grid')).width, 0)
      await grid.getByRole('button', { name: /ZERO/ }).click()
      await toggle.click()
      expect((await bounds('.scroll-table')).width).toBeGreaterThan(data.width)
      await toggle.click()
    }
    await tab(page, '设备设置')
    await expect(sharing).toBeVisible()
    await expect(hardware).toBeVisible()
    const left = await bounds('.device-hardware')
    const right = await bounds('.device-sharing')
    expect(left.right).toBeLessThan(right.left)
    expect(left.top).toBeCloseTo(right.top, 0)
    expect(left.bottom).toBeCloseTo(right.bottom, 0)
    expect((await bounds('.remove-duck')).bottom).toBeCloseTo(height - 16, 0)
    await pageSize(page)
    if (width === 1728) {
      await desktopShot(page, 'mac-settings-wide')
      const summary = hardware.locator('.device-capabilities summary')
      await summary.click()
      await expect(hardware.locator('.device-capabilities .readings')).toBeVisible()
      await pageSize(page)
      await summary.click()
    }
  }
  await page.setViewportSize({ width: 650, height: 580 })
  expect((await bounds('.device-hardware')).bottom).toBeLessThan((await bounds('.device-sharing')).top)
  await pageSize(page)
  await page.locator('.desktop-menu').click()
  await tab(page, '健康')
  await expect(pose).toBeVisible()
  await expect(table).toBeVisible()
  expect((await bounds('.joint-pose')).bottom).toBeLessThan((await bounds('.scroll-table')).top)
  await pageSize(page)
})
