import { test, expect, buttons, read, select, take, zero, stage } from './helpers'
import { writeFileSync } from 'node:fs'

if (process.env.FARM_STRESS === 'yes')
  test('8.2 twenty releases each on duck switches and offline events', async ({
    page,
    browserName,
    browser,
  }) => {
    test.skip(browserName !== 'chromium', 'Page lifecycle instrumentation requires Chromium')
    test.setTimeout(210000)
    const samples: { round: number; event: string; ackMs: number; stopped: boolean; visible: boolean }[] =
      []
    const errors: string[] = []
    const report = {
      platform: process.platform,
      browser: browser.version(),
      started: new Date(),
      samples,
      errors,
      complete: false,
    }
    const save = () =>
      writeFileSync('docs/evidence/lifecycle-' + stage + '.json', JSON.stringify(report, null, 2))

    await page.goto('/app/demo')
    await expect(buttons(page, 'Take control')).toBeEnabled()
    try {
      for (let i = 1; i <= 20; i++) {
        for (const event of ['switch', 'offline']) {
          await take(page)
          await page.waitForTimeout(105)
          await page.locator('.screens').focus()
          await page.keyboard.down('w')
          await expect
            .poll(async () => (await read(page)).vel.y, { intervals: [24] })
            .toBeGreaterThan(0.5)
          const before = await read(page)
          const start = performance.now()
          if (event === 'switch') await select(page, 'echo')
          if (event === 'offline') await page.context().setOffline(true)
          await zero(page)
          const ms = performance.now() - start
          await page.keyboard.up('w')
          const after = await read(page)
          expect(after.gen).toBeGreaterThan(before.gen)
          expect(after.lastZero).toBeGreaterThanOrEqual(before.lastZero)
          if (event === 'switch') {
            await expect(page.locator('.desktop-identity strong')).toHaveText('Echo')
            await zero(page, 'echo')
            await select(page, 'pip')
          }
          if (event === 'offline') await page.context().setOffline(false)
          await expect(buttons(page, 'Take control')).toBeEnabled()
          await zero(page)
          const visible = await page.evaluate(() => !document.hidden)
          expect(visible).toBe(true)
          samples.push({ round: i, event, ackMs: Math.round(ms), stopped: true, visible })
          save()
        }
      }
      report.complete = true
    } catch (e) {
      errors.push((e as Error).name)
      throw e
    } finally {
      await page.context().setOffline(false)

      save()
    }
  })
