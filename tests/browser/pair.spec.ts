import {
  test,
  expect,
  click,
  tab,
  select,
  take,
  zero,
  buttons,
  dialog,
  shot,
  read,
  origin,
  stage,
  fault,
  recover,
} from './helpers'
import type { Page } from '@playwright/test'
import { cleanupSandbox } from '../cleanup'
type Args = { id: string; op: string; params?: Record<string, string> }
async function invoke(page: Page, arg: Args) {
  return page.evaluate(async ({ id, op, params }) => {
    const r = await fetch('/api/demo/v1/' + (id ? 'd/' + id + '/' : '') + op, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params || {}),
      signal: AbortSignal.timeout(9000),
    })
    return {
      status: r.status,
      body: (await r.json()) as { ticket: string; code: string; expires: number },
    }
  }, arg)
}
async function manager(owner: Page) {
  await owner.goto('/app/demo')
  await expect(buttons(owner, 'Take control')).toBeEnabled()
  await tab(owner, 'Device settings')
  await click(owner, 'Generate pairing code')
  const steps = owner.locator('.pair-steps')
  await expect(steps).toContainText('share one use and expire in five minutes')
  await expect(steps).toContainText('Revoke the terminal below to end access')
  const code = await owner.getByLabel('Pairing code').innerText()
  if (!/^\d{8}$/.test(code)) throw new Error('Expected an eight-digit one-time code')
  const id = await owner.evaluate(
    () => JSON.parse(localStorage.getItem('farm.sandbox.1') || '{}').current,
  )
  expect(id.length).toEqual(32)
  return { id, code }
}
async function preview(target: Page, code: string) {
  await target.goto('/app/add?demo=1')
  await dialog(target).getByText('Use a demo code').click()
  await target.getByRole('textbox', { name: 'Pairing code' }).fill(code)
  await click(target, 'Check invitation')
  await expect(dialog(target).getByRole('heading', { name: 'Pip' })).toBeVisible()
}
async function removeShared(owner: Page, id: string) {
  // The intentional 404 belongs to teardown. Use the manager's request
  // context, so unexpected page errors and missing assets still fail the UI.
  await cleanupSandbox(async (op) => {
    const response = await owner.request.post(origin + '/api/demo/v1/d/' + id + '/' + op, {
      headers: { Origin: origin },
      timeout: 9000,
      data: {},
    })
    try {
      if (response.status() === 404 && (await response.json()).error !== 'Unknown duck') return 400
      return response.status()
    } finally {
      await response.dispose()
    }
  })
  await owner.locator('.desktop-switcher').click()
  await expect(owner.locator('.desktop-picker')).toBeVisible()
  await expect(owner.locator('.desktop-picker [data-duck="pip"]')).toHaveCount(0)
}
test('02 05 07 two terminals, competing redemption, approved guest, handoff, preemption, stop, reconnect and revocation', async ({
  page: owner,
  browser,
  probe,
}, info) => {
  const guestA = await probe(browser)
  const guestB = await probe(browser)
  const { id, code } = await manager(owner)
  try {
    await Promise.all([preview(guestA, code), preview(guestB, code)])
    await shot(guestA, info, 'invitation')
    const claims = await Promise.all(
      [guestA, guestB].map(async (p) => {
        const response = p.waitForResponse((r) => r.url().endsWith('/claim'))
        await click(p, 'Request access')
        return (await response).status()
      }),
    )
    expect(claims.slice().sort()).toEqual([202, 410])
    const guest = claims[0] === 202 ? guestA : guestB
    const stranger = claims[0] === 202 ? guestB : guestA
    await expect(stranger.getByRole('alert')).toContainText('Expired or used')
    await expect(dialog(guest)).toContainText('Waiting for approval')
    expect((await invoke(stranger, { id, op: 'status' })).status).toBe(403)
    await stranger.goto('/app/ducks/' + id)
    await expect(stranger.getByText(/not paired here/)).toBeVisible()
    await expect(stranger.locator('.desktop-link small')).toHaveText('0')
    await expect(buttons(owner, 'Approve')).toBeVisible()
    const requested = (await dialog(guest).innerText()).match(/terminal #(\w{4})/i)
    if (!requested) throw new Error('No terminal identifier in approval request')
    expect((await owner.locator('.request').innerText()).includes(requested[0])).toBe(true)
    await shot(owner, info, 'approval')
    await click(owner, 'Approve')
    await expect(guest.locator('.desktop-link small')).toHaveText('1', { timeout: 16500 })
    await expect(guest.locator('.desktop-identity strong')).toHaveText('Pip')
    await expect(guest.locator('.desktop-sandbox')).toContainText('Guest')
    await expect(buttons(guest, 'Take control')).toBeEnabled()
    await expect(guest.locator('.quick')).not.toContainText('Simulator lab')
    expect((await invoke(guest, { id, op: 'issue' })).status).toBe(403)
    const keyCount = await guest.evaluate(
      () => JSON.parse(localStorage.getItem('farm.sandbox.1') || '{}').profiles.length,
    )
    expect(keyCount).toBe(1)
    await expect(owner.locator('.desktop-link small')).toHaveText('3')
    await tab(owner, 'Control')
    await take(owner)
    await expect(buttons(guest, 'Request control')).toBeVisible()
    await take(guest, true)
    await expect(buttons(owner, 'Stop & hand over')).toBeVisible()
    await tab(guest, 'Health')
    await expect(buttons(owner, 'Stop & hand over')).toBeHidden()
    await expect(buttons(owner, 'Release')).toBeVisible()
    await tab(guest, 'Control')
    await take(guest, true)
    await shot(owner, info, 'handoff')
    const old = (await read(guest)).gen
    await click(owner, 'Stop & hand over')
    await expect(buttons(guest, 'Release')).toBeVisible()
    await expect(buttons(owner, 'Request control')).toBeVisible()
    expect((await read(guest)).gen).toBeGreaterThan(old)
    expect((await read(guest)).vel.y).toBe(0)
    await guest.getByRole('group', { name: /Driving area/ }).focus()
    await guest.keyboard.down('w')
    await expect.poll(async () => (await read(owner)).vel.y).toBeGreaterThan(0)
    await guest.keyboard.up('w')
    await expect.poll(async () => (await read(owner)).vel.y).toBe(0)
    await fault(owner, 'GameSir')
    await expect(guest.locator('.banner.issue')).toContainText('GameSir')
    await zero(guest)
    await zero(owner)
    await recover(owner)
    await take(guest)
    await expect(buttons(owner, 'Request control')).toBeVisible()
    await click(owner, 'Stop')
    await zero(owner)
    await zero(guest)
    await expect(owner.locator('.receipt')).toContainText('Stopped')
    await guest.reload()
    await expect(buttons(guest, 'Take control')).toBeEnabled()
    await zero(guest)
    await take(guest)
    await expect(buttons(owner, 'Request control')).toBeVisible()
    await tab(owner, 'Device settings')
    await click(owner, 'Revoke')
    await click(dialog(owner), 'Revoke access')
    await expect(guest.getByText(/authorization ended/)).toBeVisible()
    await expect(guest.locator('.desktop-link small')).toHaveText('0')
    await zero(owner)
    expect((await invoke(guest, { id, op: 'status' })).status).toBe(403)
    await guest.reload()
    await expect(guest.locator('.empty-farm')).toBeVisible()
    await expect(owner.locator('.terminal')).toHaveCount(1)
    const anyCodeSaved = await owner.evaluate(
      (code) => Object.values(localStorage).some((v) => String(v).includes(code)),
      code,
    )
    expect(anyCodeSaved).toEqual(false)
  } finally {
    await removeShared(owner, id)
  }
})
test('02 fragment cleared, no referrer or persisted ticket, deny, refresh, remove only this guest', async ({
  page: owner,
  browser,
  probe,
}) => {
  const guest = await probe(browser)
  const { id } = await manager(owner)
  try {
    const result = await invoke(owner, { id, op: 'issue' })
    expect(result.status).toBe(200)
    const ticket = result.body.ticket
    if (typeof ticket !== 'string' || ticket.length !== 64) throw new Error('Missing invitation')
    let escaped = false
    guest.on('request', (r) => {
      if (r.url().includes(ticket) || r.headers().referer?.includes(ticket)) escaped = true
    })
    await guest.goto(origin + '/app/add#sandbox=' + ticket)
    await expect(dialog(guest).getByText(/Private link received/)).toBeVisible()
    expect(await guest.evaluate(() => location.hash.length)).toBe(0)
    await click(guest, 'Check invitation')
    await click(guest, 'Request access')
    await click(owner, 'Decline')
    await expect(dialog(guest).getByRole('alert')).toContainText('declined')
    expect(
      await guest.evaluate(
        (t) =>
          [localStorage, sessionStorage].some((s) => Object.values(s).some((v) => String(v).includes(t))),
        ticket,
      ),
    ).toBe(false)
    expect(escaped).toEqual(false)
    const next = await invoke(owner, { id, op: 'issue' })
    expect(next.status, 'Replacement invitation after a declined request').toBe(200)
    await preview(guest, next.body.code)
    await click(guest, 'Request access')
    await click(owner, 'Approve')
    await expect(guest.locator('.desktop-link small')).toHaveText('1')
    await tab(guest, 'Device settings')
    await click(guest, 'Remove duck')
    await click(dialog(guest), 'Confirm removal')
    await expect(guest.locator('.empty-farm')).toBeVisible()
    await expect(owner.locator('.desktop-link small')).toHaveText('3')
    expect((await invoke(guest, { id, op: 'status' })).status).toEqual(403)
  } finally {
    await removeShared(owner, id)
  }
})
test('02 expired invitation rejected by server', async ({ page: owner, browser, probe }) => {
  test.skip(
    stage === 'production' && process.env.FARM_FULL_EXPIRY !== 'yes',
    'Production uses the real five-minute clock. Run with FARM_FULL_EXPIRY=yes.',
  )
  test.setTimeout(355000)
  const stranger = await probe(browser)
  const { id } = await manager(owner)
  try {
    await stranger.goto('/app')
    const issued = await invoke(owner, { id, op: 'issue', params: { testTtl: 'short' } })
    expect(issued.status).toEqual(200)
    const wait = issued.body.expires - Date.now()
    if (stage === 'production') expect(wait).toBeGreaterThan(285000)
    await stranger.waitForTimeout(Math.max(1400, wait + 650))
    expect(
      (await invoke(stranger, { id: '', op: 'claim', params: { value: issued.body.code } })).status,
    ).toBe(410)
    expect((await invoke(stranger, { id, op: 'status' })).status).toBe(403)
  } finally {
    await removeShared(owner, id)
  }
})
// Run separately to keep the public one-time-code rate limit intact.
if (process.env.FARM_ROSTER === 'yes')
  test('02 separate phone and browser grants for A, later C stays private, duplicate reopens A', async ({
    page: owner,
    browser,
    probe,
  }, info) => {
    test.setTimeout(130000)
    const phone = await probe(browser, { width: 390, height: 844 })
    const web = await probe(browser)
    await owner.goto('/app/demo')
    await select(owner, 'dot')
    await tab(owner, 'Device settings')
    await click(owner, 'Remove duck')
    await click(dialog(owner), 'Confirm removal')
    await expect(owner.locator('.desktop-link small')).toHaveText('2')
    const { id, code } = await manager(owner)
    try {
      const authorize = async (p: Page, key: string, label: string) => {
        await preview(p, key)
        await dialog(p).getByRole('textbox', { name: 'Name this terminal' }).fill(label)
        await click(p, 'Request access')
        await expect(owner.locator('.request')).toContainText(label)
        await click(owner, 'Approve')
        await expect(p.locator('.desktop-link small')).toHaveText('1', { timeout: 15500 })
        await expect(p.locator('.desktop-identity strong')).toHaveText('Pip')
        await zero(p)
      }
      await authorize(phone, code, 'Phone')
      const webInvite = await invoke(owner, { id, op: 'issue' })
      expect(webInvite.status).toBe(200)
      await authorize(web, webInvite.body.code, 'Browser')
      await expect(owner.locator('.terminal')).toHaveCount(3)
      const dup = await invoke(owner, { id, op: 'issue' })
      expect(dup.status).toBe(200)
      await preview(web, dup.body.code)
      await click(web, 'Open existing duck')
      await expect(dialog(web)).toBeHidden()
      await expect(web.locator('.desktop-link small')).toHaveText('1')
      await expect(owner.locator('.terminal')).toHaveCount(3)
      await owner.locator('.desktop-switcher').click()
      await click(owner.locator('.desktop-picker'), 'Add a duck')
      await dialog(owner).getByText('Create a simulated duck').click()
      await dialog(owner).getByRole('textbox').fill('Scout')
      await click(dialog(owner), 'Lilac')
      await click(dialog(owner), 'Add to my farm')
      await expect(owner.locator('.desktop-link small')).toHaveText('3')
      await expect(owner.locator('.desktop-identity strong')).toHaveText('Scout')
      for (const p of [phone, web]) {
        await expect(p.locator('.desktop-link small')).toHaveText('1')
        await expect(p.locator('.desktop-identity strong')).toHaveText('Pip')
      }
      await shot(phone, info, 'paired-phone')
      await tab(phone, 'Device settings')
      await click(phone, 'Remove duck')
      await click(dialog(phone), 'Confirm removal')
      await expect(phone.locator('.empty-farm')).toBeVisible()
      expect((await invoke(phone, { id, op: 'status' })).status).toEqual(403)
      expect((await invoke(web, { id, op: 'status' })).status).toEqual(200)
      await web.reload()
      await expect(web.locator('.desktop-link small')).toHaveText('1')
      await zero(web)
      await expect(owner.locator('.desktop-link small')).toHaveText('3')
    } finally {
      await removeShared(owner, id)
    }
  })
