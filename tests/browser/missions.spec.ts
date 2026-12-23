import sharp from 'sharp'
import { observeScore } from './sound'
import {
  test,
  expect,
  buttons,
  click,
  dialog,
  close,
  shot,
  read,
  zero,
  visibleTarget,
  pageSize,
} from './helpers'

test('Animated stage responds to a pointer, pauses and scrolls independently of page movement', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const performer = page.locator('.performer canvas')
  await expect(performer).toHaveAttribute('data-state', 'ready', { timeout: 18500 })
  const belt = page.locator('.belt')
  const offset = () => belt.evaluate((e) => e.scrollLeft)
  const initial = await offset()
  await expect.poll(offset).toBeGreaterThan(initial + 7)
  const look = async (x: number, y: number, tag: string) => {
    await page.mouse.move(x, y, { steps: 6 })
    // Wait for the physical head joint to settle, then measure the rendered yellow optic.
    await page.waitForTimeout(625)
    await shot(page, info, tag)
    const data = await sharp(await page.screenshot({ clip: { x: 760, y: 82, width: 450, height: 282 } }))
      .removeAlpha()
      .raw()
      .toBuffer()
    let cx = 0,
      cy = 0,
      count = 0
    for (let i = 0; i < data.length; i += 3) {
      if (data[i] > 190 && data[i + 1] > 132 && data[i + 2] < 92) {
        cx += (i / 3) % 450
        cy += Math.floor(i / 1350)
        count++
      }
    }
    expect(count).toBeGreaterThan(100)
    return [cx / count, cy / count]
  }
  const left = await look(130, 132, 'look-left')
  const right = await look(1380, 657, 'look-right')
  expect(right[0] - left[0]).toBeGreaterThan(60)
  expect(right[1] - left[1]).toBeGreaterThan(20)
  await click(page, 'Pause hero and ticker')
  await expect(performer).toBeHidden()
  const paused = await offset()
  await page.waitForTimeout(220)
  expect(await offset()).toEqual(paused)
  await belt.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(offset).toBeGreaterThan(paused + 100)
  const end = await offset()
  const pos = await belt.boundingBox()
  if (!pos) throw new Error('Missing strip')
  const y = pos.y + pos.height / 2
  await page.mouse.move(710, y)
  await page.mouse.down()
  await page.mouse.move(905, y, { steps: 8 })
  await page.mouse.up()
  expect(await offset()).toBeLessThan(end - 115)
  await click(page, 'Play hero and ticker')
  await expect(performer).toHaveAttribute('data-state', 'ready')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(performer).toBeHidden()
  await expect(page.locator('.performer img')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 660 })
  await page.evaluate(() => document.fonts.ready)
  const brand = await page.locator('.nav-wrap .brand span').boundingBox()
  const cta = await page.locator('.nav-wrap>.button').boundingBox()
  if (!brand || !cta) throw new Error('Missing compact header')
  expect(brand.x + brand.width).toBeLessThan(cta.x)
  await pageSize(page)
})

test('the featured duet is silent until requested and plays both voices for one phrase', async ({
  page,
}) => {
  await page.goto('/#play')
  await expect(page.locator('#play .mission')).toHaveCount(4)
  expect(
    await page
      .locator('#play .mission')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
  ).toEqual(['chorus', 'football', 'laser', 'explore'].map((key) => '/app/demo?panel=' + key))
  await observeScore(page)
  await expect(buttons(page, 'Listen to the duet')).toBeVisible()
  expect(await page.evaluate(() => window.scoreVoices)).toHaveLength(0)
  await click(page, 'Listen to the duet')
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...new Set(window.scoreVoices.filter((_, index) => window.scorePeaks[index] > 0.001))].sort(),
      ),
    )
    .toEqual(['sine', 'triangle'])
  await click(page, 'Stop listening')
  await click(page, 'Listen to the duet')
  await expect(buttons(page, 'Stop listening')).toBeVisible()
  await expect(buttons(page, 'Listen to the duet')).toBeVisible()
})

test('Four mission links, explicit control, same-pitch kick, replay and stop on a landscape phone', async ({
  page,
}, info) => {
  await page.goto('/#play')
  await expect(page.locator('.mission')).toHaveCount(4)
  for (const [key, name] of [
    ['explore', 'Explore'],
    ['laser', 'Laser'],
    ['chorus', 'Chorus'],
    ['football', 'auto soccer'],
  ]) {
    if (key === 'football') await page.setViewportSize({ width: 844, height: 390 })
    await page.locator('.mission.' + key).click()
    await expect(page).toHaveURL(new RegExp('panel=' + key + '$'))
    const box = dialog(page)
    await expect(box).toBeVisible()
    await zero(page)
    if (key === 'chorus') {
      await expect(box).toHaveAccessibleName('Chorus')
      await expect(buttons(box, 'Start chorus')).toBeDisabled()
      await close(page)
    } else {
      const claim = box.getByRole('button', { name: /Take control of Pip/ })
      await expect(claim).toBeDisabled()
      if (key === 'football') {
        await page.evaluate(() => document.fonts.ready)
        for (const [width, height] of [
          [568, 320],
          [667, 375],
          [844, 390],
        ]) {
          await page.setViewportSize({ width, height })
          await visibleTarget(buttons(box, 'Left'))
          await visibleTarget(buttons(box, 'Right'))
          await visibleTarget(box.getByRole('checkbox'))
          await visibleTarget(claim)
          await pageSize(page)
        }
        await shot(page, info, 'soccer-setup')
      }
      await box.getByRole('checkbox').check()
      await claim.click()
      await expect.poll(async () => (await read(page)).mode).toBe('')
      await visibleTarget(buttons(box, 'Start ' + name))
      await click(box, 'Start ' + name)
      await expect(box).toBeHidden()
      await expect.poll(async () => (await read(page)).mode).toBe(key === 'football' ? 'Football' : name)
      if (key === 'football') {
        const pitch = page.locator('.pitch')
        await expect(pitch).toHaveAttribute('data-shot', 'approach')
        await expect.poll(async () => (await read(page)).pose.z).toBeGreaterThan(0.24)
        await shot(page, info, 'soccer-run')
        await expect(pitch).toHaveAttribute('data-shot', 'goal', { timeout: 14500 })
        await expect(pitch).toContainText('1 goal')
        await expect(pitch).toContainText('right foot')
        await visibleTarget(buttons(page, 'Next shot'))
        await shot(page, info, 'soccer-goal')
        await click(pitch, 'Left')
        await click(pitch, 'Next shot')
        await expect(pitch).toContainText('left foot')
        await expect(pitch).toHaveAttribute('data-shot', 'approach')
      } else if (key === 'laser') {
        await expect(page.locator('.floor-map')).toBeVisible()
      }
      await click(page, 'Stop')
      await zero(page)
      await expect(page.locator('.pitch')).toHaveCount(0)
    }
    if (key !== 'football') await page.goto('/#play')
  }
})
