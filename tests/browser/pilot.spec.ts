import { expect, type Page, test } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Command, Duck } from '../../src/core/protocol'

// UI test with an in-memory IPC stub. It cannot open the native client or
// reach a device. V377 wire behavior is covered separately on loopback.
async function onsite(page: Page, original = false, gamepad = false) {
  const id = 'b'.repeat(32)
  const d: Duck = {
    ...new Device(id, 'pip', 1).d,
    app: '1.0.377',
    firmware: '65d6914-feetech-ft6-control.141',
    simulated: false,
    reportedJoints: 15,
    bridge: gamepad ? '0.3.0' : original ? '0.2.1' : '0.2.0',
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
      originalDrive: original,
      gamepad,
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
  await page.addInitScript((duck) => {
    localStorage.setItem('farm.language', 'zh-Hans')
    localStorage.setItem(
      'farm.devices.1',
      JSON.stringify({
        current: duck.id,
        profiles: [
          { id: duck.id, name: 'Pip', skin: 'pip', level: 'native', link: 'bridge', lastSeen: 1 },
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
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        transformCallback: () => 1,
        invoke: async (
          op: string,
          args: {
            id: string
            session?: string
            generation?: number
            options?: { originalDrive: boolean; quick: boolean; gamepad: boolean }
            command?: Command
          },
        ) => {
          if (op === 'local_open')
            return {
              available: true,
              session: sid,
              onsiteMac: true,
              consoleUrl: 'http://192.168.223.208:8091/',
            }
          if (op === 'local_close') return
          const m = duck.motionReport
          const p = duck.pilot
          if (!m || !p) throw new Error('fixture')
          if (op === 'local_status') {
            if (p.gamepad)
              p.padSkills = m.policyEnabled
                ? ['ground_pick', 'roulade', 'kick_right', 'sit_toggle', 'play_dead']
                : ['power_hold', 'torque_off']
            const now = performance.now() + 2000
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
            const { physical, supply } = document.documentElement.dataset
            if (physical === 'yes' || supply) {
              return structuredClone({
                type: 'state',
                duck: {
                  ...duck,
                  ...(supply ? JSON.parse(supply) : {}),
                  now,
                  sampled: now,
                  motionReport: { ...m, gamepad: physical === 'yes' },
                  pilot: {
                    ...p,
                    blocked: supply
                      ? 'Check servo temperature and voltage on site.'
                      : 'Release other inputs and select walking mode in the original console.',
                  },
                },
              })
            }
            const { unknownMode } = document.documentElement.dataset
            if (unknownMode) {
              return structuredClone({
                type: 'state',
                duck: {
                  ...duck,
                  now,
                  sampled: now - (stale ? 1200 : 0),
                  motionReport: { ...m, input: '', controlled: unknownMode === 'busy' },
                  pilot: {
                    ...p,
                    blocked: 'Release other inputs and select walking mode in the original console.',
                  },
                },
              })
            }
            return structuredClone({
              type: 'state',
              duck: { ...duck, now, sampled: now - (stale ? 1200 : 0) },
            })
          }
          if (op === 'local_authorize') {
            if (args.id !== duck.id || args.session !== sid || args.generation !== duck.gen)
              throw new Error('wrong session')
            if (
              args.options?.originalDrive !== !!p.originalDrive ||
              args.options.gamepad !== !!p.gamepad ||
              args.options.quick !== !!p.quickConfirm
            )
              throw new Error('wrong approval scope')
            add(args.options.quick ? 'confirm' : 'authorize')
            if (document.documentElement.dataset.cancel === 'yes')
              throw 'Mac authorization cancelled or expired.'
            authorized = true
            return
          }
          if (op !== 'local_intent' || !args.command) throw new Error('unsupported stub request')
          const c = args.command
          if (c.op === 'claim' && authorized && c.data.confirm) {
            if (
              c.data.value !== (p.gamepad ? 'gamepad-v377' : p.originalDrive ? 'kissqy-v377' : undefined)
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
          } else if (p.gamepad && c.op === 'drive' && c.data.confirm && c.data.value) {
            if (c.data.value === 'play_dead') p.input = 'play_dead'
            add(c.data.value + (c.data.enable ? '_press' : '_hold'))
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
            p.quickConfirm = p.originalDrive && p.released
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
  }, d)
  await page.goto('/app')
  await page.getByRole('tab', { name: '控制', exact: true }).click()
  await expect(page.getByRole('region', { name: '模拟手柄' })).toBeVisible()
}
async function approve(page: Page) {
  await page.getByRole('button', { name: '接管控制', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const allow = dialog.getByRole('button', { name: '在这台 Mac 上授权' })
  await expect(allow).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await allow.click()
}
const calls = (page: Page, pattern: RegExp) =>
  expect(page.locator('html')).toHaveAttribute('data-calls', pattern)
const shot = async (page: Page, name: string) => {
  if (process.env.FARM_PILOT_SHOTS)
    await page.screenshot({ path: process.env.FARM_PILOT_SHOTS + '/' + name + '.png' })
}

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
  await expect(page.locator('.pilot-tips')).toContainText('默认就是「操控」页')
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeDisabled()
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
  const copy = page.getByRole('button', { name: '复制地址' })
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
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.unknownMode
  })
  await expect(address).toHaveCount(0)
  await expect(page.getByRole('button', { name: '接管控制', exact: true })).toBeEnabled()
  await page.keyboard.press('w')
  await expect(page.locator('html')).not.toHaveAttribute('data-calls', /.+/)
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
  await expect(page.getByRole('dialog')).toContainText('授权已取消')
  await page.keyboard.press('Escape')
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
  await expect(page.locator('html')).not.toHaveAttribute('data-calls', /.+/)
  await take.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox').check()
  await supply(6.9, 33)
  await expect(dialog).toContainText('当前电压 6.9 V')
  await expect(dialog.getByRole('button', { name: '在这台 Mac 上授权' })).toBeDisabled()
  await expect(page.locator('html')).not.toHaveAttribute('data-calls', /.+/)
})

test('original range uses independent V377 axes and each recent claim needs a new native confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1320, height: 850 })
  await onsite(page, true)
  const take = page.getByRole('button', { name: '接管控制', exact: true })
  const start = page.locator('.pilot-key.start')
  const modal = page.getByRole('dialog')
  await expect(page.locator('.control-access')).toContainText('升级 Bridge')
  await page.evaluate(() => {
    document.documentElement.dataset.physical = 'yes'
  })
  await expect(page.locator('.pilot-tips')).toContainText('实体手柄已连接')
  await expect(take).toBeDisabled()
  await page.evaluate(() => {
    delete document.documentElement.dataset.physical
  })
  await take.click()
  await expect(modal).toContainText('连续操作不限时')
  await expect(modal).toContainText('5 分钟')
  await expect(modal).not.toContainText('最长 2 分钟')
  await shot(page, 'approval-021')
  await modal.getByRole('checkbox').check()
  await modal.getByRole('button', { name: '在这台 Mac 上授权' }).click()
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
  await take.click()
  await calls(page, /stop confirm$/)
  await expect(modal).toContainText('授权已取消')
  await expect(modal.getByRole('checkbox')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    delete document.documentElement.dataset.cancel
  })
  await take.click()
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
  await x.hover()
  await page.mouse.down()
  await calls(page, /roulade_press roulade_hold/)
  await page.mouse.up()
  await calls(page, /center$/)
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
