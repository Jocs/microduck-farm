/** The reviewer can open docs/SCREENS.html directly, even with the network off. */
import { chromium, webkit, expect } from '@playwright/test'
import { writeFileSync, readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import sharp from 'sharp'
import { readIndex } from '../scripts/gallery-index.ts'
const root = 'docs/evidence/'
const origin = pathToFileURL(resolve('docs/SCREENS.html')).href
export type GalleryReport = {
  started: string
  ended?: string
  files: Record<string, number>
  runs: { engine: string; width: number; height: number; resources: string; sources: number }[]
}
const report: GalleryReport = { started: new Date().toISOString(), files: {}, runs: [] }
const sites = ['production', 'preview', 'local', 'ios']
const list = readIndex().farmCaptures
for (const site of sites) {
  const files = readdirSync(root + site)
    .filter((f) => /\.(?:webp|jpg)$/.test(f))
    .sort()
  assert.deepEqual(list[site], files)
  for (const file of files) {
    const info = await sharp(root + site + '/' + file, { failOn: 'warning' }).metadata()
    const size = file.match(/^(?:chromium|webkit)-(?:tour-)?(\d+)-/)
    if (size) {
      assert.equal(info.width, Number(size[1]))
      assert.equal(info.height, { 390: 844, 844: 390, 768: 1024, 1440: 900, 1920: 1080 }[Number(size[1])])
    }
    assert.ok(info.width > 0 && info.height > 0)
  }
  report.files[site] = files.length
}
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch()
  try {
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [1440, 900],
    ]) {
      const page = await browser.newPage({ viewport: { width, height }, locale: 'zh-CN' })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.name))
      page.on('request', (r) => {
        if (!r.url().startsWith('file:')) errors.push('unexpected-network')
      })
      await page.goto(origin + '#ios')
      await page.evaluate(() => document.fonts.ready)
      const l = (id: string) => page.locator('#' + id)
      const cards = page.locator('.capture')
      await expect(l('stage')).toHaveValue('ios')
      await expect(l('engine')).toBeDisabled()
      await expect(l('size-label')).toHaveText('机型')
      await expect(cards).toHaveCount(list.ios.length)
      const verify = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
          true,
        )
        await cards
          .first()
          .locator('img')
          .evaluate((img) => (img as HTMLImageElement).decode())
        await cards.first().click()
        await expect(l('lightbox')).toBeVisible()
        await l('large').evaluate((img) => (img as HTMLImageElement).decode())
        const first = await l('raw').getAttribute('href')
        assert.ok(first)
        await page.keyboard.press('ArrowRight')
        await expect(l('raw')).not.toHaveAttribute('href', first)
        await page.keyboard.press('ArrowLeft')
        await expect(l('raw')).toHaveAttribute('href', first)
        await page.keyboard.press('Escape')
        await expect(l('lightbox')).toBeHidden()
      }
      for (const stage of sites) {
        await l('stage').selectOption(stage)
        if (stage !== 'ios') {
          await l('engine').selectOption('')
          await l('size').selectOption('')
          await l('scene').selectOption('home')
          await expect(cards).toHaveCount(10)
          await l('scene').selectOption('soccer-goal')
          await expect(cards).toHaveCount(2)
          await verify()
          await l('scene').selectOption('')
        }
        await expect(cards).toHaveCount(list[stage].length)
        await verify()
        if (stage === 'ios') {
          await expect(l('size')).toBeEnabled()
          for (const option of await l('size').locator('option').all()) {
            const value = await option.getAttribute('value')
            if (!value) continue
            await l('size').selectOption(value)
            await expect(cards.first()).toContainText(await option.innerText())
            await expect(cards.last()).toContainText(await option.innerText())
          }
          await l('size').selectOption('')
          await l('scene').selectOption('chinese-health')
          await expect(cards).toHaveCount((await l('size').locator('option').count()) - 1)
        }
      }
      await l('reset').click()
      await expect(l('stage')).toHaveValue('production')
      await expect(l('size')).toHaveValue(width < 700 ? '390' : height <= 480 ? '844' : '1440')
      await expect(l('engine')).toBeEnabled()
      for (const select of await page.locator('select').all())
        assert.ok(((await select.boundingBox())?.height ?? 0) >= 44)
      assert.deepEqual(errors, [])
      report.runs.push({ engine: name, width, height, resources: 'file only', sources: sites.length })
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
report.ended = new Date().toISOString()
writeFileSync(root + 'gallery.json', JSON.stringify(report, null, 2) + '\n')
console.log(
  'Verified screenshot files, sizes, local-only access, filters, dialog and navigation',
  report.files,
)
