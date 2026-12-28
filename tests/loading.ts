/** Real cold-context page timings, default motion, with no access to device credentials. */
import { chromium, webkit, expect, type Browser } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
const stage =
  origin === 'https://microduckfarm.dev'
    ? 'production'
    : origin === 'https://preview.microduckfarm.dev'
      ? 'preview'
      : 'local'
if (stage === 'local') assert.match(origin, /^http:\/\/127[.]0[.]0[.]1:\d+$/)
type Timing = { shift: number | null; largestPaint: number | null }
type LayoutShift = PerformanceEntry & { hadRecentInput: boolean; value: number }
declare global {
  interface Window {
    coldTiming: Timing
  }
}
export type Measurement = {
  engine: string
  width: number
  height: number
  path: string
  readyMs: number
  demoOpenMs?: number
  renderer?: string | null
  layoutShiftSum: number | null
  overflowPx: number
  observedBytes: number | null
  ttfbMs: number | null
  firstContentMs: number | null
  largestContentMs: number | null
}
const metrics: {
  started: string
  ended?: string
  stage: string
  origin: string
  coldContexts: boolean
  motion: string
  measurements: Measurement[]
  complete: boolean
} = {
  started: new Date().toISOString(),
  stage,
  origin,
  coldContexts: true,
  motion: 'no-preference',
  measurements: [],
  complete: false,
}
function save() {
  writeFileSync('docs/evidence/loading-' + stage + '.json', JSON.stringify(metrics, null, 2) + '\n')
}
function observe() {
  const types = PerformanceObserver.supportedEntryTypes
  const samples: Timing = { shift: types.includes('layout-shift') ? 0 : null, largestPaint: null }
  window.coldTiming = samples
  if (types.includes('layout-shift')) {
    new PerformanceObserver((list) => {
      for (const item of list.getEntries() as LayoutShift[])
        if (samples.shift !== null && !item.hadRecentInput) samples.shift += item.value
    }).observe({ type: 'layout-shift', buffered: true })
  }
  if (types.includes('largest-contentful-paint')) {
    new PerformanceObserver((list) => {
      for (const item of list.getEntries()) samples.largestPaint = Math.round(item.startTime)
    }).observe({ type: 'largest-contentful-paint', buffered: true })
  }
}
async function measure(browser: Browser, engine: string, width: number, height: number, path: string) {
  const page = await browser.newPage({
    viewport: { width, height },
    locale: 'en-US',
    hasTouch: width < 1000,
    reducedMotion: 'no-preference',
  })
  const faults: (string | number)[] = []
  page.on('pageerror', (e) => faults.push(e.name))
  page.on('console', (c) => {
    if (c.type() === 'error') faults.push('console error')
  })
  page.on('request', (r) => {
    const target = new URL(r.url())
    if (/^https?:$/.test(target.protocol) && target.origin !== origin) faults.push('external request')
  })
  page.on('response', (r) => {
    if (r.status() >= 400) faults.push(r.status())
  })
  try {
    await page.addInitScript(observe)
    const response = await page.goto(origin + path, { waitUntil: 'domcontentloaded' })
    assert.equal(response?.status(), 200)
    const poster = page.locator('.hero-img').first()
    let renderer: string | null | undefined
    if (path === '/') {
      await expect(page.getByRole('heading', { name: 'Microduck Farm', level: 1 })).toHaveCount(1)
      await poster.evaluate((img) => (img as HTMLImageElement).decode())
      assert.ok(
        (await poster.evaluate((img) => (img as HTMLImageElement).currentSrc)).endsWith(
          width <= 720 ? 'bench-mobile.webp' : 'bench.webp',
        ),
      )
      await expect(
        page.locator('.hero').getByRole('link', { name: 'Try the demo', exact: true }),
      ).toBeInViewport({
        ratio: 0.95,
      })
    } else if (path === '/app/demo') {
      await expect(page.locator('.desktop-identity strong')).toHaveText('Pip', { timeout: 15000 })
      if (width === 390) await expect(page.locator('.health-head')).toBeVisible()
      else {
        await expect(page.getByRole('button', { name: 'Take control', exact: true })).toBeEnabled()
        await expect(page.locator('.pose')).toHaveAttribute('data-renderer', /ready|fallback/, {
          timeout: 15000,
        })
        renderer = await page.locator('.pose').getAttribute('data-renderer')
      }
    } else if (path === '/app') {
      await expect(page.locator('.empty-farm')).toBeVisible()
    } else {
      await expect(page.locator('.docs-body section')).toHaveCount(7)
    }
    const readyMs = await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return Math.round(performance.now())
    })
    await page.waitForLoadState('networkidle')
    const data = await page.evaluate(() => {
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
      const resources = [
        navigation,
        ...(performance.getEntriesByType('resource') as PerformanceResourceTiming[]),
      ]
      const format = (x: number) => (x ? Math.round(x) : null)
      const s = window.coldTiming
      return {
        protocol: navigation.nextHopProtocol || null,
        ttfbMs: format(navigation.responseStart),
        dclMs: format(navigation.domContentLoadedEventEnd),
        loadMs: format(navigation.loadEventEnd),
        firstContentMs: format(performance.getEntriesByName('first-contentful-paint')[0]?.startTime),
        largestContentMs: s.largestPaint,
        layoutShiftSum: s.shift == null ? null : Math.round(s.shift * 100000) / 100000,
        observedBytes: resources.reduce((n, r) => n + (r.transferSize || 0), 0) || null,
        observations: resources.length,
        overflowPx: Math.max(
          0,
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      }
    })
    assert.equal(data.overflowPx, 0)
    const row: Measurement = { engine, width, height, path, readyMs, ...data, renderer }
    if (path === '/') {
      const start = await page.evaluate(() => performance.now())
      await page.locator('.hero').getByRole('link', { name: 'Try the demo', exact: true }).click()
      await expect(page.locator('.game-panel')).toBeInViewport()
      await expect(page.locator('.pose')).toHaveAttribute('data-renderer', /ready|fallback/, {
        timeout: 15000,
      })
      await expect(page.getByRole('button', { name: 'Take control', exact: true })).toBeEnabled()
      row.demoOpenMs = Math.round((await page.evaluate(() => performance.now())) - start)
      row.renderer = await page.locator('.pose').getAttribute('data-renderer')
    }
    assert.deepEqual(faults, [])
    metrics.measurements.push(row)
    console.log(engine, width, path, readyMs, data.layoutShiftSum, row.renderer)
    save()
  } finally {
    await page.close()
  }
}
for (const [name, type] of Object.entries({ chromium, webkit })) {
  const executable = existsSync(type.executablePath())
  const browser = await type.launch(
    executable
      ? {}
      : name === 'webkit'
        ? { executablePath: resolve('.work/webkit/pw_run.sh') }
        : { channel: 'chrome' },
  )
  try {
    for (const [w, h] of [
      [390, 844],
      [844, 390],
      [768, 1024],
      [1440, 900],
      [1920, 1080],
    ]) {
      for (const path of ['/', '/app', '/app/demo', '/docs']) await measure(browser, name, w, h, path)
    }
  } finally {
    await browser.close()
  }
}
metrics.ended = new Date().toISOString()
metrics.complete = metrics.measurements.length === 40
save()
