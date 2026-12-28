import { expect, type Page, test } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Command, Duck, SupplyTrip } from '../../src/core/protocol'

// UI test with an in-memory IPC stub. It cannot open the native client or
// reach a device. V377 wire behavior is covered separately on loopback.
async function onsite(
  page: Page,
  original = false,
  gamepad = false,
  leftKick = false,
  trip?: SupplyTrip,
  ios = false,
) {
  await page.context().route(/:8091\//, (route) => route.abort())
  await page.route('**/api/**', (route) => route.abort())
  await page.routeWebSocket(/^wss:|:8091\//, (socket) => socket.close())
  const id = 'b'.repeat(32)
  const d: Duck = {
    ...new Device(id, 'pip', 1).d,
    app: '1.0.377',
    firmware: '65d6914-feetech-ft6-control.141',
    simulated: false,
    reportedJoints: 15,
    bridge: ios
      ? '0.4.0'
      : trip
        ? '0.3.2'
        : leftKick
          ? '0.3.1'
          : gamepad
            ? '0.3.0'
            : original
              ? '0.2.1'
              : '0.2.0',
    walk: false,
    home: false,
    ready: false,
    torque: false,
    phase: 'control',
    logs: [],
    viewers: [],
    volts: 7.3,
    pilot: {
      enrolled: true,
      ios,
      originalDrive: original,
      gamepad,
      leftKick,
      pending: '',
      notice: '',
      input: '',
      remainingMs: 0,
      blocked: '',
    },
    motionReport: {
      homed: false,
      policyEnabled: false,
      controlled: false,
      gamepad: false,
      input: 'drive',
      active: 'none',
      sourceAgeMs: 45,
    },
  }
  for (const joint of d.joints) joint.actual = null
  const fixture = { duck: d, trip, ios }
  await page.addInitScript(({ duck, trip, ios }) => {
    localStorage.setItem('farm.language', 'zh-Hans')
    localStorage.setItem(
      'farm.devices.1',
      JSON.stringify({
        current: duck.id,
        profiles: [
          {
            id: duck.id,
            name: 'Pip',
            skin: 'pip',
            level: ios ? 'operator' : 'native',
            link: 'bridge',
            lastSeen: 1,
          },
        ],
      }),
    )
    const sid = 'session-fixture'
    const calls: string[] = []
    const add = (s: string) => {
      calls.push(s)
      document.documentElement.dataset.calls = calls.join(' ')
    }
    let authorized = false
    let revision = 0
    Object.assign(window, {
      ...(ios ? { __FARM_IOS__: true, __FARM_MOBILE__: true } : { __FARM_MACOS__: true }),
      __TAURI_INTERNALS__: {
        transformCallback: () => 1,
        invoke: async (
          op: string,
          args: {
            id: string
            session?: string
            generation?: number
            options?: { originalDrive: boolean; quick: boolean; gamepad: boolean; leftKick: boolean }
            command?: Command
          },
        ) => {
          if (op === 'local_open')
            return {
              available: true,
              session: sid,
              onsiteMac: !ios,
              iosPilot: ios,
              consoleUrl: 'http://192.168.223.208:8091/',
            }
          if (op === 'phone_verify') return add('verify')
          if (op === 'local_close') return
          if (op === 'local_lock') {
            if (args.id !== duck.id || args.session !== sid) throw new Error('wrong lock scope')
            authorized = false
            document.documentElement.dataset.lockedRevision = String(++revision)
            return
          }
          if (
            op === 'local_prepare_webpad' ||
            op === 'local_open_console' ||
            op === 'local_cancel_webpad'
          ) {
            if (args.id !== duck.id || args.session !== sid || Object.keys(args).length !== 2) {
              add('wrong-scope')
              throw new Error('wrong console scope')
            }
            if (op === 'local_open_console') return add('open')
            if (op === 'local_cancel_webpad') {
              add('cancel')
              window.dispatchEvent(new Event('finish-prepare'))
              return
            }
            add('prepare')
            if (document.documentElement.dataset.unknownMode === 'slow')
              await new Promise<void>((resolve) =>
                window.addEventListener('finish-prepare', () => resolve(), { once: true }),
              )
            if (document.documentElement.dataset.unknownMode === 'yes') throw new Error('unavailable')
            // A successful IPC does not change the reported mode.
            return
          }
          const m = duck.motionReport
          const p = duck.pilot
          if (!m || !p) throw new Error('fixture')
          if (op === 'local_status') {
            if (p.gamepad)
              p.padSkills = m.policyEnabled
                ? ['ground_pick', 'roulade', 'kick_right', 'sit_toggle', 'play_dead']
                : ['power_hold', 'torque_off']
            if (p.leftKick && m.policyEnabled && document.documentElement.dataset.noLeft !== 'yes')
              p.padSkills?.push('kick_left')
            const now = performance.now() + 2000
            if (document.documentElement.dataset.trip && duck.owner === sid) {
              delete document.documentElement.dataset.trip
              duck.owner = ''
              duck.gen++
              m.controlled = false
              p.input = ''
              p.remainingMs = 0
              p.quickConfirm = p.released = false
              p.notice =
                trip?.inputReleased === false
                  ? 'Input release unconfirmed. Check the duck on site.'
                  : 'Check servo temperature and voltage on site.'
              // Live telemetry has recovered before the Mac receives this state.
              p.supplyTrip = trip
              duck.logs.push({
                time: now,
                source: 'bridge',
                level: 'warning',
                text: p.notice,
                supplyTrip: trip,
              })
              add('trip')
            }
            if (document.documentElement.dataset.idle === 'yes' && duck.owner === sid && !p.input) {
              delete document.documentElement.dataset.idle
              p.notice = 'Two minutes idle. Farm input released. Verify the duck on site.'
              p.remainingMs = 0
              p.quickConfirm = p.released = true
              duck.owner = ''
              duck.gen++
              add('idle')
            }
            const stale = document.documentElement.dataset.stale === 'yes'
            const { physical, supply, unknownMode } = document.documentElement.dataset
            if (physical === 'yes' || supply || unknownMode) {
              return structuredClone({
                type: 'state',
                duck: {
                  ...duck,
                  ...(supply ? JSON.parse(supply) : {}),
                  now,
                  sampled: now - (stale ? 1200 : 0),
                  motionReport: {
                    ...m,
                    gamepad: physical === 'yes',
                    input: unknownMode === 'head' ? 'head' : unknownMode ? '' : m.input,
                    controlled: unknownMode === 'busy' || m.controlled,
                  },
                  pilot: {
                    ...p,
                    blocked: supply
                      ? 'Check servo temperature and voltage on site.'
                      : 'Release other inputs and select walking mode in the original console.',
                  },
                },
              })
            }
            return structuredClone({
              type: 'state',
              duck: {
                ...duck,
                now,
                sampled: now - (stale ? 1200 : 0),
                motionReport: {
                  ...m,
                  sourceAgeMs: Number(document.documentElement.dataset.sourceAge || m.sourceAgeMs),
                },
              },
            })
          }
          if (op === 'local_authorize') {
            const initialRevision = revision
            if (args.id !== duck.id || args.session !== sid || args.generation !== duck.gen)
              throw new Error('wrong session')
            if (
              args.options?.originalDrive !== !!p.originalDrive ||
              args.options.gamepad !== !!p.gamepad ||
              args.options.leftKick !== !!p.leftKick ||
              args.options.quick !== !!p.quickConfirm
            )
              throw new Error('wrong approval scope')
            add(args.options.quick ? 'confirm' : 'authorize')
            if (document.documentElement.dataset.delayApproval === 'yes') {
              document.documentElement.dataset.delayApproval = 'pending'
              await new Promise<void>((resolve) =>
                window.addEventListener('finish-approval', () => resolve(), { once: true }),
              )
              delete document.documentElement.dataset.delayApproval
            }
            if (initialRevision !== revision || document.documentElement.dataset.cancel === 'yes')
              throw 'Mac authorization cancelled or expired.'
            authorized = true
            return
          }
          if (op !== 'local_intent' || !args.command) throw new Error('unsupported stub request')
          const c = args.command
          if (c.op === 'claim' && authorized && c.data.confirm) {
            if (
              c.data.value !==
              (p.leftKick
                ? 'gamepad-v377-lb'
                : p.gamepad
                  ? 'gamepad-v377'
                  : p.originalDrive
                    ? 'kissqy-v377'
                    : undefined)
            )
              throw new Error('wrong profile')
            authorized = false
            p.quickConfirm = false
            duck.owner = sid
            duck.gen++
            p.remainingMs = 120000
            p.released = false
            p.completed = ''
            p.notice = ''
            delete p.supplyTrip
            add('claim')
          } else if (c.op === 'action' && c.data.value === 'HOME' && c.data.confirm && !m.homed) {
            duck.home = m.homed = true
            p.completed = c.id
            add('home')
          } else if (c.op === 'walk' && c.data.confirm && m.homed) {
            duck.walk = m.policyEnabled = !!c.data.enable
            p.completed = c.id
            add(duck.walk ? 'walk' : 'hold')
          } else if (p.gamepad && c.op === 'action' && c.data.confirm && c.data.value) {
            add(c.data.value)
            const outcome = document.documentElement.dataset.sitOutcome
            if (c.data.value === 'sit_toggle' && outcome) {
              const reason = 'Gamepad model or binding unavailable. Check the original console.'
              if (outcome === 'unknown') {
                duck.owner = ''
                duck.gen++
                p.notice = reason
                p.released = false
                p.remainingMs = 0
              }
              return {
                type: 'receipt',
                receipt: { id: c.id, op: c.op, stage: outcome, reason, at: performance.now() },
              }
            }
          } else if (p.gamepad && c.op === 'drive' && c.data.confirm && c.data.value) {
            if (c.data.value === 'play_dead') p.input = 'play_dead'
            add(c.data.value + (c.data.enable ? '_press' : '_hold'))
            if (c.data.value === 'roulade' && document.documentElement.dataset.bindingFailure) {
              const reason = c.data.enable
                ? 'Gamepad model or binding unavailable. Check the original console.'
                : 'No active button press to renew.'
              return {
                type: 'receipt',
                receipt: { id: c.id, op: c.op, stage: 'rejected', reason, at: performance.now() },
              }
            }
          } else if (c.op === 'drive' && duck.owner === sid) {
            document.documentElement.dataset.axes = JSON.stringify([
              c.data.x || 0,
              c.data.y || 0,
              c.data.turn || 0,
            ])
            const moving = Object.values(c.data).some(Boolean)
            p.input = !moving
              ? ''
              : c.data.value === 'head'
                ? 'head'
                : c.data.value === 'call'
                  ? 'call'
                  : 'drive'
            m.controlled = !!p.input
            m.input = p.input === 'head' ? 'head' : 'drive'
            add(
              !p.input
                ? 'center'
                : p.input !== 'drive'
                  ? p.input
                  : c.data.y === 1
                    ? 'forward'
                    : c.data.turn
                      ? 'turn'
                      : 'move',
            )
          } else if (c.op === 'action' && c.data.value === 'Chirp') {
            add('chirp')
          } else if (c.op === 'stop' || c.op === 'release') {
            if (document.documentElement.dataset.delayRelease === 'yes') {
              add('releasing')
              await new Promise<void>((resolve) =>
                window.addEventListener('finish-release', () => resolve(), { once: true }),
              )
            }
            duck.owner = ''
            duck.gen++
            p.input = ''
            m.controlled = false
            m.input = 'drive'
            p.remainingMs = 0
            p.released = !document.documentElement.dataset.unknown
            p.quickConfirm = !ios && p.originalDrive && p.released
            p.notice = p.released
              ? 'Farm input released. Verify the duck on site.'
              : 'Input release unconfirmed. Check the duck on site.'
            add(c.op)
          } else if (c.op !== 'pulse') add('unexpected')
          return {
            type: 'receipt',
            receipt: {
              id: c.id,
              op: c.op,
              stage:
                c.op === 'stop' && !p.released
                  ? 'unknown'
                  : c.op === 'action' || c.op === 'walk'
                    ? 'accepted'
                    : 'executed',
              reason:
                c.op === 'stop'
                  ? p.notice
                  : c.data.value === 'Chirp'
                    ? 'Input accepted by the original console.'
                    : 'Waiting for original console feedback.',
              at: performance.now(),
            },
          }
        },
      },
    })
  }, fixture)
  await page.goto('/app')
  await page.getByRole('tab', { name: '控制', exact: true }).click()
  await expect(page.getByRole('region', { name: '模拟手柄' })).toBeVisible()
}
async function approve(page: Page) {
  await page.getByRole('button', { name: '接管控制', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
async function pendingApproval(page: Page, quick = false) {
  await page.evaluate(() => {
    document.documentElement.dataset.delayApproval = 'yes'
  })
  await approve(page)
  // React can paint the busy state before the native IPC module loads.
  // Wait for the test prompt to be listening before simulating an answer.
  await expect(page.locator('html')).toHaveAttribute('data-delay-approval', 'pending')
  await expect(page.locator('.pilot-tips')).toContainText(
    quick ? '请在 Mac 上确认本次接管' : '等待 Mac 验证',
  )
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeDisabled()
}
async function finishApproval(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('finish-approval')))
  await expect(page.locator('html')).not.toHaveAttribute('data-delay-approval')
}
const calls = (page: Page, pattern: RegExp) =>
  expect(page.locator('html')).toHaveAttribute('data-calls', pattern)
const shot = async (page: Page, name: string) => {
  if (process.env.FARM_PILOT_SHOTS)
    await page.screenshot({ path: process.env.FARM_PILOT_SHOTS + '/' + name + '.png' })
}

test('webpad preparation waits for live drive feedback and never takes control', async ({ page }) => {
  await onsite(page, true, true)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  await page.evaluate(() => {
    document.documentElement.dataset.unknownMode = 'waiting'
  })
  await calls(page, /^prepare$/)
  await expect(page.locator('.pilot-tips')).toContainText('正在检测摇杆模式…')
  await expect(take).toBeDisabled()
  await expect(page.locator('.pilot-address')).toHaveCount(0)
  await page.evaluate(() => {
    delete document.documentElement.dataset.unknownMode
  })
  await expect(page.locator('.pilot-state dd').last()).toHaveText('行走')
  await expect(take).toBeEnabled()
  await expect(page.locator('.pilot-key.start')).toBeDisabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await calls(page, /^prepare$/)
})

test('webpad preparation times out once and retries only on request', async ({ page }) => {
  await page.clock.install()
  await onsite(page, true)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  const retry = page.getByRole('button', { name: '重试检测', exact: true })
  await page.evaluate(() => {
    document.documentElement.dataset.unknownMode = 'waiting'
  })
  await calls(page, /^prepare$/)
  await expect(page.locator('.pilot-tips')).toContainText('摇杆模式未知')
  await expect(retry).toBeVisible()
  await page.clock.runFor(900)
  await calls(page, /^prepare$/)
  await expect(take).toBeDisabled()
  await retry.click()
  await calls(page, /^prepare prepare$/)
  await expect(take).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.unknownMode
  })
  await expect(take).toBeEnabled()
  await expect(retry).toHaveCount(0)
  await calls(page, /^prepare prepare$/)
})

test('webpad preparation is cancelled on tab change and ignores the late result', async ({ page }) => {
  await onsite(page, true)
  await page.evaluate(() => {
    document.documentElement.dataset.unknownMode = 'slow'
  })
  await calls(page, /^prepare$/)
  await page.getByRole('tab', { name: '健康', exact: true }).click()
  await calls(page, /^prepare cancel$/)
  await page.getByRole('tab', { name: '控制', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试检测', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeDisabled()
  await calls(page, /^prepare cancel$/)
})

test('webpad preparation skips other tabs, stale reports, busy inputs and known modes', async ({
  page,
}) => {
  await page.clock.install()
  await onsite(page, true)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  const noCalls = () => expect(page.locator('html')).not.toHaveAttribute('data-calls', /.+/)
  await page.getByRole('tab', { name: '健康', exact: true }).click()
  await page.evaluate(() => {
    document.documentElement.dataset.unknownMode = 'waiting'
  })
  await page.clock.runFor(900)
  await noCalls()
  await page.evaluate(() => {
    document.documentElement.dataset.stale = 'yes'
  })
  await page.clock.runFor(300)
  await page.getByRole('tab', { name: '控制', exact: true }).click()
  for (const state of ['stale', 'physical', 'busy', 'head']) {
    await page.evaluate((state) => {
      const { dataset } = document.documentElement
      dataset.stale = state === 'stale' ? 'yes' : 'no'
      dataset.physical = state === 'physical' ? 'yes' : 'no'
      dataset.unknownMode = state
    }, state)
    await page.clock.runFor(900)
    await expect(take).toBeDisabled()
    await expect(page.locator('.pilot-address')).toHaveCount(0)
    await noCalls()
  }
  await expect(page.locator('.pilot-state dd').last()).toHaveText('头部')
  // Even an unblocked drive report must be fresh.
  await page.evaluate(() => {
    delete document.documentElement.dataset.unknownMode
    document.documentElement.dataset.stale = 'yes'
  })
  await page.clock.runFor(900)
  await expect(take).toBeDisabled()
  await noCalls()
})

test('on-site gamepad requires native approval, verifies each stage and releases keyboard, sticks and triggers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1320, height: 850 })
  await onsite(page)
  const start = page.locator('.pilot-key.start')
  await expect(start).toBeDisabled()
  await expect(page.getByRole('button', { name: '升级 Bridge', exact: true })).toBeVisible()
  await expect(page.locator('.control-access')).toContainText('25%')
  await expect(page.locator('.drive-bar')).toContainText('等待授权')
  await expect(page.locator('.screens .pose')).toContainText('3D 参考模型')
  await expect(page.locator('.screens .camera')).toContainText('Bridge 未接入视频源')
  await expect(page.locator('.screens video, .camera canvas')).toHaveCount(0)
  await page.evaluate(() => {
    document.documentElement.dataset.unknownMode = 'yes'
  })
  await expect(page.locator('.pilot-tips')).toContainText('摇杆模式未知')
  await calls(page, /^prepare$/)
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeDisabled()
  const open = page.getByRole('button', { name: '打开原装中控', exact: true })
  await open.click()
  await calls(page, /^prepare open$/)
  const address = page.getByLabel('原装网页中控地址')
  await expect(address).toHaveValue('http://192.168.223.208:8091/')
  await expect(address).not.toBeEditable()
  await expect(address).toHaveCSS('background-color', 'rgb(20, 21, 30)')
  await expect(address).toHaveCSS('color', 'rgb(249, 248, 255)')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (url: string) => {
          if (document.documentElement.dataset.copied) throw new Error('blocked')
          document.documentElement.dataset.copied = url
        },
      },
    })
  })
  const copy = page.getByRole('button', { name: '复制地址', exact: true })
  await copy.click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', 'http://192.168.223.208:8091/')
  await expect(page.locator('.pilot-address')).toContainText('已复制')
  await copy.click()
  await expect(page.locator('.pilot-address')).toContainText('⌘C')
  await expect(address).toBeFocused()
  await page.evaluate(() => {
    document.documentElement.dataset.unknownMode = 'busy'
  })
  await expect(copy).toHaveCount(0)
  await expect(open).toHaveCount(0)
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.unknownMode
  })
  await expect(address).toHaveCount(0)
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeEnabled()
  await page.keyboard.press('w')
  await calls(page, /^prepare open$/)
  await approve(page)
  await calls(page, /authorize claim$/)
  await expect(start).toBeEnabled()
  await expect(page.locator('.pilot-time')).toHaveText('2:00')
  await expect(page.locator('.trigger.short')).toBeDisabled()
  await shot(page, 'home')
  await start.click()
  await expect(start).toContainText('启用行走')
  await expect(page.locator('.drive-bar')).toContainText('步行策略已关闭')
  await start.dispatchEvent('click', { detail: 2 })
  await calls(page, /claim home$/)
  await expect(page.locator('.pilot-keys')).toHaveAttribute('aria-disabled', 'true')
  await page.locator('.trigger.short').click()
  await calls(page, /claim home chirp$/)
  await page.locator('.trigger').first().focus()
  await page.keyboard.down('Space')
  await calls(page, /home chirp call( call)*$/)
  await page.keyboard.up('Space')
  await calls(page, /call center$/)
  await expect(start).toContainText('启用行走')
  await expect(start).toBeEnabled()
  await expect(page.locator('.trigger.short')).toBeEnabled()
  await expect(page.locator('.pilot-keys')).toHaveAttribute('aria-disabled', 'true')
  await shot(page, 'calls')
  await start.click()
  await expect(start).toContainText('关闭步行策略')
  await calls(page, /call center walk$/)
  await expect(page.locator('.drive-bar')).toContainText('行走输入上限 25%')
  await expect(page.locator('.receipt')).toContainText('原装中控状态已更新')
  await shot(page, 'pad')
  const keys = page.locator('.pilot-keys')
  await keys.click()
  await page.keyboard.down('w')
  await calls(page, /forward$/)
  await page.keyboard.up('w')
  await calls(page, /center$/)
  await page.keyboard.down('e')
  await calls(page, /turn$/)
  await page.keyboard.up('e')
  await calls(page, /center$/)
  const lt = page.locator('.trigger').first()
  await lt.hover()
  await page.mouse.down()
  await calls(page, /call$/)
  await page.mouse.up()
  await calls(page, /call center$/)
  await page.locator('.trigger.short').click()
  await calls(page, /chirp$/)
  await expect(page.locator('.receipt')).toContainText('原装中控已接受输入')
  await expect(page.locator('.receipt .spin')).toHaveCount(0)
  await page.getByRole('button', { name: /切换头部/ }).click()
  const stick = page.locator('[data-stick="move"]')
  const bounds = await stick.boundingBox()
  if (!bounds) throw new Error('no joystick')
  await page.mouse.move(bounds.x + 0.77 * bounds.width, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await calls(page, /head$/)
  await shot(page, 'head')
  await page.getByRole('button', { name: '摇杆回中' }).evaluate((el) => (el as HTMLButtonElement).click())
  await calls(page, /head center$/)
  await page.mouse.move(bounds.x + 0.35 * bounds.width, bounds.y + bounds.height / 2)
  await calls(page, /head center$/)
  await page.mouse.up()
  await calls(page, /head center$/)
  await page.evaluate(() => {
    document.documentElement.dataset.delayRelease = 'yes'
  })
  await page.getByRole('button', { name: '停止', exact: true }).click()
  await calls(page, /releasing$/)
  await expect(page.locator('.drive-bar')).toContainText('等待停止')
  await expect(start).toBeDisabled()
  await expect(lt).toBeDisabled()
  await expect(page.locator('.trigger.short')).toBeDisabled()
  await expect(page.locator('.pilot-keys')).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')
  await calls(page, /head center releasing$/)
  await page.evaluate(() => {
    delete document.documentElement.dataset.delayRelease
    window.dispatchEvent(new Event('finish-release'))
  })
  await calls(page, /stop$/)
  await expect(page.getByRole('button', { name: '停止不可用' })).toBeDisabled()
  await page.keyboard.press('w')
  await calls(page, /stop$/)
  await expect(page.locator('html')).not.toHaveAttribute('data-calls', /unexpected/)
  await approve(page)
  await expect(page.locator('.pilot-time')).toBeVisible()
  await page.evaluate(() => {
    document.documentElement.dataset.unknown = 'yes'
  })
  await page.keyboard.press('Escape')
  await calls(page, /claim stop$/)
  await expect(page.getByRole('button', { name: '接管控制' })).toBeDisabled()
  await page.getByRole('button', { name: '我已在现场确认机身停稳' }).click()
  await expect(page.getByRole('button', { name: '接管控制' })).toBeEnabled()
  await calls(page, /claim stop$/)
})

test('on-site Mac cancellation, stale status and blur do not regain authority', async ({ page }) => {
  await onsite(page)
  await page.evaluate(() => {
    document.documentElement.dataset.cancel = 'yes'
  })
  await approve(page)
  await calls(page, /^authorize$/)
  await expect(page.locator('.pilot-tips')).toContainText('授权已取消')
  await page.evaluate(() => {
    document.documentElement.dataset.stale = 'yes'
    delete document.documentElement.dataset.cancel
  })
  await expect(page.getByRole('button', { name: '接管控制' })).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.stale
  })
  await approve(page)
  await expect(page.locator('.pilot-time')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await calls(page, /release$/)
  await expect(page.locator('.pilot-time')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('farm-resume')))
  await calls(page, /^authorize authorize claim release$/)
  for (const width of [980, 720, 390]) {
    await page.setViewportSize({ width, height: 850 })
    await expect(page.locator('.pilot-pad')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await shot(page, 'pad-' + width)
  }
})

test('leaving Control or opening another panel invalidates pending Mac approval', async ({ page }) => {
  await onsite(page, true)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  await pendingApproval(page)
  await page.getByRole('tab', { name: '健康', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-locked-revision', '1')
  await finishApproval(page)
  await page.getByRole('tab', { name: '控制', exact: true }).click()
  await expect(take).toBeEnabled()
  await calls(page, /^authorize$/)
  await pendingApproval(page)
  await page.getByRole('button', { name: '实体手柄', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-locked-revision', '2')
  await finishApproval(page)
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(take).toBeEnabled()
  await calls(page, /^authorize authorize$/)
  await pendingApproval(page)
  await page.locator('.desktop-switcher').click()
  await expect(page.locator('.desktop-picker')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-locked-revision', '3')
  await finishApproval(page)
  await page.keyboard.press('Escape')
  await expect(take).toBeEnabled()
  await calls(page, /^authorize( authorize){2}$/)
  await pendingApproval(page)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('farm-suspend'))
    window.dispatchEvent(new Event('farm-resume'))
  })
  await expect(page.locator('html')).toHaveAttribute('data-locked-revision', '4')
  await finishApproval(page)
  await expect(take).toBeEnabled()
  await calls(page, /^authorize( authorize){3}$/)
  await approve(page)
  await expect(page.locator('.pilot-time')).toBeVisible()
  await calls(page, /^authorize( authorize){4} claim$/)
  await page.keyboard.press('Escape')
  await calls(page, /claim stop$/)
})

test('takeover explains both low voltage and a connected gamepad until both clear', async ({ page }) => {
  await onsite(page, true)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  const tips = page.locator('.pilot-tips')
  const supply = (volts: number | null, hottest: number | null, physical = false) =>
    page.evaluate(
      ({ volts, hottest, physical }) => {
        const { dataset } = document.documentElement
        dataset.supply = JSON.stringify({ volts, hottest })
        dataset.physical = physical ? 'yes' : 'no'
      },
      { volts, hottest, physical },
    )
  await supply(6.800000000000001, 33, true)
  await expect(take).toBeDisabled()
  await expect(page.locator('.authority')).toContainText('暂不可接管')
  await expect(tips).toContainText('当前电压 6.8 V。Farm 接管要求 7.0–8.5 V。')
  await expect(page.locator('.pilot-address')).toHaveCount(0)
  await expect(tips).toContainText('实体手柄已连接')
  await expect(tips).not.toContainText('温度')
  await expect(take).toHaveAttribute('title', (await tips.innerText()).trim())
  await expect(take).toHaveAccessibleDescription(/6\.8 V.*实体手柄/)
  await shot(page, 'supply-blocked')
  await supply(6.8, 33)
  await expect(tips).not.toContainText('实体手柄')
  await expect(take).toBeDisabled()
  await supply(7.4, 60)
  await expect(tips).toContainText('舵机最高温度 60 °C')
  await expect(tips).not.toContainText('电压')
  await supply(null, null)
  await expect(tips).toContainText('暂无电压读数。')
  await expect(tips).toContainText('暂无舵机温度读数。')
  await supply(8.6, 61, true)
  await expect(tips).toContainText(/8\.6 V.*61 °C.*实体手柄/)
  await page.evaluate(() => {
    delete document.documentElement.dataset.supply
  })
  await expect(tips).not.toContainText('电压')
  await expect(tips).toContainText('实体手柄已连接')
  await expect(take).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.physical
    document.documentElement.dataset.unknownMode = 'yes'
  })
  await expect(take).toBeDisabled()
  await expect(page.locator('.pilot-address')).toBeVisible()
  await shot(page, 'webpad')
  for (const width of [390, 980, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const address = page.getByLabel('原装网页中控地址')
    const copy = page.getByRole('button', { name: '复制地址', exact: true })
    await expect(copy).toBeVisible()
    await expect
      .poll(async () => {
        const [field, button] = await Promise.all([address.boundingBox(), copy.boundingBox()])
        return (
          !!field &&
          !!button &&
          field.x >= 0 &&
          button.x + button.width <= width &&
          Math.abs(field.y - button.y) < 5
        )
      })
      .toBe(true)
    if (width === 390) await shot(page, 'webpad-narrow')
  }
  await page.evaluate(() => {
    document.documentElement.dataset.stale = 'yes'
  })
  await expect(page.locator('.pilot-address')).toHaveCount(0)
  await expect(take).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.unknownMode
    delete document.documentElement.dataset.stale
  })
  await expect(take).toBeEnabled()
  await expect(page.locator('.authority')).toContainText('等待授权')
  await calls(page, /^prepare$/)
  await pendingApproval(page)
  await supply(6.99, 33)
  await expect(tips).toContainText('当前电压 6.99 V')
  await expect(page.locator('.numbers').first()).toContainText('6.99 V')
  await finishApproval(page)
  await expect(page.locator('html')).toHaveAttribute('data-locked-revision', '1')
  await expect(take).toBeDisabled()
  await expect(tips).toContainText('当前电压 6.99 V')
  await calls(page, /^prepare authorize$/)
})

test('original range uses independent V377 axes and each recent claim needs a new native confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1320, height: 850 })
  await onsite(page, true)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  const start = page.locator('.pilot-key.start')
  await expect(page.locator('.control-access')).toContainText('升级 Bridge')
  await page.evaluate(() => {
    document.documentElement.dataset.physical = 'yes'
  })
  await expect(page.locator('.pilot-tips')).toContainText('实体手柄已连接')
  await expect(take).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.physical
  })
  await pendingApproval(page)
  await calls(page, /^authorize$/)
  await take.evaluate((element) => (element as HTMLButtonElement).click())
  await calls(page, /^authorize$/)
  await shot(page, 'approval-021')
  await finishApproval(page)
  await calls(page, /^authorize claim$/)
  await expect(page.locator('.pilot-time')).toContainText('空闲释放 2:00')
  await start.click()
  await expect(start).toContainText('启用行走')
  await start.click()
  await expect(page.locator('.drive-bar')).toContainText('原装全行程')
  await shot(page, 'range-021')
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [1320, 850],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    const stick = page.locator('[data-stick="move"]')
    await expect
      .poll(async () => {
        const bounds = await stick.boundingBox()
        return bounds ? bounds.y + bounds.height : Infinity
      })
      .toBeLessThan(height - 12)
  }

  const html = page.locator('html')
  for (const [x, y, turn] of [
    [0, 1, 0],
    [0, -1, 0],
    [-1, 0, 0],
    [1, 0, 0],
    [0, 0, -1],
    [0, 0, 1],
    [0.5, 0.5, 0],
    [1.6, 0, 0],
    [0, 0, -1.6],
    [0.08, 0, 0],
  ]) {
    const stick = page.locator(turn ? '[data-stick="look"]' : '[data-stick="move"]')
    await stick.scrollIntoViewIfNeeded()
    const b = await stick.boundingBox()
    if (!b) throw new Error('no stick')
    const cx = b.x + b.width / 2,
      cy = b.y + b.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + ((x || turn) * b.width) / 2, cy - (y * b.height) / 2)
    const axes = JSON.parse((await html.getAttribute('data-axes')) || '[]') as number[]
    expect(axes).toHaveLength(3)
    const meter = page.locator('.pilot-axes')
    if (y === 1) {
      await expect(meter).toContainText('前进')
      await expect(meter).toContainText('中控检测到输入')
      await shot(page, 'active-021')
    }
    if (x === 0.5) {
      await expect(meter).toContainText('右移')
      await expect(meter).toContainText('前进')
    }
    if (x === 0.08) await expect(meter).toHaveCount(0)
    for (const [i, v] of [x, y, turn].entries()) {
      if (Math.abs(v) < 0.1) expect(axes[i]).toBe(0)
      else expect(Math.abs(axes[i] - Math.max(-1, Math.min(1, v)))).toBeLessThan(0.035)
    }
    await page.mouse.up()
    await expect(html).toHaveAttribute('data-axes', '[0,0,0]')
  }
  await page.keyboard.press('Escape')
  await calls(page, /stop$/)
  await expect(page.locator('.pilot-tips')).toContainText('无需再次输入密码')
  await page.evaluate(() => {
    document.documentElement.dataset.cancel = 'yes'
  })
  await pendingApproval(page, true)
  await calls(page, /stop confirm$/)
  await finishApproval(page)
  await expect(page.locator('.pilot-tips')).toContainText('授权已取消')
  await page.evaluate(() => {
    delete document.documentElement.dataset.cancel
  })
  await approve(page)
  await calls(page, /stop confirm confirm claim$/)
  await expect(page.locator('.pilot-time')).toContainText('空闲释放')
  await page.evaluate(() => {
    document.documentElement.dataset.idle = 'yes'
  })
  await calls(page, /claim idle$/)
  await expect(take).toBeEnabled()
  await expect(page.locator('.pilot-time')).toHaveCount(0)
  await expect(page.locator('.receipt')).toContainText('空闲已满 2 分钟')
  await page.keyboard.press('w')
  await calls(page, /claim idle$/)
})

test('a rejected sit action explains the binding failure without ending the authorized session', async ({
  page,
}) => {
  await onsite(page, true, true)
  await approve(page)
  const start = page.locator('.pilot-key.start')
  await start.click()
  await expect(start).toContainText('启用行走')
  await start.click()
  await page.evaluate(() => {
    document.documentElement.dataset.sitOutcome = 'rejected'
  })
  await page.locator('.pad-dpad .down').click()
  const reason = '未确认手柄动作模型或按键映射'
  await expect(page.locator('.pilot-tips')).toContainText(reason)
  await expect(page.getByText(reason, { exact: false })).toHaveCount(1)
  await expect(page.locator('.drive-bar')).toContainText('本次已授权')
  await expect(page.locator('.banner.error')).toHaveCount(0)
  await expect(start).toBeEnabled()
  await calls(page, /walk sit_toggle$/)
  await page.locator('.trigger.short').click()
  await expect(page.locator('.receipt')).toContainText('原装中控已接受输入')
  await expect(page.getByText(reason, { exact: false })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await calls(page, /walk sit_toggle chirp stop$/)
})

test('an uncertain sit action keeps the stop lock until observation and requires a fresh claim', async ({
  page,
}) => {
  await onsite(page, true, true)
  await approve(page)
  const start = page.locator('.pilot-key.start')
  await start.click()
  await expect(start).toContainText('启用行走')
  await start.click()
  await page.evaluate(() => {
    document.documentElement.dataset.sitOutcome = 'unknown'
  })
  await page.locator('.pad-dpad .down').click()
  const reason = '未确认手柄动作模型或按键映射'
  const warning = page.locator('.banner.error')
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  const confirm = page.getByRole('button', { name: '我已在现场确认机身停稳' })
  await expect(warning).toContainText('驾驶已锁定')
  await expect(warning).toContainText(reason)
  await expect(warning).toContainText('重新接管')
  await expect(page.getByText(reason, { exact: false })).toHaveCount(1)
  await expect(page.locator('.drive-bar')).toContainText('驾驶已锁定')
  await expect(take).toBeDisabled()
  await expect(start).toBeDisabled()
  await expect(confirm).toBeVisible()
  await page.evaluate(() => {
    document.documentElement.dataset.unknownMode = 'busy'
  })
  await expect(confirm).toHaveCount(0)
  await expect(warning).toContainText(reason)
  await page.evaluate(() => {
    delete document.documentElement.dataset.unknownMode
  })
  await confirm.click()
  await expect(warning).toHaveCount(0)
  await expect(page.getByText(reason, { exact: false })).toHaveCount(0)
  await expect(take).toBeEnabled()
  await expect(start).toBeDisabled()
  await page.keyboard.press('w')
  await calls(page, /walk sit_toggle$/)
  await approve(page)
  await expect(start).toBeEnabled()
  await calls(page, /walk sit_toggle authorize claim$/)
  await page.keyboard.press('Escape')
  await calls(page, /claim stop$/)
})

async function triggerProtection(page: Page) {
  await page.evaluate(() => {
    document.documentElement.dataset.trip = 'yes'
  })
  await calls(page, /trip$/)
  return page.locator('#stop-warning')
}

test('a play-dead supply trip retains the captured readings and requires a new authorization', async ({
  page,
}) => {
  await onsite(page, true, true, true, { volts: 6.8, hottest: 36, inputReleased: true })
  await approve(page)
  const start = page.locator('.pilot-key.start')
  await start.click()
  await expect(start).toContainText('启用行走')
  await start.click()
  await page.locator('.pad-dpad .left').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '确认装死' }).click()
  await calls(page, /play_dead_press play_dead_hold/)
  const warning = await triggerProtection(page)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  await expect(warning).toContainText('驾驶已锁定')
  await expect(warning).toContainText('Farm 输入已释放')
  await expect(warning).not.toContainText('停止未确认')
  await expect(warning).toContainText('电压过低 6.8 V')
  await expect(warning).toContainText('最高舵机温度 36 °C')
  await expect(warning).not.toContainText('7.3 V')
  await expect(warning).toContainText('重新接管')
  await expect(take).toBeDisabled()
  await expect(start).toBeDisabled()
  await shot(page, 'supply-trip')
  await warning.getByRole('button', { name: '我已在现场确认机身停稳' }).click()
  await expect(warning).toHaveCount(0)
  await expect(take).toBeEnabled()
  await expect(start).toBeDisabled()
  await calls(page, /trip$/)
  await approve(page)
  await expect(start).toBeEnabled()
  await calls(page, /trip authorize claim$/)
  await page.keyboard.press('Escape')
  await calls(page, /claim stop$/)
  await page.getByRole('tab', { name: '日志' }).click()
  await page.getByRole('searchbox', { name: '搜索事件' }).fill('6.8')
  const log = page.locator('.log-line.warning')
  await expect(log).toContainText('电压过低 6.8 V')
  await expect(log).toContainText('最高舵机温度 36 °C')
  await expect(log).toContainText('Farm 输入已释放')
})

test('a missing release receipt stays prominent alongside both supply faults', async ({ page }) => {
  await onsite(page, true, true, true, { volts: 8.6, hottest: 60, inputReleased: false })
  await approve(page)
  await expect(page.locator('.pilot-time')).toBeVisible()
  const warning = await triggerProtection(page)
  await expect(warning).toContainText('停止未确认')
  await expect(warning).toContainText('电压过高 8.6 V')
  await expect(warning).toContainText('最高舵机温度过高 60 °C')
  await expect(warning).not.toContainText('Farm 输入已释放')
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeDisabled()
  await shot(page, 'supply-release-unconfirmed')
})

test('missing trip readings are never replaced by the current telemetry', async ({ page }) => {
  await onsite(page, true, true, true, { volts: null, hottest: null, inputReleased: true })
  await approve(page)
  await expect(page.locator('.pilot-time')).toBeVisible()
  const warning = await triggerProtection(page)
  await expect(warning).toContainText('电压读数缺失')
  await expect(warning).toContainText('舵机温度读数缺失')
  await expect(warning).not.toContainText('7.3 V')
})

test('an old Bridge supply notice cannot establish the release result or trip values', async ({
  page,
}) => {
  await onsite(page, true, true, true)
  await approve(page)
  await expect(page.locator('.pilot-time')).toBeVisible()
  const legacy = await triggerProtection(page)
  await expect(legacy).toContainText('驾驶已锁定')
  await expect(legacy).toContainText('缺少触发时的读数')
  await expect(legacy).not.toContainText(/7\.3 V|Farm 输入已释放|停止未确认/)
})

test('v3 gamepad gates new actions, checks support and cancels a held Select without a tap', async ({
  page,
}) => {
  await onsite(page, true, true)
  const pad = page.locator('.pilot-face')
  const start = pad.locator('.start')
  const pick = pad.locator('.pad-buttons .down')
  const x = pad.locator('.pad-buttons .left')
  const select = pad.locator('.select')
  await expect(pad.locator('.trigger:not(.short)')).toHaveAccessibleName('LT 按住长叫')
  await expect(pad.locator('.short')).toHaveAccessibleName('RT 短叫')
  await expect(pad.locator('.bumper')).toHaveAccessibleName('RB 右脚踢')
  await expect(select).toHaveAccessibleName('Select 卸力 / 关机')
  await expect(pick).toBeDisabled()
  await approve(page)
  await calls(page, /authorize claim$/)
  await start.click()
  await expect(start).toContainText('启用行走')
  await expect(pick).toBeDisabled()
  await select.click()
  const dialog = page.getByRole('dialog')
  const power = dialog.locator('.power-hold')
  await expect(power).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await power.focus()
  await page.keyboard.down('Space')
  await calls(page, /power_hold_press power_hold_hold/)
  await page.keyboard.up('Space')
  await calls(page, /center$/)
  await dialog.locator('header button').click()
  await start.click()
  await expect(start).toContainText('关闭步行策略')
  await expect(select).toBeDisabled()
  await expect(pad.locator('.pad-buttons .right')).toBeDisabled()
  await pick.click()
  await pad.locator('.bumper').click()
  await pad.locator('.pad-dpad .down').click()
  await calls(page, /ground_pick kick_right sit_toggle$/)
  await page.evaluate(() => {
    document.documentElement.dataset.bindingFailure = 'yes'
  })
  await x.hover()
  await page.mouse.down()
  await calls(page, /roulade_press roulade_hold/)
  await page.mouse.up()
  await calls(page, /center$/)
  await expect(page.locator('.receipt.warn')).toContainText('按键映射')
  await pad.locator('.pad-dpad .left').click()
  const play = dialog.getByRole('button', { name: '确认装死' })
  await expect(play).toBeDisabled()
  await expect(dialog).toContainText('可能导致卸力')
  await dialog.getByRole('checkbox').check()
  await play.click()
  await calls(page, /play_dead_press play_dead_hold/)
  await pad.locator('.center').click()
  await calls(page, /center$/)
  await expect(page.locator('html')).not.toHaveAttribute('data-calls', /torque_off|unexpected/)
  await page.keyboard.press('Escape')
  await calls(page, /stop$/)
})

test('v4 gamepad scopes the left kick and sends one play-dead edge through a complete hold', async ({
  page,
}) => {
  await onsite(page, true, true, true)
  const pad = page.locator('.pilot-face')
  const left = pad.getByRole('button', { name: 'LB 左脚踢', exact: true })
  const right = pad.getByRole('button', { name: 'RB 右脚踢', exact: true })
  const start = pad.locator('.start')
  await expect(left).toBeDisabled()
  await approve(page)
  await calls(page, /^authorize claim$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await start.click()
  await expect(start).toContainText('启用行走')
  await expect(left).toBeDisabled()
  await page.evaluate(() => {
    document.documentElement.dataset.noLeft = 'yes'
  })
  await start.click()
  await expect(right).toBeEnabled()
  await expect(left).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.noLeft
  })
  await expect(left).toBeEnabled()
  await shot(page, 'lb-rb')
  await left.click()
  await right.click()
  await calls(page, /walk kick_left kick_right$/)
  await pad.locator('.pad-dpad .left').click()
  const dialog = page.getByRole('dialog')
  const play = dialog.getByRole('button', { name: '确认装死' })
  await expect(play).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await play.click()
  await calls(page, /play_dead_press play_dead_hold/)
  await expect(left).toBeDisabled()
  await page.setViewportSize({ width: 1360, height: 820 })
  await page.locator('.desktop-toggle').click()
  await page.locator('.cockpit .expand').click()
  await page.locator('.cockpit .expand').click()
  await expect(left).toBeDisabled()
  await expect(page.locator('html')).toHaveAttribute('data-calls', /play_dead_hold center$/, {
    timeout: 8000,
  })
  const log = (await page.locator('html').getAttribute('data-calls'))?.split(' ') ?? []
  expect(log.filter((op) => op === 'play_dead_press')).toHaveLength(1)
  expect(log.filter((op) => op === 'center')).toHaveLength(1)
  expect(log.filter((op) => op === 'play_dead_hold').length).toBeGreaterThan(10)
  await expect(left).toBeEnabled()
  await expect(page.getByRole('button', { name: '释放控制' })).toBeVisible()
  await page.keyboard.press('Escape')
  await calls(page, /center stop$/)
})

test('iOS waits for fresh motion feedback after approval and never reuses a timed-out approval', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await onsite(page, true, true, true, undefined, true)
  await page.evaluate(() => {
    document.documentElement.dataset.sourceAge = '550'
  })
  // The stub polls every 220 ms. This sample is valid for preview but too
  // old to start the independent pad checks.
  await page.waitForTimeout(350)
  await approve(page)
  await calls(page, /^verify authorize$/)
  await expect(page.locator('html')).toHaveAttribute('data-locked-revision', '1')
  await expect(page.getByText('没有收到足够新的运动反馈，未申请接管。')).toBeVisible()
  await approve(page)
  await calls(page, /^verify authorize verify authorize$/)
  await page.evaluate(() => {
    delete document.documentElement.dataset.sourceAge
  })
  await calls(page, /^verify authorize verify authorize claim$/)
  await page.getByRole('button', { name: '释放控制', exact: true }).click()
  await calls(page, /claim release$/)
})

test('paired iOS uses the virtual pad with per-session approval and drops control on suspension', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await onsite(page, true, true, true, undefined, true)
  await expect(page.locator('.ios .pilot-pad')).toBeVisible()
  await expect(page.locator('.ios-readonly')).toHaveCount(0)
  await approve(page)
  await calls(page, /verify authorize claim/)
  await expect(page.locator('.ios-header .stop')).toBeVisible()
  await shot(page, 'ios-phone')
  await page.locator('.pilot-key.start').click()
  await calls(page, /home/)
  await expect(page.locator('.pilot-state dd').first()).toHaveText('已回位')
  await page.locator('.pilot-key.start').click()
  await calls(page, /walk/)
  await page.evaluate(() => window.dispatchEvent(new Event('farm-suspend')))
  await calls(page, /stop/)
  await page.evaluate(() => window.dispatchEvent(new Event('farm-resume')))
  await approve(page)
  await calls(page, /stop.*verify authorize claim/)
  await page.setViewportSize({ width: 844, height: 390 })
  await calls(page, /release/)
  await shot(page, 'ios-landscape')
})

test('iOS connection details distinguish the control path from a closed camera', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await onsite(page, true, true, true, undefined, true)
  await page.getByRole('tab', { name: '健康', exact: true }).click()
  await page.locator('.ios-health').getByRole('button', { name: /^连接/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('控制路径', { exact: true })).toBeVisible()
  await expect(dialog.getByText('已认证的局域网', { exact: true })).toBeVisible()
  await expect(dialog.getByText('视频路径', { exact: true })).toBeVisible()
  await expect(dialog.getByText('视频未开启', { exact: true })).toBeVisible()
})
