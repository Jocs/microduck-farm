import { expect, type Locator, type Page, test } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Duck } from '../../src/core/protocol'

// Only exercise the local UI against a synthetic read-only transport.
async function fixture(
  page: Page,
  old = false,
  onsiteMac = true,
  fallback = false,
  previous?:
    | '0.2.0'
    | '0.2.1'
    | '0.3.0'
    | '0.3.1'
    | '0.3.2'
    | '0.4.0'
    | '0.4.1'
    | '0.4.2'
    | '0.4.3'
    | '0.4.4'
    | '0.4.5',
) {
  const id = 'a'.repeat(32)
  const duck: Duck = {
    ...new Device(id, 'pip', 1).d,
    simulated: false,
    app: '1.0.377',
    firmware: 'build-control.141',
    bridge: previous ?? (old ? '0.1.0' : '0.1.1'),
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
        bridge: upgrade ? d.bridge : '0.4.6',
        target: '0.4.6',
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
                  originalDrive: d.bridge !== '0.2.0',
                  blocked: '',
                  pending: '',
                  input: '',
                  remainingMs: 0,
                  notice: '',
                }
              }
              if (mode === 'occupied') state.owner = 'occupied'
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
    { d: duck, onsiteMac, fallback, upgrade: !!previous },
  )
  await page.goto('/app')
}
const change = (page: Page, mode: string) =>
  page.evaluate((v) => {
    document.documentElement.dataset.fixture = v
  }, mode)

async function landscapeHealth(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Health', exact: true }).click()
}
const services = (page: Page) => page.getByRole('region', { name: 'ZERO & services', exact: true })
const reading = (section: Locator, label: string) =>
  section.getByText(label, { exact: true }).locator('..').locator('dd')
const flags = [
  'HOME position',
  'Walking policy',
  'Autonomous behavior',
  'Joystick mode',
  'Console input',
  'Physical gamepad',
]
async function expectFlags(section: Locator, values: string[], labels = flags) {
  for (const [i, label] of labels.entries()) await expect(reading(section, label)).toHaveText(values[i])
}
async function expectNoConsolePanel(page: Page) {
  const name = /^(Original console status|原装中控状态)$/
  await expect(page.getByRole('region', { name })).toHaveCount(0)
  await expect(page.getByRole('heading', { name })).toHaveCount(0)
}

test('read-only hardware reports current console flags and expires stale data', async ({ page }) => {
  // This scenario also exercises native phone rotation and the landscape menu.
  await page.addInitScript(() => {
    Object.assign(window, { __FARM_MOBILE__: true })
  })
  await fixture(page)
  const status = services(page)
  await expect(status).toBeVisible()
  await expectNoConsolePanel(page)
  await expect(reading(status, 'Bridge')).toContainText('0.1.1')
  await expect(status.getByRole('button', { name: 'Upgrade Bridge' })).toBeVisible()
  const phone = await page.context().newPage()
  await phone.addInitScript(() => {
    Object.assign(window, { __FARM_MOBILE__: true })
  })
  await fixture(phone, false, false)
  const readonly = services(phone)
  await expect(readonly).toBeVisible()
  await expectNoConsolePanel(phone)
  await expect(readonly.getByRole('button', { name: 'Upgrade Bridge' })).toHaveCount(0)
  await phone.close()
  await expect(page.locator('.card-state span').first()).toHaveText('7.3 V')
  await expect(page.locator('.summary dd').first()).toHaveText('7.3 V')
  const volts = page.locator('.joints tbody td:nth-child(6)')
  await expect(volts.nth(0)).toHaveText('7.3')
  await expect(volts.nth(1)).toHaveText('7.0')
  await expect(volts.nth(2)).toHaveText('—')
  await expectFlags(status, ['Homed', 'Off', 'None', 'Drive', 'Not detected', 'Not connected'])
  await expect(page.getByRole('button', { name: 'Stop unavailable' })).toBeDisabled()
  const cameraBehavior = page
    .locator('.readings div')
    .filter({ has: page.getByText('Behavior', { exact: true }) })
    .locator('dd')
  await change(page, 'behavior')
  await expect(reading(status, 'Autonomous behavior')).toHaveText('Football')
  await expect(cameraBehavior).toHaveText('Football')
  await change(page, 'missing')
  await expect(cameraBehavior).toHaveText('Unknown')
  await change(page, '')
  await page.getByRole('tab', { name: 'Control' }).click()
  await expect(page.locator('.summary dd').first()).toHaveText('7.3 V')
  await expect(page.getByRole('button', { name: 'Take control' })).toBeDisabled()
  await expectNoConsolePanel(page)
  await expect(status).toHaveCount(0)
  const access = page.locator('.control-access')
  await expect(access.getByRole('button', { name: 'Upgrade Bridge' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop unavailable' })).toHaveAttribute(
    'title',
    'Use the original console to stop.',
  )
  await expect(page.locator('.primary-monitor .pose')).toBeVisible()
  await expect(page.locator('.pose canvas')).toHaveAccessibleName('Reference pose · no live feedback')
  await expect(page.locator('.camera')).toContainText('No video source from Bridge')
  await expect(page.locator('.screens video, .camera canvas')).toHaveCount(0)
  await page.getByRole('button', { name: 'Swap', exact: true }).click()
  await expect(page.locator('.primary-monitor .camera')).toBeVisible()
  await expect(page.locator('.secondary-monitor .pose')).toBeVisible()
  await page.getByRole('button', { name: 'Swap', exact: true }).click()
  await page.keyboard.press('w')
  await page.getByRole('tab', { name: 'Health', exact: true }).click()
  await change(page, 'changed')
  await expectFlags(status, ['Not homed', 'On', 'None', 'Body', 'In use', 'Not connected'])
  for (const mode of ['stale', 'missing']) {
    await change(page, mode)
    await expectFlags(status, Array(6).fill('Unknown'))
    await expect(status).toContainText('No current reading')
    await change(page, '')
    await expect(reading(status, 'HOME position')).toHaveText('Homed')
  }
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1360, 900],
  ]) {
    await page.setViewportSize({ width, height })
    // Rotating a phone opens Control, with the other tabs in Menu.
    if (width === 844) {
      await landscapeHealth(page)
    }
    await expect(status).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.getByRole('tab', { name: 'Control', exact: true }).click()
    await expect(access).toBeVisible()
    await expectNoConsolePanel(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (process.env.FARM_STATUS_SHOTS)
      await page.screenshot({ path: process.env.FARM_STATUS_SHOTS + '/fixture-' + width + '.png' })
    if (width === 844) {
      await landscapeHealth(page)
    } else await page.getByRole('tab', { name: 'Health', exact: true }).click()
  }
  await expect(page.locator('html')).not.toHaveAttribute('data-intent', 'unexpected')
  await page.evaluate(() => localStorage.setItem('farm.language', 'zh-Hans'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole('tab', { name: '健康', exact: true }).click()
  const chinese = page.getByRole('region', { name: 'ZERO 与服务', exact: true })
  await expectFlags(
    chinese,
    ['已回位', '关闭', '无', '行走', '未检测到', '未连接'],
    ['HOME 回位', '步行策略', '自主行为', '摇杆模式', '原中控输入', '实体手柄'],
  )
  await expectNoConsolePanel(page)
  await page.getByRole('tab', { name: '控制', exact: true }).click()
  await expect(page.locator('.status-strip')).toContainText('控制阶段')
  await expectNoConsolePanel(page)
  await expect(page.getByRole('button', { name: '停止不可用' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '接管控制' })).toBeDisabled()
  await expect(page.locator('.summary dd').first()).toHaveText('7.3 V')
  if (process.env.FARM_STATUS_SHOTS)
    await page.screenshot({ path: process.env.FARM_STATUS_SHOTS + '/fixture-zh.png' })
})

test('already paired hardware with a pre-readback Bridge offers an upgrade', async ({ page }) => {
  await fixture(page, true)
  const status = services(page)
  await expect(reading(status, 'Bridge')).toContainText('0.1.0')
  await expectNoConsolePanel(page)
  for (const label of flags) await expect(reading(status, label)).toHaveCount(0)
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
  const review = dialog.getByRole('button', { name: 'Continue to enrollment confirmation' })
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

for (const previous of [
  '0.2.0',
  '0.2.1',
  '0.3.0',
  '0.3.1',
  '0.3.2',
  '0.4.0',
  '0.4.1',
  '0.4.2',
  '0.4.3',
  '0.4.4',
  '0.4.5',
] as const) {
  test(
    'an enrolled Mac upgrades ' + previous + ' from Control without binding again or taking control',
    async ({ page }) => {
      await fixture(page, false, true, false, previous)
      const status = services(page)
      await expect(status.getByRole('button', { name: 'Upgrade Bridge' })).toBeVisible()
      await expect(reading(status, 'Active input')).toHaveText('Not detected')
      await page.getByRole('tab', { name: 'Control', exact: true }).click()
      const upgrade = page.getByRole('button', { name: 'Upgrade Bridge', exact: true })
      await expect(page.locator('.pilot-pad')).toBeVisible()
      await expectNoConsolePanel(page)
      const state = page.locator('.pilot-state')
      await expect(state.locator('dt')).toHaveText(['HOME', 'Walking policy', 'Joystick mode'])
      const values = state.locator('dd')
      await expect(values).toHaveText(['Homed', 'Off', 'Drive'])
      await change(page, 'changed')
      await expect(values).toHaveText(['Not homed', 'On', 'Body'])
      await change(page, '')
      await expect(values).toHaveText(['Homed', 'Off', 'Drive'])
      const reason = {
        '0.2.0': '25%',
        '0.2.1': 'live joint feedback',
        '0.3.0': 'Upgrade to Bridge 0.4.6 to fix sit/stand and add left kicks.',
        '0.3.2': 'independent iOS control',
        '0.4.0': 'Mac and iPhone pairing',
        '0.4.1': 'restrict control to the authenticated LAN',
        '0.4.2': 'restrict control to the authenticated LAN',
        '0.4.3': 'restrict control to the authenticated LAN',
        '0.4.4': 'restrict control to the authenticated LAN',
        '0.4.5': 'restrict control to the authenticated LAN',
        '0.3.1': 'voltage and servo temperature when protection ends control',
      }
      await expect(page.locator('.control-access')).toContainText(reason[previous])
      if (previous === '0.3.0' || previous === '0.3.1') {
        await change(page, 'occupied')
        await expect(upgrade).toHaveCount(0)
        await change(page, '')
      }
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
      await expect(dialog).toContainText(previous + ' → 0.4.6')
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
      await expect(dialog).toContainText('Bridge 0.4.6')
      await expect(dialog).toContainText('Enrollment confirmed by Bridge.')
      await dialog.getByRole('button', { name: 'Back to Control' }).click()
      await expect(upgrade).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Take control' })).toBeEnabled()
      await expect(page.locator('.pilot-key.start')).toBeDisabled()
      await expect(page.locator('html')).not.toHaveAttribute('data-intent', 'unexpected')
    },
  )
}
