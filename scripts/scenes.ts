import { chromium, type Locator } from '@playwright/test'
import sharp from 'sharp'
const base = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('Use the local Static Assets preview.')
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const page = await browser.newPage({
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1.5,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(9500)
  page.on('pageerror', (e) => console.error(e.message.slice(0, 120)))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = async (name: string) => button(name).click()
  const capture = async (name: string, locator: Locator) => {
    const r = await locator.boundingBox()
    if (!r) throw Error(name + ' is not visible')
    const width =
        name === 'control'
          ? r.width - 5
          : Math.min(1436, Math.max(r.width, (r.height * 1120) / 632) + 14),
      height = (width * 632) / 1120
    const clip = {
      x: Math.max(0, Math.min(r.x + (r.width - width) / 2, 1440 - width)),
      y: Math.max(
        0,
        Math.min(name === 'control' ? r.y + 1 : r.y + (r.height - height) / 2, 900 - height),
      ),
      width,
      height,
    }
    const image = await page.screenshot({ clip, animations: 'disabled' })
    await sharp(image)
      .resize(1120, 632)
      .webp({ quality: 91 })
      .toFile('public/media/' + name + '.webp')
    console.log(name, Math.round(r.width), Math.round(r.height))
  }
  await page.goto(base)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(350)
  const hero = await page.locator('.hero').screenshot({ animations: 'disabled' })
  await sharp(hero).resize(1200, 630).jpeg({ quality: 89, mozjpeg: true }).toFile('public/og.jpg')
  await page.goto(base + '/app/demo')
  await page.locator('.pose[data-renderer="ready"]').waitFor()
  await click('Take control')
  await page.getByRole('dialog').getByRole('checkbox').check()
  await click('Confirm control')
  await button('Release').waitFor()
  await click('Look right')
  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(240)
  await page.keyboard.up('ArrowRight')
  await capture('control', page.locator('.machine'))
  await click('Stop')
  await button('Take control').waitFor()
  await click('Gamepad')
  const d = page.getByRole('dialog')
  await d.getByRole('checkbox').check()
  for (const label of [
    'Confirm torque off',
    'Pair new gamepad',
    'Confirm fast flash',
    'Scan on ZERO',
    'Connect selected',
    'Check physical HID',
    'Verify virtual input',
  ])
    await click(label)
  await button('Disconnect gamepad').waitFor()
  await capture('controller', d)
  await click('Disconnect gamepad')
  await click('Close dialog')
  await page.reload()
  await page.locator('.pose[data-renderer="ready"]').waitFor()
  await click('Chorus')
  await d.getByRole('checkbox').first().check()
  for (const name of ['Pip', 'Echo']) {
    await click('Torque off ' + name)
    await click('Prepare ' + name)
  }
  await click('Enable sound')
  await click('Start chorus')
  await d.locator('.pose[data-renderer="ready"]').nth(1).waitFor()
  await d
    .getByText(/^Singing/)
    .first()
    .waitFor()
  await capture('chorus', d)
  await d.getByRole('button', { name: /stop/i }).click()
} finally {
  await browser.close()
}
