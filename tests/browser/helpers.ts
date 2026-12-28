import {
  test as base,
  expect,
  type Page,
  type Browser,
  type Locator,
  type TestInfo,
} from '@playwright/test'
import type { Duck } from '../../src/core/protocol'
import { mkdirSync } from 'node:fs'

export { expect }
export const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
export const stage = origin.startsWith('http://127.')
  ? 'local'
  : origin === 'https://microduckfarm.dev'
    ? 'production'
    : 'preview'
export const shotFolder = 'docs/evidence/' + stage
export const buttons = (scope: Page | Locator, label: string) =>
  scope.getByRole('button', { name: label, exact: true })
export const click = (scope: Page | Locator, label: string) => buttons(scope, label).click()
export const dialog = (page: Page) => page.getByRole('dialog').last()
export async function openNavigation(page: Page) {
  const menu = page.locator('.desktop-main:not([inert]) .desktop-menu')
  if (await menu.isVisible()) await menu.click()
}
export async function tab(page: Page, label: string) {
  await openNavigation(page)
  await page.getByRole('tab', { name: label, exact: true }).click()
}
export async function select(page: Page, skin: string) {
  await openNavigation(page)
  await page.locator('.desktop-switcher').click()
  await page.locator(`.desktop-picker [data-duck="${skin}"]`).click()
}
export const close = (page: Page) => click(dialog(page), 'Close dialog')
export const take = async (page: Page, request = false) => {
  await click(page, request ? 'Request control' : 'Take control')
  await dialog(page).getByRole('checkbox').check()
  await click(dialog(page), request ? 'Send request' : 'Confirm control')
  await expect(dialog(page)).toBeHidden()
  if (!request) await expect(buttons(page, 'Release')).toBeVisible()
}
export const fault = async (page: Page, name: string) => {
  await click(page, 'Simulator lab')
  await dialog(page).locator('select').selectOption({ label: name })
  await click(page, 'Inject fault')
  await expect(page.locator('.banner.issue').first()).toContainText(name)
}
export const recover = async (page: Page) => {
  await click(page, 'Recover')
  await expect(page.locator('.banner.issue')).toHaveCount(0)
}
export const pageSize = async (page: Page) => {
  const size = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ])
  expect(size[0], 'document overflow').toBeLessThanOrEqual(size[1] + 1)
}
export async function shot(page: Page, info: TestInfo, tag: string) {
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await pageSize(page)
  mkdirSync(shotFolder, { recursive: true })
  await page.screenshot({
    path: shotFolder + '/' + info.project.name + '-' + tag + '.jpg',
    // These pages already request reduced motion. Forcing animations off at
    // capture time in WebKit moves the viewport back to the previous anchor.
    animations: tag.startsWith('tour-') ? 'allow' : 'disabled',
    quality: 84,
    mask: [page.locator('.invitation-code output')],
    maskColor: '#101018',
  })
}
type Observed = Pick<
  Duck,
  | 'skin'
  | 'pose'
  | 'vel'
  | 'phase'
  | 'mode'
  | 'action'
  | 'pad'
  | 'online'
  | 'gen'
  | 'found'
  | 'follow'
  | 'fault'
  | 'torque'
  | 'walk'
  | 'hottest'
  | 'volts'
  | 'paused'
  | 'missed'
  | 'lastZero'
  | 'lastExit'
  | 'last'
  | 'ready'
> & { watching: number; cameraReleases: number; owned: boolean; part: number; angle: number | null }
declare global {
  interface Window {
    observed: Record<string, Observed>
  }
}
// Observe telemetry emitted by the actual worker and WS without changing input,
// timing, backend or app code. Never retain session or credential data.
async function observe(page: Page, errors: string[]) {
  page.on('request', (r) => {
    if (r.resourceType() === 'script' && new URL(r.url()).origin !== origin)
      errors.push('Cross-origin script request')
  })
  page.on('pageerror', (e) => errors.push(e.name + ' ' + e.message.split('https:')[0].slice(0, 110)))
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    if (/Failed to load resource.*(403|410|409|429)|resource.*status.*(403|410|409|429)/i.test(text))
      return
    errors.push(text.replace(/(?:https?|wss?):\/\/[^ ]+/g, '[url]').slice(0, 140))
  })
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname
    if (r.status() >= 400 && !path.startsWith('/api/')) errors.push(r.status() + ' ' + path.slice(0, 120))
  })
  await page.addInitScript(() => {
    window.observed = {}
    const record = (m: { type: string; duck: Duck }) => {
      if (m?.type !== 'state' || !m.duck) return
      const {
        skin,
        pose,
        vel,
        phase,
        mode,
        action,
        pad,
        online,
        gen,
        found,
        follow,
        fault,
        torque,
        walk,
        hottest,
        volts,
        paused,
        missed,
        lastZero,
        lastExit,
        last,
        ready,
        owner,
        choir,
        joints,
      } = m.duck
      const previous = window.observed[skin]
      const watching = m.duck.viewers.length
      window.observed[skin] = {
        skin,
        pose,
        vel,
        phase,
        mode,
        action,
        pad,
        online,
        gen,
        found,
        follow,
        fault,
        torque,
        walk,
        hottest,
        volts,
        paused,
        missed,
        lastZero,
        lastExit,
        last,
        ready,
        watching,
        cameraReleases: (previous?.cameraReleases ?? 0) + (previous?.watching && !watching ? 1 : 0),
        owned: !!owner,
        part: choir?.part || 0,
        angle: joints.find((j) => j.id === 32)?.actual ?? null,
      }
    }
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', (e) => record(e.data))
      }
    }
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('message', (e) => {
          if (typeof e.data === 'string' && e.data.startsWith('{')) record(JSON.parse(e.data))
        })
      }
    }
  })
}
export const read = (page: Page, skin = 'pip') => page.evaluate((s) => window.observed[s], skin)
export const zero = async (page: Page, skin = 'pip') => {
  await expect
    .poll(async () => {
      const d = await read(page, skin)
      return (
        d && !d.owned && !d.mode && !d.part && !d.action && Object.values(d.vel).every((n) => n === 0)
      )
    })
    .toBe(true)
}
// Visibility alone and Playwright's auto-scroll both miss clipped controls.
// Check the entire target and hit-test its four corners before any clicks.
export async function visibleTarget(target: Locator) {
  await expect(target).toBeInViewport({ ratio: 0.999 })
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return [r.left + 6, r.right - 6].every((x) =>
          [r.top + 6, r.bottom - 6].every((y) => el.contains(document.elementFromPoint(x, y))),
        )
      }),
    )
    .toBe(true)
}
export async function chorus(page: Page, audio = true) {
  await click(page, 'Chorus')
  const group = dialog(page)
  await group.getByRole('checkbox').first().check()
  for (const label of ['Pip', 'Echo']) {
    await click(group, 'Torque off ' + label)
    await click(group, 'Prepare ' + label)
  }
  const start = buttons(group, 'Start chorus')
  await visibleTarget(start)
  expect(await start.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
  if (audio) await click(group, 'Enable sound')
  await visibleTarget(start)
  await click(group, 'Start chorus')
  await expect(group.getByText(/^Singing/)).toHaveCount(2)
  await expect(group.locator('.pose[data-renderer="ready"],.pose[data-renderer="fallback"]')).toHaveCount(
    2,
  )
  const stop = buttons(group, 'Stop all')
  await expect(stop).toBeFocused()
  await visibleTarget(stop)
  expect(await stop.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
}
export const test = base.extend<{
  probe: (browser: Browser, viewport?: { width: number; height: number }) => Promise<Page>
  audit: string[]
}>({
  audit: [
    async ({ browserName }, use) => {
      const problems: string[] = []
      await use(problems)
      expect([...new Set(problems)], browserName + ' unexpected resources or script errors').toEqual([])
    },
    { auto: true },
  ],
  page: async ({ page, audit }, use) => {
    await observe(page, audit)
    await use(page)
  },
  probe: async ({ audit }, use) => {
    const pages: Page[] = []
    await use(async (browser, viewport = { width: 1440, height: 900 }) => {
      const p = await browser.newPage({
        viewport,
        baseURL: origin,
        locale: 'en-US',
        reducedMotion: 'reduce',
        hasTouch: viewport.width < 1000,
      })
      pages.push(p)
      await observe(p, audit)
      return p
    })
    for (const p of pages) await p.context().close()
  },
})
