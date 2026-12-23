import { chromium, webkit } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
const stage = origin.startsWith('http:')
  ? 'local'
  : origin === 'https://microduckfarm.dev'
    ? 'production'
    : 'preview'
const summary = []
const includeWebKit = process.argv.includes('--both')
for (const engine of includeWebKit ? [chromium, webkit] : [chromium]) {
  const executablePath = existsSync(engine.executablePath())
    ? engine.executablePath()
    : engine === webkit
      ? resolve('.work/webkit/pw_run.sh')
      : undefined
  const browser = await engine.launch({ executablePath })
  try {
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      const context = await browser.newContext({
        locale: 'en-US',
        viewport: { width, height },
        reducedMotion: 'reduce',
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.name))
      const audit = async (view) => {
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
      for (const route of ['/', '/docs', '/app', '/app/add', '/app/settings', '/app/demo']) {
        await page.goto(origin + route)
        await page.locator('h1').waitFor()
        if (route === '/') {
          await page.getByRole('link', { name: 'Try the demo', exact: true }).click()
          await page.locator('.game-panel').waitFor()
        }
        if (route === '/app/demo') await page.locator('.detail-title').waitFor()
        await audit(route)
      }
      for (const name of ['Health', 'Logs', 'Device settings', 'Control']) {
        await page.getByRole('tab', { name, exact: true }).click()
        await audit(name)
      }
      await page.getByRole('button', { name: 'Take control', exact: true }).click()
      await audit('safety')
      await page.goto(origin + '/#start')
      await page.getByRole('button', { name: 'Have an invite?' }).click()
      await audit('Invitation diagram')
      await page.getByRole('button', { name: 'Mobile app', exact: true }).click()
      await page.getByRole('dialog').waitFor()
      await audit('App availability')
      await page.keyboard.press('Escape')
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
