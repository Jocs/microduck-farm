import type { Page } from '@playwright/test'
import { Device } from '../../src/core/device'
import { buttons, click, dialog, expect, tab, test } from './helpers'

const pip = 'a'.repeat(32)
const echo = 'b'.repeat(32)
const retry = 'Retry secure storage'
const denied = 'Secure storage unavailable. Unlock this device and check app permissions.'
type Failure = 'local_open' | 'socket-ticket' | 'terminals' | 'status' | 'forget'

// Reject exactly one storage path for Pip. Echo remains readable. Only a
// scoped user retry or a new confirmed pairing can unlock Pip.
async function fixture(page: Page, failure: Failure) {
  await page.clock.install()
  const ducks = [new Device(pip, 'pip', 1).d, new Device(echo, 'echo', 1).d]
  await page.addInitScript(
    ({ ducks, failure, denied }) => {
      const [pip, echo] = ducks
      const profiles =
        failure === 'status'
          ? []
          : ducks.map(({ id, skin }) => ({
              id,
              skin,
              name: skin === 'pip' ? 'Pip' : 'Echo',
              level: 'native',
              link: 'bridge',
              lastSeen: 0,
            }))
      localStorage.setItem('farm.devices.1', JSON.stringify({ profiles, current: profiles[0]?.id || '' }))
      let locked = true
      const calls: string[] = []
      const invitation = {
        id: pip.id,
        name: 'Pip',
        skin: 'pip',
        online: true,
        expires: Date.now() + 300_000,
      }
      const invoke = async (
        op: string,
        args: { id?: string; path?: string; demo?: boolean; op?: string; confirmed?: boolean },
      ) => {
        if (op === 'local_close' && args.id === echo.id) return
        if (op === 'local_status') {
          const duck = ducks.find((d) => d.id === args.id)
          if (!duck) throw Error('Unknown duck')
          const now = performance.now() + 5000
          return { type: 'state', duck: { ...duck, simulated: false, now, sampled: now } }
        }
        if (op === 'local_open' && args.id === echo.id) return { available: true, session: 'echo' }
        const action = op === 'service' ? args.path : op
        if (op === 'retry_storage' || op === 'forget') {
          if (args.id !== pip.id || args.demo !== false) {
            calls.push('wrong scope')
            throw denied
          }
          if (op === 'retry_storage') locked = false
        }
        const name = action?.replace('d/' + pip.id + '/', '') ?? 'unknown'
        calls.push(name)
        if (locked && name === failure) throw denied
        if (op === 'check_host') return { user: 'test', ip: '192.0.2.5', fingerprint: 'fixture' }
        if (op === 'sign_in') return { active: true, bridge: '0.3.0', supported: true, privileged: true }
        if (op === 'maintain' && args.op === 'bind' && args.confirmed) {
          locked = false
          return { id: pip.id }
        }
        if (op === 'end_maintenance') return
        if (op === 'local_open') {
          if (locked && failure === 'socket-ticket') return { available: false }
          return { available: true, session: 'pip' }
        }
        if (op === 'retry_storage' || op === 'forget' || op === 'local_close') return
        if (name === 'terminals') return { terminals: [] }
        if (name === 'peek' || name === 'claim') return invitation
        if (name === 'status') return { ...invitation, approved: true }
        throw Error('Unexpected request in storage fixture')
      }
      Object.assign(window, {
        __TAURI_INTERNALS__: { invoke, transformCallback: () => 1 },
        storageCalls: calls,
      })
    },
    { ducks, failure, denied },
  )
  await page.goto(failure === 'status' ? '/app?route=/app/add' : '/app')
  return () => page.evaluate(() => (window as Window & { storageCalls?: string[] }).storageCalls)
}

for (const failure of ['local_open', 'socket-ticket'] as const) {
  test(
    'storage denial at ' + failure + ' pauses only the affected duck until manual retry',
    async ({ page }) => {
      const calls = await fixture(page, failure)
      const before = failure === 'local_open' ? ['local_open'] : ['local_open', 'socket-ticket']
      await expect(buttons(page, retry)).toBeVisible()
      await page.clock.fastForward(15_000)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.clock.fastForward(15_000)
      await page.getByRole('button', { name: /My farm/ }).click()
      const row = (id: string) => page.locator(`[data-farm-id="${id}"]`)
      await expect(row(echo)).toContainText('Online')
      await expect(row(pip)).toContainText('Pip')
      expect(await calls()).toEqual(before)
      await click(row(pip), retry)
      await expect(row(pip)).toContainText('Online')
      await expect(buttons(page, retry)).toHaveCount(0)
      expect(await calls()).toEqual([...before, 'retry_storage', 'local_open'])
    },
  )
}

test('binding a replacement grant reconnects a paused duck without retrying its old grant', async ({
  page,
}) => {
  const calls = await fixture(page, 'local_open')
  await expect(buttons(page, retry)).toBeVisible()
  await click(page, 'Upgrade or manage Bridge')
  const form = dialog(page)
  await form.getByRole('checkbox').check()
  await form.getByLabel('SSH user and local IP').fill('test@192.0.2.5')
  await click(form, 'Check identity')
  await form.getByRole('checkbox', { name: /Trust this verified/ }).check()
  await form.getByLabel('SSH password').fill('fixture')
  await click(form, 'Run preflight')
  await click(form, 'Pair this terminal')
  await form.getByRole('checkbox', { name: /I am on site/ }).check()
  await click(form, 'Pair this terminal')
  await click(form, 'Open read-only health')
  await expect(page.locator('.desktop-identity')).toContainText('Online')
  await expect(buttons(page, retry)).toHaveCount(0)
  expect((await calls())?.filter((op) => op !== 'end_maintenance')).toEqual([
    'local_open',
    'check_host',
    'sign_in',
    'maintain',
    'local_open',
  ])
})

test('blocked terminal refresh stays paused across tabs without closing the live connection', async ({
  page,
}) => {
  const calls = await fixture(page, 'terminals')
  await expect(page.locator('.desktop-identity')).toContainText('Online')
  await tab(page, 'Device settings')
  await expect(buttons(page, retry)).toBeVisible()
  await page.clock.fastForward(21_000)
  await tab(page, 'Logs')
  await tab(page, 'Device settings')
  await expect(buttons(page, retry)).toBeVisible()
  await page.clock.fastForward(8_000)
  expect(await calls()).toEqual(['local_open', 'terminals'])
  await click(page, retry)
  await expect(page.getByRole('heading', { name: 'Authorized terminals' })).toBeVisible()
  await page.clock.fastForward(8_000)
  await expect.poll(calls).toEqual(['local_open', 'terminals', 'retry_storage', 'terminals', 'terminals'])
})

test('waiting for approval pauses on denial and resumes without repeating the invitation claim', async ({
  page,
}) => {
  const calls = await fixture(page, 'status')
  const form = dialog(page)
  await form.getByRole('textbox', { name: 'Pairing code' }).fill('00000000')
  await click(form, 'Check invitation')
  await click(form, 'Request access')
  await expect(buttons(form, retry)).toBeVisible()
  await page.clock.fastForward(15_000)
  expect(await calls()).toEqual(['peek', 'claim', 'status'])
  await click(form, retry)
  await expect(form).toBeHidden()
  await expect(page.locator('.desktop-identity')).toContainText('Online')
  expect(await calls()).toEqual(['peek', 'claim', 'status', 'retry_storage', 'status', 'local_open'])
})

test('failed removal keeps the profile and requires another confirmation for the same duck', async ({
  page,
}) => {
  const calls = await fixture(page, 'forget')
  await expect(page.locator('.desktop-identity')).toContainText('Online')
  await page.getByRole('button', { name: /My farm/ }).click()
  const row = page.locator(`[data-farm-id="${pip}"]`)
  await row.locator('.farm-row-more').click()
  await click(page, 'Remove from this device')
  const form = dialog(page)
  await click(form, 'Confirm removal')
  await expect(form.getByRole('alert')).toBeVisible()
  await page.clock.fastForward(15_000)
  await expect(row).toHaveCount(1)
  expect(await calls()).toEqual(['local_open', 'forget'])
  await click(form, 'Confirm removal')
  await expect(row).toHaveCount(0)
  await expect(page.locator('.farm-row')).toContainText('Echo')
  await expect.poll(calls).toEqual(['local_open', 'forget', 'retry_storage', 'forget', 'local_close'])
})
