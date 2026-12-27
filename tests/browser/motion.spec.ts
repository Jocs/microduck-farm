import { expect, type Page, test } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Duck } from '../../src/core/protocol'

// Only exercise the local UI against a synthetic read-only transport.
async function fixture(page: Page, old = false, onsiteMac = true, fallback = false, upgrade = false) {
  const id = 'a'.repeat(32)
  const duck: Duck = {
    ...new Device(id, 'pip', 1).d,
    simulated: false,
    app: '1.0.377',
    firmware: 'build-control.141',
    bridge: upgrade ? '0.2.0' : old ? '0.1.0' : '0.1.1',
    volts: 73 * 0.1,
    ready: false,
    phase: 'control',
    walk: false,
    home: true,
    torque: false,
    logs: [],
    viewers: [],
    motionReport: old
      ? undefined
      : {
          homed: true,
          policyEnabled: false,
          controlled: false,
          gamepad: false,
          input: 'drive',
          active: 'none',
          sourceAgeMs: 75,
        },
  }
  for (const joint of duck.joints) joint.actual = null
  duck.joints[0].volt = 73 * 0.1
  duck.joints[1].volt = 7
  duck.joints[2].volt = null
  await page.addInitScript(
    ({ d, onsiteMac, fallback, upgrade }) => {
      localStorage.setItem(
        'farm.devices.1',
        JSON.stringify({
          current: d.id,
          profiles: [
            { id: d.id, name: 'Pip', skin: 'pip', lastSeen: 1, level: 'native', link: 'bridge' },
          ],
        }),
      )
      let count = 0
      let local = !fallback
      const ready = {
        macClient: true,
        macPilotAvailable: true,
        active: true,
        bridge: upgrade ? '0.2.0' : '0.2.1',
        target: '0.2.1',
        app: '1.0.377',
        firmware: '65d6914-feetech-ft6-control.141',
        owner: 'Unknown owner',
        phase: 'control',
        os: 'linux',
        arch: 'arm64',
        motion: true,
        systemd: 257,
        freeMB: 350,
        supported: true,
        privileged: false,
        sudoAvailable: true,
      }
      if (fallback) {
        // Emulate the read-only fallback with no network or real cloud credentials.
        class Socket {
          onmessage?: (message: { data: string }) => void
          constructor() {
            const emit = (notice: unknown) => this.onmessage?.({ data: JSON.stringify(notice) })
            const update = () => emit({ type: 'state', duck: d })
            window.addEventListener('fixture-offline', () => emit({ type: 'offline' }), { once: true })
            window.addEventListener('fixture-online', update, { once: true })
            window.addEventListener(
              'fixture-upgraded',
              () => {
                d.bridge = ready.bridge
                update()
              },
              { once: true },
            )
            setTimeout(() => {
              emit({ type: 'connected', session: 'remote' })
              update()
            }, 0)
          }
          close() {}
        }
        Object.assign(window, { WebSocket: Socket })
      }
      Object.assign(window, {
        __TAURI_INTERNALS__: {
          transformCallback: () => ++count,
          invoke: async (
            cmd: string,
            args?: {
              preferred?: string
              path?: string
              address?: string
              enrollFor?: string
              login?: { address: string; password: string; confirmed: boolean }
              op?: string
              macPilot?: boolean
              confirmed?: boolean
              sudoPassword?: string
            },
          ) => {
            if ((fallback || upgrade) && cmd === 'check_host') {
              if (args?.enrollFor !== d.id || args.address !== 'radxa')
                throw new Error('wrong enrollment target')
              return {
                user: 'radxa',
                ip: '192.0.2.5',
                fingerprint: 'fixture',
                trusted: false,
                changed: false,
              }
            }
            if ((fallback || upgrade) && cmd === 'sign_in') {
              if (
                args?.login?.address !== 'radxa@192.0.2.5' ||
                !args.login.confirmed ||
                args.login.password !== 'fixture-ssh'
              )
                throw new Error('unexpected login')
              if (upgrade) return { ...ready, owner: 'Walking policy enabled' }
              return { ...ready, macPilotAvailable: false, firmware: 'Unknown' }
            }
            if ((fallback || upgrade) && cmd === 'maintain') {
              if (args?.op === 'probe' && !args.sudoPassword) return ready
              if (
                args?.op !== (upgrade ? 'upgrade' : 'repair') ||
                !args.macPilot ||
                !args.confirmed ||
                args?.sudoPassword !== 'fixture-sudo'
              )
                throw new Error('Only explicit Mac enrollment is permitted')
              document.documentElement.dataset.fixture = 'enrolled'
              d.bridge = ready.target
              return { status: { ...ready, bridge: d.bridge }, message: 'Healthy' }
            }
            if (cmd === 'discover' && args?.preferred === d.id) {
              return [{ name: 'Microduck', ip: '192.0.2.5', id: d.id, authenticated: true }]
            }
            if (cmd === 'service' && args?.path?.endsWith('/socket-ticket')) return { key: 'fixture' }
            if (cmd === 'local_open' && !local) {
              local = true
              return { available: false, onsiteMac }
            }
            if (cmd === 'local_open') return { available: true, session: 'fixture', onsiteMac }
            if (cmd === 'local_close' || cmd === 'end_maintenance') return
            if (cmd === 'local_status') {
              const mode = document.documentElement.dataset.fixture
              const now = Math.floor(performance.now()) + 2000
              const state = { ...d, now, sampled: now }
              if (fallback || upgrade) {
                state.pilot = {
                  enrolled: upgrade || mode === 'enrolled',
                  originalDrive: d.bridge === '0.2.1',
                  blocked: '',
                  pending: '',
                  input: '',
                  remainingMs: 0,
                  notice: '',
                }
              }
              if (mode === 'stale') state.sampled -= 940
              if (mode === 'changed' && state.motionReport) {
                state.motionReport = {
                  ...state.motionReport,
                  policyEnabled: true,
                  controlled: true,
                  homed: false,
                  input: 'body',
                }
                state.external = 'Original console'
              }
              if (mode === 'missing') state.motionReport = null
              if (mode === 'behavior' && state.motionReport) {
                state.motionReport = { ...state.motionReport, active: 'soccer' }
                state.external = 'Autonomous behavior'
              }
              return { type: 'state', duck: state }
            }
            if (cmd === 'local_intent') document.documentElement.dataset.intent = 'unexpected'
            throw new Error('Unexpected command')
          },
        },
      })
    },
    { d: duck, onsiteMac, fallback, upgrade },
  )
  await page.goto('/app')
}
const change = (page: Page, mode: string) =>
  page.evaluate((v) => {
    document.documentElement.dataset.fixture = v
  }, mode)

test('read-only hardware reports current console flags and expires stale data', async ({ page }) => {
  await fixture(page)
  const status = page.getByRole('region', { name: 'Original console status' })
  await expect(status).toBeVisible()
  await expect(status.getByRole('button', { name: 'Upgrade Bridge' })).toBeVisible()
  const phone = await page.context().newPage()
  await fixture(phone, false, false)
  const readonly = phone.getByRole('region', { name: 'Original console status' })
  await expect(readonly).toBeVisible()
  await expect(readonly.getByRole('button', { name: 'Upgrade Bridge' })).toHaveCount(0)
  await phone.close()
  await expect(page.locator('.card-state span').first()).toHaveText('7.3 V')
  await expect(page.locator('.summary dd').first()).toHaveText('7.3 V')
  const volts = page.locator('.joints tbody td:nth-child(6)')
  await expect(volts.nth(0)).toHaveText('7.3')
  await expect(volts.nth(1)).toHaveText('7.0')
  await expect(volts.nth(2)).toHaveText('—')
  await expect(status.locator('dd')).toHaveText([
    'Homed',
    'Off',
    'None',
    'Drive',
    'Not detected',
    'Not connected',
  ])
  await expect(page.getByRole('button', { name: 'Stop unavailable' })).toBeDisabled()
  const cameraBehavior = page
    .locator('.readings div')
    .filter({ has: page.getByText('Behavior', { exact: true }) })
    .locator('dd')
  await change(page, 'behavior')
  await expect(status.locator('dd').nth(2)).toHaveText('Football')
  await expect(cameraBehavior).toHaveText('Football')
  await change(page, 'missing')
  await expect(cameraBehavior).toHaveText('Unknown')
  await change(page, '')
  await page.getByRole('tab', { name: 'Control' }).click()
  await expect(page.locator('.summary dd').first()).toHaveText('7.3 V')
  await expect(page.getByRole('button', { name: 'Take control' })).toBeDisabled()
  await expect(status).toContainText('Use the original console to stop')
  await expect(page.locator('.primary-monitor .pose')).toBeVisible()
  await expect(page.locator('.pose canvas')).toHaveAccessibleName('Reference pose · no live feedback')
  await expect(page.locator('.camera')).toContainText('No video source from Bridge')
  await expect(page.locator('.screens video, .camera canvas')).toHaveCount(0)
  await page.getByRole('button', { name: 'Swap', exact: true }).click()
  await expect(page.locator('.primary-monitor .camera')).toBeVisible()
  await expect(page.locator('.secondary-monitor .pose')).toBeVisible()
  await page.getByRole('button', { name: 'Swap', exact: true }).click()
  await page.keyboard.press('w')
  await change(page, 'changed')
  await expect(status.locator('dd')).toHaveText([
    'Not homed',
    'On',
    'None',
    'Body',
    'In use',
    'Not connected',
  ])
  for (const mode of ['stale', 'missing']) {
    await change(page, mode)
    await expect(status.locator('dd')).toHaveText(Array(6).fill('Unknown'))
    await expect(status).toContainText('No current reading')
    await change(page, '')
    await expect(status.locator('dd').first()).toHaveText('Homed')
  }
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1360, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(status).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (process.env.FARM_STATUS_SHOTS)
      await page.screenshot({ path: process.env.FARM_STATUS_SHOTS + '/fixture-' + width + '.png' })
  }
  await expect(page.locator('html')).not.toHaveAttribute('data-intent', 'unexpected')
  await page.evaluate(() => localStorage.setItem('farm.language', 'zh-Hans'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole('tab', { name: '控制', exact: true }).click()
  const chinese = page.getByRole('region', { name: '原装中控状态' })
  await expect(page.locator('.status-strip')).toContainText('控制阶段')
  await expect(chinese.locator('dd')).toHaveText(['已回位', '关闭', '无', '行走', '未检测到', '未连接'])
  await expect(page.getByRole('button', { name: '停止不可用' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '接管控制' })).toBeDisabled()
  await expect(page.locator('.summary dd').first()).toHaveText('7.3 V')
  if (process.env.FARM_STATUS_SHOTS)
    await page.screenshot({ path: process.env.FARM_STATUS_SHOTS + '/fixture-zh.png' })
})

test('already paired hardware with a pre-readback Bridge offers an upgrade', async ({ page }) => {
  await fixture(page, true)
  const status = page.getByRole('region', { name: 'Original console status' })
  await expect(status).toContainText('Bridge 0.1.0')
  await expect(status.locator('dd')).toHaveCount(0)
  await status.getByRole('button', { name: 'Upgrade Bridge' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName('Connect nearby')
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await expect(dialog.locator('input[type=password]')).toHaveCount(0)
  const discover = dialog.getByRole('button', { name: 'Find nearby ducks' })
  await expect(discover).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await discover.click()
  await dialog.getByRole('button', { name: /Pip.*Authenticated LAN.*#AAAAAA/ }).click()
  await expect(dialog.getByLabel('SSH user and local IP')).toHaveValue('192.0.2.5')
  await expect(dialog.getByRole('button', { name: 'Check identity' })).toBeEnabled()
  await expect(dialog.locator('input[type=password]')).toHaveCount(0)
})

test('paired Mac finds Bridge maintenance on fallback and retries LAN before offering controls', async ({
  page,
}) => {
  await fixture(page, false, true, true)
  await expect(page.getByRole('button', { name: 'Upgrade Bridge', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Device settings' }).click()
  await page.getByRole('button', { name: 'Upgrade or manage Bridge' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('run preflight')
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: 'Control', exact: true }).click()
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-upgraded')))
  const take = page.getByRole('button', { name: 'Take control' })
  await expect(take).toBeDisabled()
  await expect(page.locator('.pilot-pad')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-offline')))
  await expect(page.locator('.status-strip')).toContainText('No data')
  await expect(page.locator('.control-access')).toContainText('choose Retry above')
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Retry LAN connection' })).toHaveCount(0)
  await expect(take).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-online')))
  await page.getByRole('button', { name: 'Retry LAN connection' }).click()
  await expect(page.locator('.drive-bar')).toContainText('Authenticated LAN')
  await expect(take).toBeDisabled()
  await page.getByRole('button', { name: 'Enroll this Mac' }).click()
  await expect(dialog).toContainText('#AAAAAA')
  const enable = dialog.getByRole('checkbox', { name: 'Enable on-site controls from this Mac' })
  await expect(enable).toBeVisible()
  await expect(enable).not.toBeChecked()
  await expect(dialog.getByLabel('SSH username')).toHaveValue('radxa')
  const check = dialog.getByRole('button', { name: 'Check identity' })
  await expect(check).toBeDisabled()
  await enable.check()
  await dialog.getByRole('checkbox', { name: /I am next to/ }).check()
  await check.click()
  await dialog.getByRole('checkbox', { name: /Trust this verified/ }).check()
  await dialog.getByLabel('SSH password').fill('fixture-ssh')
  await dialog.getByRole('button', { name: 'Run preflight' }).click()
  const review = dialog.getByRole('button', { name: 'Review enrollment' })
  await expect(review).toBeDisabled()
  await expect(dialog.getByRole('alert')).toContainText('Mac enrollment unavailable')
  await expect(
    dialog.getByRole('button', { name: /Repair Bridge|Pair this terminal|Uninstall Bridge/ }),
  ).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Check again' }).click()
  await review.click()
  await expect(dialog).toContainText('Enable on-site controls from this Mac')
  const confirm = dialog.getByRole('button', { name: 'Confirm Mac enrollment' })
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /I am on site/ }).check()
  await dialog.getByLabel('sudo password on the duck').fill('fixture-sudo')
  await confirm.click()
  await expect(dialog).toContainText('Enrollment confirmed by Bridge.')
  await dialog.getByRole('button', { name: 'Back to Control' }).click()
  await expect(take).toBeEnabled()
  await expect(page.locator('.pilot-pad')).toBeVisible()
  await expect(page.locator('.pilot-key.start')).toBeDisabled()
  await expect(page.locator('html')).not.toHaveAttribute('data-intent', 'unexpected')
})

test('an enrolled Mac upgrades 0.2.0 from Control without binding again or taking control', async ({
  page,
}) => {
  await fixture(page, false, true, false, true)
  await expect(
    page
      .getByRole('region', { name: 'Original console status' })
      .getByRole('button', { name: 'Upgrade Bridge' }),
  ).toBeVisible()
  await page.getByRole('tab', { name: 'Control', exact: true }).click()
  const upgrade = page.getByRole('button', { name: 'Upgrade Bridge', exact: true })
  await expect(page.locator('.pilot-pad')).toBeVisible()
  await expect(page.locator('.control-access')).toContainText('25%')
  await upgrade.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName('Upgrade Bridge')
  await expect(dialog).toContainText('#AAAAAA')
  await expect(dialog).toContainText('disconnect the physical gamepad')
  const enabled = dialog.getByRole('checkbox', { name: 'Enable on-site controls from this Mac' })
  await expect(enabled).not.toBeChecked()
  await expect(dialog.getByLabel('SSH username')).toHaveValue('radxa')
  await enabled.check()
  await dialog.getByRole('checkbox', { name: /I am next to/ }).check()
  await dialog.getByRole('button', { name: 'Check identity' }).click()
  await dialog.getByRole('checkbox', { name: /Trust this verified/ }).check()
  await dialog.getByLabel('SSH password').fill('fixture-ssh')
  await dialog.getByRole('button', { name: 'Run preflight' }).click()
  await expect(dialog).toContainText('0.2.0 → 0.2.1')
  const proceed = dialog.getByRole('button', { name: 'Upgrade Bridge', exact: true })
  await expect(proceed).toBeDisabled()
  await expect(
    dialog.getByRole('button', { name: /Pair this terminal|Repair Bridge|Uninstall Bridge/ }),
  ).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Check again' }).click()
  await proceed.click()
  await expect(dialog).toContainText('Enable on-site controls from this Mac')
  await expect(proceed).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /I am on site/ }).check()
  await dialog.getByLabel('sudo password on the duck').fill('fixture-sudo')
  await proceed.click()
  await expect(dialog).toContainText('Bridge 0.2.1')
  await expect(dialog).toContainText('Enrollment confirmed by Bridge.')
  await dialog.getByRole('button', { name: 'Back to Control' }).click()
  await expect(upgrade).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Take control' })).toBeEnabled()
  await expect(page.locator('.pilot-key.start')).toBeDisabled()
  await expect(page.locator('html')).not.toHaveAttribute('data-intent', 'unexpected')
})
