import { test, expect, buttons, read, take, zero } from './helpers'

test('11 overlapping app, page and focus lifecycle events finish with one confirmed stop and camera resubscription', async ({
  page,
}) => {
  // iOS can lose focus after the stop receipt, before its next telemetry event.
  // Deliver blur in that gap without changing the worker's messages or timing.
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        let acknowledged = false
        this.addEventListener(
          'message',
          ({ data }) => {
            if (
              data.type === 'receipt' &&
              data.receipt.op === 'stop' &&
              data.receipt.stage === 'executed'
            )
              acknowledged = true
            else if (acknowledged && data.type === 'state') {
              acknowledged = false
              window.dispatchEvent(new Event('blur'))
            }
          },
          { capture: true },
        )
      }
    }
  })
  await page.goto('/app/demo')
  await expect(buttons(page, 'Take control')).toBeEnabled()
  for (const order of [
    ['farm-suspend', 'blur', 'pagehide'],
    ['blur', 'farm-suspend', 'pagehide'],
    ['farm-suspend'],
    // Resume before the worker can deliver the stop receipt or the next generation.
    ['farm-suspend', 'farm-resume'],
  ]) {
    await take(page)
    await page.locator('.screens').focus()
    await page.keyboard.down('w')
    await expect.poll(async () => (await read(page)).vel.y, { intervals: [20] }).toBeGreaterThan(0.5)
    const previous = await read(page)
    await page.evaluate((list) => {
      for (const kind of list) window.dispatchEvent(new Event(kind))
    }, order)
    await zero(page)
    await page.keyboard.up('w')
    if (!order.includes('farm-resume')) {
      await expect.poll(async () => (await read(page)).watching).toBe(0)
      await page.evaluate(() => window.dispatchEvent(new Event('farm-resume')))
    }
    await expect.poll(async () => (await read(page)).cameraReleases).toBe(previous.cameraReleases + 1)
    await expect.poll(async () => (await read(page)).watching).toBe(1)
    await expect(buttons(page, 'Take control')).toBeEnabled()
    await zero(page)
    const after = await read(page)
    expect(after.gen).toEqual(previous.gen + 1)
    expect(after.last?.stage).toBe('executed')
    expect(['release', 'stop']).toContain(after.last?.op)
    await expect(page.locator('.receipt')).toContainText(/Stopped · holding|View only/)
    await expect(page.locator('.receipt.warn')).toHaveCount(0)
  }
})
