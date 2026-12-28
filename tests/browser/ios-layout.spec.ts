import type { Page } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Skin } from '../../src/core/protocol'
import type { Language } from '../../src/web/locale'
import { buttons, click, close, dialog, expect, pageSize, read, tab, take, test, zero } from './helpers'

// Native read-only responses are in memory. Simulation uses the app's real
// sandbox worker. No pairing, LAN discovery or hardware commands are needed.
async function ios(
  page: Page,
  { paired = 0, route = '/app', language = 'en' as Language, mac = false, guest = false } = {},
) {
  const ducks = Array.from({ length: Math.max(paired, 1) }, (_, i) => {
    const id = (i + 1).toString(16).padStart(32, '0')
    const skin: Skin = i === 0 ? 'pip' : i === 1 ? 'echo' : 'dot'
    const d = new Device(id, skin, 1).d
    d.simulated = false
    d.bridge = '0.3.2'
    // Even a desktop-shaped local reply must not offer Mac enrollment on iOS.
    d.pilot = {
      enrolled: guest || !paired,
      blocked: '',
      notice: '',
      pending: '',
      input: '',
      remainingMs: 0,
    }
    d.volts = i === 0 ? 7.7 : 8.3
    d.logs = Array.from({ length: 30 }, (_, index) => ({
      time: 1000 + index,
      source: 'bridge',
      level: 'info',
      text: skin + ' event ' + index,
    }))
    return d
  })
  await page.addInitScript(
    ({ ducks, language, paired, mac, guest }) => {
      localStorage.setItem('farm.language', language)
      let registration = ''
      if (paired) {
        const profiles = ducks.map(({ id, skin }, i) => ({
          id,
          skin,
          name: i < 2 ? 'Same name' : 'Long nickname on this device',
          level: guest ? 'guest' : 'native',
          link: 'bridge',
          lastSeen: 1,
        }))
        localStorage.setItem('farm.devices.1', JSON.stringify({ profiles, current: profiles[0].id }))
      }
      Object.assign(window, {
        ...(mac ? { __FARM_MACOS__: true } : { __FARM_IOS__: true, __FARM_MOBILE__: true }),
        __TAURI_INTERNALS__: {
          invoke: async (
            op: string,
            args: { id: string; path?: string; demo?: boolean; data?: { id?: string } },
          ) => {
            const data = document.documentElement.dataset
            if (op === 'find_devices')
              return [{ id: ducks[0].id, ip: '192.168.0.8', fingerprint: 'AA11BB22CC33DD44' }]
            if (op === 'pair_device') {
              if (args.id !== ducks[0].id || !('code' in args) || args.code !== '00000000')
                throw Error('fixture')
              data.paired = 'true'
              return
            }
            if (op === 'pairing_code' && data.paired === 'true')
              return { code: '11111111', fingerprint: 'AA11BB22CC33DD44', expires: Date.now() + 300000 }
            if (op === 'local_open')
              return {
                available: true,
                session: 'fixture-' + args.id,
                onsiteMac: true,
                iosPilot: data.paired === 'true',
              }
            if (op === 'local_close') return
            if (op === 'local_status') {
              const duck = ducks.find((d) => d.id === args.id)
              if (!duck) throw Error('Unknown fixture')
              if (data.paired === 'true' && duck.pilot) {
                duck.bridge = '0.4.1'
                Object.assign(duck.pilot, {
                  paired: true,
                  ios: !mac,
                  leftKick: true,
                  gamepad: true,
                  originalDrive: true,
                  enrolled: true,
                })
                duck.pairedDevices = []
              }
              if (data.revoked === duck.skin) return { type: 'revoked' }
              const now = performance.now() + 5000
              const sampled = now - (duck.skin === 'echo' ? 2300 : 0)
              return {
                type: 'state',
                duck: { ...duck, now, sampled, joints: duck.joints.map((j) => ({ ...j, at: sampled })) },
              }
            }
            if (op === 'service' && args.path?.endsWith('/terminals'))
              return { terminals: [], pending: null }
            if (op === 'service' && args.demo && args.path === 'register' && args.data?.id) {
              registration = args.data.id
              data.sharing = 'pending'
              await new Promise((resolve) =>
                document.addEventListener('finish-registration', resolve, { once: true }),
              )
              data.sharing = 'registered'
              return { id: registration }
            }
            if (op === 'service' && args.demo && args.path === 'd/' + registration + '/wipe') {
              data.sharing = 'closed'
              return {}
            }
            if (op === 'forget' && data.revoked) {
              data.forgotten = 'true'
              return
            }
            if (op === 'ios_active') {
              data.checked = 'true'
              return data.active === 'true'
            }
            if (op === 'open_docs') {
              data.opened = 'docs'
              return
            }
            data.unexpected = op
            throw Error('Unsupported in the read-only iOS fixture')
          },
        },
      })
    },
    { ducks, language, paired, mac, guest },
  )
  await page.goto('/app?route=' + encodeURIComponent(route))
  if (mac) return expect(page.locator('.console.mac')).toBeVisible()
  await expect(page.locator('.console.ios')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', language)
  await expect(page.locator('.desktop-sidebar, .console-header, .sticky-head')).toHaveCount(0)
}

const switchTo = async (page: Page, skin: string) => {
  await click(page, 'Menu')
  await page.locator(`.ios-ducks [data-duck="${skin}"]`).click()
  await expect(page.locator('#ios-drawer')).toBeHidden()
}

const layout = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await expect(page.getByRole('tab')).toHaveCount(4)
  await expect(page.getByRole('tab', { selected: true })).toHaveCount(1)
  await expect
    .poll(() =>
      page.getByRole('tab').evaluateAll((items) =>
        items.every((el) => {
          const r = el.getBoundingClientRect()
          return (
            r.width >= 44 &&
            r.height >= 44 &&
            r.bottom <= innerHeight &&
            r.top > innerHeight - 120 &&
            r.x >= 0 &&
            r.right <= innerWidth &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
        }),
      ),
    )
    .toBe(true)
  await expect
    .poll(() =>
      page
        .locator('.ios-scroll, .ios-header, .ios-tabs')
        .evaluateAll((items) => items.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    )
    .toBe(true)
  await pageSize(page)
}

for (const mac of [false, true])
  test(`${mac ? 'macOS' : 'iOS'} peer pairing opens Control and can issue the same code type`, async ({
    page,
  }) => {
    await page.setViewportSize(mac ? { width: 1280, height: 800 } : { width: 390, height: 844 })
    await ios(page, { mac, route: '/app/add' })
    await dialog(page)
      .getByRole('button', { name: /Pair with a code/ })
      .click()
    await expect(dialog(page)).toContainText('AA11BB22CC33DD44')
    await page.getByLabel('Pairing code').fill('000')
    await expect(buttons(page, 'Fingerprint matches · pair')).toBeDisabled()
    await page.getByLabel('Pairing code').fill('00000000')
    await click(page, 'Fingerprint matches · pair')
    await expect(page.locator('html')).toHaveAttribute('data-paired', 'true')
    await expect(dialog(page)).toHaveCount(0)
    const saved = await page.evaluate(() => localStorage.getItem('farm.devices.1') || '')
    expect(JSON.parse(saved).profiles).toMatchObject([{ level: 'operator' }])
    expect(saved).not.toContain('AA11BB22CC33DD44')
    await expect(page.getByRole('tab', { selected: true })).toHaveText('Control')
    await expect(page.locator('.pilot-pad')).toBeVisible()
    if (!mac) await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /.+/)
    await tab(page, 'Device settings')
    if (!mac) await page.getByRole('button', { name: /Pair a device/ }).click()
    await click(page, 'Generate pairing code')
    await expect(page.locator('.invitation-code output')).toHaveText('11111111')
    await expect(buttons(page, 'Create view-only link')).toHaveCount(0)
  })

test('iOS empty farm, pairing picker, swipe, focus and sidebar destinations', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await ios(page)
  await expect(page.getByRole('tab')).toHaveCount(0)
  await click(page, 'Add duck')
  await expect(dialog(page)).not.toContainText(/invitation|view-only/i)
  await expect(dialog(page).getByRole('button', { name: /Pair with a code/ })).toBeVisible()
  await expect(dialog(page).getByRole('button', { name: /Connect nearby/ })).toBeVisible()
  await close(page)

  const drag = async (x: number, end: number) => {
    await page.mouse.move(x, 220)
    await page.mouse.down()
    await page.mouse.move(end, 230, { steps: 10 })
    await page.mouse.up()
  }
  const drawer = page.locator('#ios-drawer')
  await drag(10, 32)
  await expect(drawer).toBeHidden()
  await drag(10, 210)
  await expect(drawer).toBeVisible()
  await expect(buttons(page, 'Close sidebar')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(buttons(page, 'App settings')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(buttons(page, 'Menu')).toBeFocused()
  await click(page, 'Menu')
  await drag(275, 44)
  await expect(drawer).toBeHidden()
  await click(page, 'Menu')
  await page.mouse.click(352, 240)
  await expect(drawer).toBeHidden()
  await click(page, 'Menu')
  await click(page, 'App settings')
  await expect(dialog(page)).toContainText('About this terminal')
  await close(page)
  await expect(drawer).toBeVisible()
  await drawer.getByRole('link', { name: 'Docs' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-opened', 'docs')
  await expect(drawer).toBeHidden()
  await click(page, 'Try simulation')
  await expect(buttons(page, 'Take control')).toBeVisible()
  await click(page, 'Exit simulation')
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(buttons(page, 'Add duck')).toBeVisible()
})

test('iOS finishes an edge drag even when the keyboard redirects the release outside the drawer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await ios(page, { paired: 2 })
  await tab(page, 'Logs')
  await page.getByRole('searchbox').fill('missingevent')
  await click(page, 'Clear filters')
  const drawer = page.locator('#ios-drawer')
  const overlay = page.locator('.ios-overlay')
  for (const end of ['pointercancel', 'touchcancel', 'pointerup', 'touchend']) {
    await page.locator('.ios-edge').evaluate((edge, end) => {
      const pointer = (type: string, clientX: number) =>
        new PointerEvent(type, {
          pointerId: 42,
          pointerType: 'touch',
          isPrimary: true,
          clientX,
          clientY: 280,
          bubbles: true,
        })
      edge.dispatchEvent(pointer('pointerdown', 10))
      edge.dispatchEvent(pointer('pointermove', 245))
      if (!edge.closest('.pulling')) throw Error('Edge drag did not start')
      const release = end.startsWith('touch')
        ? Object.assign(new Event(end, { bubbles: true }), { touches: [] })
        : pointer(end, 245)
      document.body.dispatchEvent(release)
    }, end)
    await expect(overlay).not.toHaveClass(/pulling/)
    if (end.endsWith('cancel')) {
      await expect(drawer).toBeHidden()
    } else {
      await expect(drawer).toBeVisible()
      await click(page, 'Close sidebar')
    }
  }
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Logs')
})

test('iPad floating windows accept inboard swipes without blocking taps or vertical gestures', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 947 })
  await ios(page, { paired: 2 })
  await tab(page, 'Logs')
  const drawer = page.locator('#ios-drawer')
  const drag = async (x: number, y: number, endX: number, endY: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(endX, endY, { steps: 12 })
    await page.mouse.up()
  }
  // A full-screen phone of the same width only accepts a real edge swipe.
  await drag(44, 455, 250, 455)
  await expect(drawer).toBeHidden()
  await page.evaluate(() => {
    Object.defineProperties(screen, { width: { value: 744 }, height: { value: 1133 } })
  })
  await drag(44, 455, 55, 255)
  await expect(drawer).toBeHidden()
  await drag(80, 455, 250, 455)
  await expect(drawer).toBeHidden()
  const search = page.getByRole('searchbox')
  await search.fill('event')
  const box = await search.boundingBox()
  if (!box) throw Error('Missing search field')
  await drag(55, box.y + box.height / 2, 250, box.y + box.height / 2)
  await expect(drawer).toBeHidden()
  await expect(search).toHaveValue('event')
  for (const start of [36, 44, 56]) {
    await drag(start, 455, 250, 455)
    await expect(drawer).toBeVisible()
    await drag(250, 455, 40, 455)
    await expect(drawer).toBeHidden()
  }
  await tab(page, 'Health')
  const row = page.getByRole('button', { name: /Joint signals/ })
  await row.click({ position: { x: 26, y: 22 } })
  await expect(dialog(page)).toBeVisible()
  await expect(drawer).toBeHidden()
})

test('iOS paired views stay read-only, filters and scroll follow the duck across farms', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await ios(page, { paired: 2 })
  const scroll = page.locator('.ios-scroll')
  const selected = page.getByRole('tab', { selected: true })
  await expect(selected).toHaveText('Health')
  await expect(page.locator('.ios-summary')).toContainText('7.7')
  await tab(page, 'Control')
  await expect(page.locator('.ios-readonly')).toContainText('Hardware · read only')
  await expect(page.locator('.ios-readonly .control-access')).toHaveCount(0)
  await expect(page.locator('.cockpit, .stick, .stop')).toHaveCount(0)
  for (const key of ['Take control', 'Release', 'Stop', 'Chorus', 'Prepare', 'Torque off'])
    await expect(buttons(page, key)).toHaveCount(0)
  await click(page, 'Video')
  await click(page, '3D pose')
  await tab(page, 'Logs')
  const query = page.getByRole('searchbox')
  await query.fill('pip')
  await page.getByLabel('Event source').selectOption('bridge')
  await page.getByLabel('Log level').selectOption('info')
  await expect(page.locator('.log-line')).toHaveCount(30)
  await scroll.evaluate((el) => {
    el.scrollTop = 350
  })
  await expect(scroll).toHaveJSProperty('scrollTop', 350)
  await tab(page, 'Health')
  await expect(scroll).toHaveJSProperty('scrollTop', 0)
  await tab(page, 'Logs')
  await expect(scroll).toHaveJSProperty('scrollTop', 350)
  await switchTo(page, 'echo')
  await expect(selected).toHaveText('Logs')
  await expect(query).toHaveValue('')
  await expect(page.getByLabel('Event source')).toHaveValue('All sources')
  await expect(scroll).toHaveJSProperty('scrollTop', 0)
  await expect(page.locator('.log-line').first()).toContainText('echo event')
  await tab(page, 'Health')
  await expect(page.locator('.ios-summary')).toContainText('Stale feedback')
  await expect(page.locator('.ios-summary')).not.toContainText('8.3')
  await switchTo(page, 'pip')
  await tab(page, 'Logs')
  await expect(query).toHaveValue('pip')
  await expect(page.getByLabel('Log level')).toHaveValue('info')
  await expect(scroll).toHaveJSProperty('scrollTop', 350)
  await click(page, 'Menu')
  await click(page, 'Simulation controls')
  await expect(buttons(page, 'Take control')).toBeVisible()
  await tab(page, 'Logs')
  await expect(query).toHaveValue('')
  await click(page, 'Exit simulation')
  await expect(selected).toHaveText('Logs')
  await expect(query).toHaveValue('pip')
  await expect(scroll).toHaveJSProperty('scrollTop', 350)
  await tab(page, 'Logs')
  await expect(scroll).toHaveJSProperty('scrollTop', 0)
  await query.fill('not an event')
  await click(page, 'Clear filters')
  await expect(query).toHaveValue('')
  await expect(page.getByLabel('Event source')).toHaveValue('All sources')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /./)
})

test('iPad wide and narrow windows keep the selected duck, tab and joint details', async ({ page }) => {
  await page.setViewportSize({ width: 1032, height: 1376 })
  await ios(page, { paired: 2, language: 'zh-Hans' })
  await expect(page.getByRole('tab')).toHaveText(['控制', '健康', '日志', '设备设置'])
  await expect(page.locator('.ios-summary')).toContainText('7.7')
  for (const [width, height] of [
    [744, 1133],
    [1133, 744],
    [1376, 1032],
    [1024, 768],
    [820, 1180],
  ]) {
    await layout(page, width, height)
    await expect(page.locator('.ios-joint:visible')).toHaveCount(15)
    await expect(page.locator('.ios-joint').last()).toBeInViewport({ ratio: 0.99 })
    await expect(page.locator('.ios-health > div').last()).toHaveCSS('display', 'block')
    const positions = await page
      .locator('.ios-health > div')
      .evaluateAll((items) => items.map((el) => el.getBoundingClientRect().top))
    expect(positions[0]).toEqual(positions[1])
  }
  await click(page, '查看详情')
  await expect(dialog(page).locator('tbody tr')).toHaveCount(15)
  await page.setViewportSize({ width: 504, height: 1024 })
  await expect(dialog(page)).toBeVisible()
  await dialog(page).locator('header button').last().click()
  await expect(page.locator('.ios-joint:visible')).toHaveCount(0)
  await expect(page.locator('.ios-summary')).toContainText('7.7')
  await tab(page, '日志')
  await layout(page, 375, 667)
  const query = page.getByRole('searchbox')
  await query.fill('无匹配记录')
  await query.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(query).toBeFocused()
  const clear = buttons(page, '清除筛选')
  const bounds = await clear.boundingBox()
  if (!bounds) throw Error('Missing clear button')
  expect(bounds.height).toBeGreaterThanOrEqual(44)
  expect(bounds.y + bounds.height).toBeLessThan(330)
  await query.press('Enter')
  await expect(query).not.toBeFocused()
  await clear.click()
  await expect(query).toHaveValue('')
  // The visual viewport can shrink before WKWebView finishes rotating the
  // enclosing frame. Preserve this ordering without depending on animation timing.
  await layout(page, 440, 956)
  await query.focus()
  const bottom = await page.locator('.ios-frame').evaluate((frame) => {
    const viewport = window.visualViewport
    const tabs = frame.querySelector('.ios-tabs')
    if (!viewport || !tabs) throw Error('Missing visual viewport or tab bar')
    Object.defineProperty(viewport, 'height', { configurable: true, value: 400 })
    try {
      viewport.dispatchEvent(new Event('resize'))
      frame.style.height = '440px'
      return tabs.getBoundingClientRect().bottom
    } finally {
      frame.style.removeProperty('height')
      Reflect.deleteProperty(viewport, 'height')
      viewport.dispatchEvent(new Event('resize'))
    }
  })
  expect(bottom).toBeLessThanOrEqual(440)
  await layout(page, 956, 440)
  await query.fill('pip')
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [430, 932],
    [667, 375],
    [932, 430],
    [1032, 1376],
  ]) {
    await layout(page, width, height)
    await expect(page.getByRole('tab', { selected: true })).toHaveText('日志')
    await expect(page.getByRole('searchbox')).toHaveValue('pip')
    await expect(page.locator('.log-line').first()).toContainText('pip event')
    for (const select of await page.getByRole('combobox').all()) {
      const box = await select.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(110)
      expect(box?.height).toBeGreaterThanOrEqual(44)
    }
  }
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { selected: true }).press('ArrowRight')
  await expect(page.getByRole('tab', { selected: true })).toHaveText('设备设置')
  await expect(page.locator('.ios-settings .ios-profile')).toContainText('Same name')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /./)
})

test('iOS scrolling roster keeps the current duck and footer accessible, including in landscape', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await ios(page, { paired: 12 })
  await page.locator('.ios-selected').click()
  const list = page.locator('.ios-ducks')
  await expect(list.locator('button')).toHaveCount(12)
  await list.locator('button').last().click()
  await expect(page.locator('.ios-selected')).toContainText('Long nickname')
  await layout(page, 667, 375)
  await click(page, 'Menu')
  await expect(list.locator('[aria-pressed=true]')).toBeInViewport({ ratio: 0.98 })
  await expect(buttons(page, 'Add duck')).toBeInViewport({ ratio: 0.99 })
  await expect(buttons(page, 'App settings')).toBeInViewport({ ratio: 0.99 })
  await expect(page.getByRole('link', { name: 'Docs' })).toBeInViewport({ ratio: 0.99 })
  await expect(list).toHaveJSProperty(
    'scrollTop',
    await list.evaluate((el) => el.scrollHeight - el.clientHeight),
  )
  await click(page, 'Close sidebar')
  await tab(page, 'Device settings')
  await layout(page, 320, 568)
  await page.locator('.ios-settings .ios-row').first().click()
  await expect(page.getByLabel('Duck name')).toHaveValue('Long nickname on this device')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /./)
})

test('iOS simulated add, rename, discard, offline recovery and remove preserve the paired farm', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await ios(page, { route: '/app/demo', paired: 1 })
  await click(page, 'Menu')
  await click(page, 'Add simulated duck')
  await dialog(page)
    .getByRole('button', { name: /Create a simulated duck/ })
    .click()
  await page.getByLabel('Duck name').fill('Scout')
  await click(page, 'Add to my farm')
  await expect(page.locator('.ios-selected')).toContainText('Scout')
  await tab(page, 'Device settings')
  const nickname = page.locator('.ios-row').first()
  await nickname.click()
  await page.getByLabel('Duck name').fill('Sunlight')
  await close(page)
  await click(page, 'Keep editing')
  await expect(page.getByLabel('Duck name')).toHaveValue('Sunlight')
  await close(page)
  await click(page, 'Discard changes')
  await expect(nickname).toContainText('Scout')
  await nickname.click()
  await page.getByLabel('Duck name').fill('Sunlight')
  await click(page, 'Save name')
  await expect(page.locator('.ios-selected')).toContainText('Sunlight')
  await click(page, 'Remove from this device')
  await expect(dialog(page)).toHaveAccessibleName('Remove Sunlight?')
  await click(page, 'Confirm removal')
  await expect(page.locator('.ios-ducks button')).toHaveCount(3)
  await page.locator('.ios-ducks [data-duck=dot]').click()
  await expect(page.locator('.ios-waiting')).toContainText('Dot is offline')
  await click(page, 'Bring online')
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await click(page, 'Exit simulation')
  await expect(page.locator('.ios-selected')).toContainText('Same name')
  await expect(page.locator('.ios-summary')).toContainText('7.7')
})

test('iOS stages each simulated pose before joining and keeps both canvases through chorus start', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await ios(page, { route: '/app/demo' })
  await click(page, 'Chorus')
  const sheet = dialog(page)
  const previews = sheet.locator('.member .pose canvas')
  await expect(previews).toHaveCount(0)
  await sheet.getByRole('checkbox').first().check()
  for (const [i, name] of ['Pip', 'Echo'].entries()) {
    await click(sheet, 'Torque off ' + name)
    await click(sheet, 'Prepare ' + name)
    await expect(previews).toHaveCount(i + 1)
    await expect(sheet.locator('.member .pose[data-renderer="loading"]')).toHaveCount(0)
  }
  const prepared = await previews.elementHandles()
  await click(sheet, 'Start chorus')
  await expect(sheet.getByText(/^Singing/)).toHaveCount(2)
  for (const canvas of prepared) expect(await canvas.evaluate((el) => el.isConnected)).toBe(true)
  await click(sheet, 'Stop all')
  await expect(sheet).toContainText('All participating ducks stopped.')
  await expect(buttons(sheet, 'Start chorus')).toBeDisabled()
})

test('iOS releases simulation on navigation, rotation, menu and interrupted foreground transitions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await ios(page, { route: '/app/demo' })
  await click(page, 'Take control')
  await dialog(page).getByRole('checkbox').check()
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(dialog(page)).toBeHidden()
  await zero(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await click(page, 'Take control')
  await dialog(page).getByRole('checkbox').check()
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await expect(dialog(page)).toBeHidden()
  await take(page)
  await expect(page.locator('.ios-edge')).toHaveCount(0)
  await click(page, 'Menu')
  await zero(page)
  await click(page, 'Close sidebar')
  await take(page)
  await tab(page, 'Health')
  await zero(page)
  await expect.poll(async () => (await read(page)).watching).toBe(0)
  await tab(page, 'Control')
  await take(page)
  await layout(page, 844, 390)
  await zero(page)
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await take(page)
  await page.evaluate(() => window.dispatchEvent(new Event('farm-suspend')))
  await zero(page)
  await expect.poll(async () => (await read(page)).watching).toBe(0)
  await page.keyboard.press('Tab')
  await expect(page.locator('html')).toHaveAttribute('data-checked', 'true')
  await expect.poll(async () => (await read(page)).watching).toBe(0)
  await page.evaluate(() => {
    document.documentElement.dataset.active = 'true'
  })
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await read(page)).watching).toBe(1)
  await zero(page)
  await take(page)
  await click(page, 'Stop')
  await zero(page)
  await switchTo(page, 'echo')
  await expect(buttons(page, 'Take control')).toBeEnabled()
  await zero(page, 'echo')
})

test('iOS invitation links are consumed only by the intended farm', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await ios(page)
  await page.goto('/app?route=/app/add#ticket=' + 'a'.repeat(64))
  await expect(dialog(page)).not.toContainText('Private link received')
  await expect(dialog(page)).toContainText('Pair with a code')
  await expect(page).not.toHaveURL(/#ticket/)
  await close(page)
  await click(page, 'Add duck')
  await click(page, 'Use a demo code')
  await expect(dialog(page)).toContainText('Simulated invitation')
  await expect(page.getByLabel('Pairing code')).toHaveValue('')
  await expect(dialog(page)).not.toContainText('Private link received')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /./)

  // A manual demo-code entry after dismissing a sandbox link must be empty.
  await page.goto('/app?route=/app/add#sandbox=' + 'b'.repeat(64))
  await expect(dialog(page)).toContainText('Private link received')
  await expect(page).not.toHaveURL(/#sandbox/)
  await close(page)
  await click(page, 'Add duck')
  await click(page, 'Use a demo code')
  await expect(dialog(page)).toContainText('Simulated invitation')
  await expect(dialog(page)).not.toContainText('Private link received')
  await expect(page.getByLabel('Pairing code')).toHaveValue('')
  // Previewing a demo invitation must not create an empty sandbox.
  await close(page)
  await click(page, 'Try simulation')
  await expect(buttons(page, 'Take control')).toBeVisible()
})

test('macOS discards old hardware links without looking up an invitation', async ({ page }) => {
  await ios(page, { mac: true })
  await page.goto('/app?route=/app/add#ticket=' + 'b'.repeat(64))
  await expect(page).not.toHaveURL(/#ticket/)
  await expect(dialog(page)).toContainText('Pair with a code')
  await expect(dialog(page)).not.toContainText(/invitation|view-only/i)
  await expect(buttons(page, 'Request access')).toHaveCount(0)
})

test('iOS leaving a pending sandbox registration cannot reopen the old farm', async ({ page }) => {
  await ios(page, { route: '/app/demo' })
  await tab(page, 'Device settings')
  await page.getByRole('button', { name: /Pairing & access/ }).click()
  await click(page, 'Generate pairing code')
  await expect(page.locator('html')).toHaveAttribute('data-sharing', 'pending')
  await close(page)
  await click(page, 'Exit simulation')
  await click(page, 'Try simulation')
  await switchTo(page, 'echo')
  await page.evaluate(() => {
    document.dispatchEvent(new Event('finish-registration'))
  })
  await expect(page.locator('html')).toHaveAttribute('data-sharing', 'closed')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /./)
  // Reopen through the browser fixture. Only the native bundle serves /index.html.
  await page.goto('/app?route=/app/demo')
  await expect(page.locator('.ios-selected')).toContainText('Echo')
  await expect(buttons(page, 'Take control')).toBeEnabled()
})

test('iOS retains an existing guest without promoting it and closes the sheet on revocation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await ios(page, { paired: 1, guest: true })
  await expect(page.locator('.ios-summary')).toContainText('7.7')
  // A stale desktop enrollment must not promote an invitation guest.
  await tab(page, 'Control')
  await expect(page.locator('.ios-readonly')).toContainText('Hardware · read only')
  await expect(page.locator('.cockpit, .stick, .stop')).toHaveCount(0)
  await expect(buttons(page, 'Take control')).toHaveCount(0)
  await tab(page, 'Device settings')
  await expect(page.locator('.ios-settings .ios-profile')).toContainText('Guest')
  await expect(buttons(page, 'Upgrade or manage Bridge')).toHaveCount(0)
  await page.locator('.ios-settings .ios-row').first().click()
  await page.getByLabel('Duck name').fill('Unsaved')
  await page.evaluate(() => {
    document.documentElement.dataset.revoked = 'pip'
  })
  await expect(dialog(page)).toBeHidden()
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(buttons(page, 'Add duck')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-forgotten', 'true')
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /./)
})

test('iPad resizing cancels a held simulated stick until a new press', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await ios(page, { route: '/app/demo' })
  await expect(page.locator('.ios-sticks')).toBeVisible()
  for (const [width, height] of [
    [1376, 1032],
    [1133, 744],
    [744, 1133],
    [768, 1024],
    [1032, 1376],
    [820, 1180],
  ]) {
    await layout(page, width, height)
    const heading = await page.locator('.ios-heading').boundingBox()
    for (const group of ['.machine', '.quick']) {
      const box = await page.locator(group).boundingBox()
      expect(box?.width).toEqual(heading?.width)
      expect(box?.x).toEqual(heading?.x)
    }
    const screen = await page.locator('.ios-monitor').boundingBox()
    const inputs = await page.locator('.ios-inputs').boundingBox()
    if (!screen || !inputs) throw Error('Missing tablet controls')
    if (height > width) {
      expect(screen.width).toEqual(heading?.width)
      expect(inputs.y).toBeGreaterThanOrEqual(screen.y + screen.height - 1)
    } else {
      expect(inputs.x).toBeGreaterThanOrEqual(screen.x + screen.width - 1)
    }
    await expect(buttons(page, 'Simulator lab')).toBeInViewport({ ratio: 0.99 })
  }
  await click(page, 'Full view')
  await layout(page, 820, 1180)
  const preview = await page.locator('.primary-monitor').boundingBox()
  expect(preview?.x).toBe(0)
  expect(preview?.width).toBe(820)
  await expect(buttons(page, 'Take control')).toBeInViewport({ ratio: 1 })
  await click(page, 'Exit full view')
  await take(page)
  const move = page.locator('[data-stick=move]')
  const box = await move.boundingBox()
  if (!box) throw Error('Missing compact joystick')
  const x = box.x + box.width / 2
  const y = box.y + box.height * 0.15
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect.poll(async () => (await read(page)).vel.y).toBeGreaterThan(0)
  await page.setViewportSize({ width: 500, height: 900 })
  await expect.poll(async () => (await read(page)).vel.y).toBe(0)
  await page.mouse.move(90, 420)
  await page.mouse.up()
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Control')
  await expect(page.locator('#ios-drawer')).toBeHidden()
  await expect(buttons(page, 'Release')).toBeEnabled()
  await click(page, 'Full gamepad')
  await expect(page.getByRole('region', { name: 'Virtual gamepad' })).toBeVisible()
  await expect(page.locator('.sim-pad [data-stick]')).toHaveCount(2)
  await layout(page, 744, 1133)
  await click(page, 'Compact joysticks')
  await expect(page.locator('.ios-sticks [data-stick]')).toHaveCount(2)
  await click(page, 'Release')
  await zero(page)
  await expect(page.locator('html')).not.toHaveAttribute('data-unexpected', /./)
})
