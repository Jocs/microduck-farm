import { test, expect, click, take, zero, shot, read, buttons } from './helpers'

test('keyboard, lazy 3D, offscreen release, no WebGL and reduced motion', async ({
  page,
  browserName,
}, info) => {
  const requests: string[] = []
  page.on('request', (r) => requests.push(new URL(r.url()).pathname))
  await page.addInitScript(() => {
    // Fast anchor jumps can deliver an offscreen and onscreen sample together.
    // Queue the older observation first and keep the browser's actual sample last.
    const Observer = window.IntersectionObserver
    window.IntersectionObserver = class extends Observer {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, observer) => {
          const last = entries[entries.length - 1]
          if (last?.target.matches('.pose, #demo')) {
            const earlier = { target: last.target, isIntersecting: !last.isIntersecting }
            callback([earlier as IntersectionObserverEntry, ...entries], observer)
          } else callback(entries, observer)
        }, options)
      }
    }
    const prototype = HTMLCanvasElement.prototype
    const original = prototype.getContext
    Object.defineProperty(prototype, 'getContext', {
      value: function (this: HTMLCanvasElement, t: string, ...options: unknown[]) {
        if (t.includes('webgl')) return null
        return Reflect.apply(original, this, [t, ...options])
      },
    })
  })
  await page.goto('/')
  await expect(page.locator('.hero-img')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(requests.some((x) => x.endsWith('.glb') || x.includes('/rig-'))).toBe(false)
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
  await expect(page.getByRole('link', { name: 'Skip to demo' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.pose')).toHaveAttribute('data-renderer', 'fallback', { timeout: 16000 })
  await expect(page.locator('.pose')).toContainText('Static pose')
  await click(page, 'Take control')
  await expect(page.locator('.game-caption')).toContainText('You have control')
  await page.locator('.game-views').focus()
  await page.keyboard.down('ArrowLeft')
  await expect.poll(async () => (await read(page)).vel.yaw).toBeLessThan(0)
  await page.keyboard.up('ArrowLeft')
  await expect.poll(async () => (await read(page)).vel.yaw).toBe(0)
  await shot(page, info, 'no-webgl')
  await page.locator('footer').scrollIntoViewIfNeeded()
  await zero(page)
  await page.locator('#demo').scrollIntoViewIfNeeded()
  await expect(buttons(page, 'Take control')).toBeEnabled()
})
test('poster decode failure preserves the robot, title and navigation', async ({ page }, info) => {
  // Successful HTTP response with corrupt image data exercises decode failure without hiding a network error.
  await page.route('**/media/workbench.webp', (route) =>
    route.fulfill({ status: 200, contentType: 'image/webp', body: 'invalid image fixture' }),
  )
  await page.goto('/')
  await expect(page.locator('.fallback-bench img')).toBeVisible()
  await expect
    .poll(() =>
      page.locator('.fallback-bench img').evaluate((el) => (el as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0)
  await expect(page.getByRole('heading', { name: 'Microduck Farm', level: 1 })).toBeVisible()
  await shot(page, info, 'no-poster')
  await page.locator('.hero').getByRole('link', { name: 'Try the demo', exact: true }).click()
  await click(page, 'Take control')
  await click(page, 'Stop')
  await zero(page)
})
test('11 touch controls in landscape, independent centering and system cancel', async ({
  browser,
  probe,
  browserName,
}, info) => {
  const page = await probe(browser, { width: 844, height: 390 })
  await page.goto('/app/demo')
  await take(page)
  const pos = async (name: string, dx: number, dy: number, id: number) => {
    const box = await page.locator('[data-stick="' + name + '"]').boundingBox()
    if (!box) throw new Error('Stick missing')
    return {
      x: Math.round(box.x + box.width * (0.5 + dx)),
      y: Math.round(box.y + box.height * (0.5 + dy)),
      id,
    }
  }
  const left = await pos('move', 0, -0.32, 1),
    right = await pos('look', 0.31, 0, 2)
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [left, right] })
    await expect.poll(async () => (await read(page)).vel.y).toBeGreaterThan(0)
    await expect.poll(async () => (await read(page)).vel.yaw).toBeGreaterThan(0)
    await shot(page, info, 'dual-touch')
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ ...left, x: left.x + 147 }, right],
    })
    await expect.poll(async () => (await read(page)).vel.y).toBe(0)
    expect((await read(page)).vel.yaw).toBeGreaterThan(0)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await expect.poll(async () => (await read(page)).vel.yaw).toBe(0)
    await cdp.detach()
  } else {
    await page.touchscreen.tap(left.x, left.y)
    await page.touchscreen.tap(right.x, right.y)
    await expect.poll(async () => Object.values((await read(page)).vel).every((n) => n === 0)).toBe(true)
  }
  await buttons(page, 'Stop').tap()
  await zero(page)
})
test('blocked storage keeps the demo usable and the real list empty', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Storage disabled for this origin', 'SecurityError')
      },
    })
  })
  await page.goto('/app/demo')
  await expect(page.getByText(/Storage unavailable/)).toBeVisible()
  await expect(page.locator('.desktop-link small')).toHaveText('3')
  await take(page)
  await click(page, 'Stop')
  await zero(page)
  await page.goto('/app')
  await expect(page.getByText(/Storage unavailable/)).toBeVisible()
  await expect(page.locator('.desktop-link small')).toHaveText('0')
})
