import { chromium, webkit, type Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
const ios = process.argv.includes('--ios')
const origin = process.env.FARM_ORIGIN || (ios ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:8787')
const stage = ios
  ? 'ios'
  : origin.startsWith('http:')
    ? 'local'
    : origin === 'https://microduckfarm.dev'
      ? 'production'
      : 'preview'
export type Audit = {
  engine: string
  width: number
  height?: number
  theme?: string
  view: string
  checks: number
  failures: { id: string; count: number }[]
  errors: string[]
}
const summary: Audit[] = []
const includeWebKit = ios || process.argv.includes('--both')
type Screen = [width: number, height: number, theme?: 'light' | 'dark']
const screens: Screen[] = ios
  ? [
      [320, 568],
      [375, 667],
      [667, 375],
      [402, 874],
      [744, 1133],
      [1133, 744],
      [1032, 1376],
      [1376, 1032],
    ].flatMap(([width, height]) =>
      (['light', 'dark'] as const).map((theme): Screen => [width, height, theme]),
    )
  : [
      [1440, 900],
      [390, 844],
    ]

async function auditIOS(page: Page, audit: (view: string) => Promise<void>) {
  // Exercise the iOS shell with its local simulated farm. Never attach a
  // native transport or create a pairing while auditing the layout.
  await page.addInitScript(() => {
    Object.assign(window, {
      __FARM_MOBILE__: true,
      __FARM_IOS__: true,
      __TAURI_INTERNALS__: {
        invoke: async () => {
          throw Error('No native bridge in the accessibility test')
        },
      },
    })
  })
  await page.goto(origin + '/app')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click()
  await button('体验模拟控制').waitFor()
  await audit('welcome')
  await button('体验模拟控制').click()
  await button('接管控制').waitFor()
  await audit('control')
  await tab('健康')
  await audit('health')
  await page.getByRole('button', { name: /关节信号/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('tbody tr').first().waitFor()
  await audit('joints')
  await dialog.locator('header button').last().click()
  await tab('日志')
  await audit('logs')
  await page.getByRole('searchbox').fill('无匹配记录')
  await audit('empty-search')
  await button('清除筛选').click()
  await button('菜单').click()
  await audit('drawer')
  await page.locator('button[data-duck="echo"]').click()
  await tab('设备设置')
  await audit('device-settings')
  await button('菜单').click()
  await button('应用设置').click()
  await dialog.waitFor()
  await audit('app-settings')
  await dialog.locator('header button').last().click()
  await page.locator('button[data-duck="dot"]').click()
  await tab('健康')
  await page.locator('.ios-waiting').waitFor()
  await audit('offline')
}

for (const engine of includeWebKit ? [chromium, webkit] : [chromium]) {
  const executablePath = existsSync(engine.executablePath())
    ? engine.executablePath()
    : engine === webkit
      ? resolve('.work/webkit/pw_run.sh')
      : undefined
  const browser = await engine.launch({ executablePath })
  try {
    for (const [width, height, theme] of screens) {
      const context = await browser.newContext({
        locale: ios ? 'zh-CN' : 'en-US',
        ...(ios && { isMobile: true, hasTouch: true, colorScheme: theme }),
        viewport: { width, height },
        reducedMotion: 'reduce',
      })
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.name))
      const audit = async (view: string) => {
        await page.evaluate(() => document.fonts.ready.then(() => null))
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze()
        const failures = results.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          count: v.nodes.length,
          nodes: v.nodes.slice(0, 5).map((n) => [n.target.join(' '), n.failureSummary]),
        }))
        summary.push({
          engine: engine.name(),
          width,
          ...(ios && { height, theme }),
          view,
          checks: results.passes.length,
          failures,
          errors: [...errors],
        })
        console.log(
          engine.name(),
          width,
          view,
          failures.map((f) => f.id + ' ' + f.count).join(', ') || 'ok',
        )
        writeFileSync('docs/evidence/axe-' + stage + '.json', JSON.stringify(summary, null, 2))
      }
      if (ios) {
        await auditIOS(page, audit)
        await context.close()
        continue
      }
      for (const route of ['/', '/docs', '/app', '/app/add', '/app/settings', '/app/demo']) {
        await page.goto(origin + route)
        await page.locator('h1').waitFor()
        if (route === '/') {
          await page.locator('.hero').getByRole('link', { name: 'Try the demo', exact: true }).click()
          await page.locator('.game-panel').waitFor()
        }
        if (route === '/app/demo') await page.locator('.desktop-identity').waitFor()
        await audit(route)
      }
      for (const name of ['Health', 'Logs', 'Device settings', 'Control']) {
        if (await page.locator('.desktop-menu').isVisible()) await page.locator('.desktop-menu').click()
        await page.getByRole('tab', { name, exact: true }).click()
        await audit(name)
      }
      await page.getByRole('button', { name: 'Take control', exact: true }).click()
      await audit('safety')
      await page.goto(origin + '/#share')
      await audit('Simulated handoff')
      await page.locator('#share a[href="#faq-4"]').click()
      await page.locator('#faq-4[open]').waitFor()
      await audit('Sharing FAQ')
      await page.locator('#start a[href="#compatibility"]').click()
      await audit('Hardware compatibility')
      await page.locator('.mission.football').click()
      const box = page.getByRole('dialog')
      await box.waitFor()
      await audit('Soccer setup')
      await box.getByRole('checkbox').check()
      await box.getByRole('button', { name: /Take control of/ }).click()
      await box.getByRole('button', { name: 'Start auto soccer' }).click()
      await page.locator('.pitch[data-shot="goal"]').waitFor({ timeout: 15000 })
      await audit('Soccer pitch')
      await page.getByRole('button', { name: 'Stop', exact: true }).click()
      await page.locator('.pitch').waitFor({ state: 'hidden' })
      await context.close()
    }
  } finally {
    await browser.close()
  }
}
assert.ok(
  summary.every((m) => !m.failures.length && !m.errors.length),
  'Review the axe report in docs/evidence',
)
