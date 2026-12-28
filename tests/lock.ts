import { chromium } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
const stage = origin.startsWith('http://127.')
  ? 'local'
  : origin === 'https://microduckfarm.dev'
    ? 'production'
    : 'preview'
const folder = mkdtempSync(join(tmpdir(), 'duck-screen-'))
// Use a separate clean Chromium with a private CDP pipe. Playwright's automatic
// focus emulation otherwise keeps document.hidden false during a screen freeze.
const browser = spawn(
  chromium.executablePath(),
  [
    '--headless',
    '--user-data-dir=' + folder,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--remote-debugging-pipe',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
)
const done = once(browser, 'exit')
type DuckSnapshot = {
  gen: number
  owned: boolean
  viewers: number
  velocity: number
  zero: boolean
  time: number
  lastZero: number
}
type Counters = { locks: number; freezes: number; cameraReleases: number }
type Commands = {
  'Browser.getVersion': { product: string }
  'Target.createTarget': { targetId: string }
  'Target.getTargets': { targetInfos: { type: string; targetId: string }[] }
  'Target.attachToTarget': { sessionId: string }
  'Runtime.evaluate': {
    exceptionDetails?: { exception?: { description: string }; text: string }
    result: { value: unknown }
  }
}
type Reply = { error?: { message: string }; result: unknown }
const pending = new Map<number, (message: Reply) => void>()
const input = browser.stdio[3]
const output = browser.stdio[4]
assert.ok(input && 'write' in input && output && 'setEncoding' in output)
let n = 0,
  buffer = '',
  sessionId: string | undefined
const write = input.write.bind(input)
function send<K extends keyof Commands>(method: K, params?: object): Promise<Commands[K]>
function send(method: string, params?: object, session?: string): Promise<unknown>
function send(method: string, params = {}, session = sessionId) {
  const id = ++n
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('Timeout ' + method))
    }, 12500)
    pending.set(id, (m) => {
      clearTimeout(timer)
      if (m.error) reject(new Error(method + ' ' + m.error.message))
      else resolve(m.result)
    })
    write(JSON.stringify({ method, params, id, sessionId: session }) + '\0')
  })
}
output.setEncoding('utf8')
output.on('data', (chunk) => {
  buffer += chunk
  while (buffer.includes('\0')) {
    const end = buffer.indexOf('\0'),
      m = JSON.parse(buffer.slice(0, end))
    buffer = buffer.slice(end + 1)
    pending.get(m.id)?.(m)
    pending.delete(m.id)
  }
})
async function evaluate<T = unknown>(expression: string) {
  const { exceptionDetails, result } = await send('Runtime.evaluate', { expression, returnByValue: true })
  if (exceptionDetails)
    throw new Error(
      'No page result: ' + (exceptionDetails.exception?.description || exceptionDetails.text),
    )
  return result.value as T
}
async function until<T = boolean>(expression: string, timeout = 8000) {
  const deadline = performance.now() + timeout
  while (performance.now() < deadline) {
    const value = await evaluate<T>(expression)
    if (value) return value
    await wait(30)
  }
  const snapshot = await evaluate(
    '({locks:window.locks, cameraReleases:window.cameraReleases, duck:window.duck, ' +
      'hidden:document.hidden, focused:document.hasFocus(), driving:document.activeElement?.matches(".screens")})',
  )
  throw new Error('Unmet screen state ' + expression + ' ' + JSON.stringify(snapshot))
}
export type LockSample = {
  round: number
  locks: number
  freezes: number
  unsubscribed: boolean
  zero: boolean
  deviceDeltaMs: number
}
const result: {
  started: Date
  stage: string
  complete: boolean
  samples: LockSample[]
  browser?: string
} = { started: new Date(), stage, complete: false, samples: [] }
const save = () => writeFileSync('docs/evidence/lock-' + stage + '.json', JSON.stringify(result, null, 2))
try {
  result.browser = (await send('Browser.getVersion')).product
  const cover = (await send('Target.createTarget', { url: 'about:blank', background: true })).targetId
  const pageTarget = (await send('Target.getTargets')).targetInfos.find(
    (i) => i.type === 'page' && i.targetId !== cover,
  )
  assert.ok(pageTarget)
  const { targetId } = pageTarget
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
  const coverSession = (await send('Target.attachToTarget', { targetId: cover, flatten: true })).sessionId
  await send('Page.enable')
  await send('Page.bringToFront')
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source:
      '(' +
      (() => {
        // The controls below are located by their English labels.
        Object.defineProperty(navigator, 'languages', { value: ['en-US'] })
        const probe = window as typeof window &
          Counters & {
            duck?: DuckSnapshot
            button: (name: string) => HTMLButtonElement | undefined
            clickReady: (element?: HTMLButtonElement | HTMLInputElement) => boolean
            fresh: () => boolean | undefined
          }
        probe.locks = 0
        probe.freezes = 0
        probe.cameraReleases = 0
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) probe.locks++
        })
        document.addEventListener('freeze', () => probe.freezes++)
        probe.button = (name) =>
          Array.from(document.querySelectorAll('button')).find(
            (b) => b.textContent.trim() === name && !b.disabled,
          )
        // Check and click in the same renderer task. A stale sample can disable
        // a previously enabled control between two separate CDP calls.
        probe.clickReady = (element) => {
          if (!element || element.disabled || document.hidden || !document.hasFocus()) return false
          element.click()
          return true
        }
        probe.fresh = () =>
          probe.duck && performance.timeOrigin + performance.now() - probe.duck.time < 250
        probe.Worker = class extends Worker {
          constructor(...args: ConstructorParameters<typeof Worker>) {
            super(...args)
            this.addEventListener('message', ({ data: { duck: d } }) => {
              if (d?.skin === 'pip') {
                if (probe.duck?.viewers && !d.viewers.length) probe.cameraReleases++
                probe.duck = {
                  gen: d.gen,
                  owned: !!d.owner,
                  viewers: d.viewers.length,
                  velocity: d.vel.y,
                  zero: !d.owner && !d.mode && !d.action && !Object.values(d.vel).some(Boolean),
                  time: d.now,
                  lastZero: d.lastZero,
                }
              }
            })
          }
        }
      }).toString() +
      ')()',
  })
  await send('Page.navigate', { url: origin + '/app/demo' })
  // Let the initial 3D load settle before measuring the first active lease.
  await until(
    "!!window.button?.('Take control') && !document.querySelector('.screens .pose[data-renderer=loading]')",
    20000,
  )
  for (let i = 1; i <= 20; i++) {
    await until("fresh() && duck.zero && duck.viewers===1 && clickReady(button('Take control'))")
    await until("clickReady(document.querySelector('dialog[open] input[type=checkbox]'))")
    await until("fresh() && clickReady(button('Confirm control'))")
    // Ownership can arrive before React closes the confirmation dialog.
    // Dispatch the single keydown only when keyboard control is actually enabled.
    await until(
      "fresh() && duck.owned && !!button('Release') && !document.querySelector('dialog[open]') && " +
        "!!document.querySelector('[data-stick=move]:not(.inactive)') && duck.viewers===1",
    )
    await evaluate("document.querySelector('.screens').focus({preventScroll:true})")
    await until(
      "fresh() && duck.owned && document.hasFocus() && document.activeElement?.matches('.screens')",
    )
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'w',
      code: 'KeyW',
      windowsVirtualKeyCode: 87,
    })
    const before = await until<DuckSnapshot>(
      'fresh() && duck.owned && duck.velocity>0 && duck.viewers===1 && duck',
    )
    assert.ok(before.velocity > 0)
    await send('Emulation.setIdleOverride', { isUserActive: false, isScreenUnlocked: false })
    await send('Page.setWebLifecycleState', { state: 'frozen' })
    await wait(140)
    await send('Page.setWebLifecycleState', { state: 'active' })
    await send('Emulation.clearIdleOverride')
    await send('Page.bringToFront', {}, coverSession)
    await send('Page.bringToFront')
    await until('!document.hidden && document.hasFocus()')
    await until('duck.zero')
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'w',
      code: 'KeyW',
      windowsVirtualKeyCode: 87,
    })
    await until("!!button('Take control')")
    await until('duck.viewers===1&&cameraReleases>=' + i)
    const after = await evaluate<DuckSnapshot & Counters & { visible: boolean }>(
      '({...duck,locks,freezes,cameraReleases,visible:!document.hidden})',
    )
    assert.ok(after.visible && after.zero && after.gen > before.gen)
    assert.equal(after.locks, i)
    assert.equal(after.freezes, i)
    result.samples.push({
      round: i,
      locks: after.locks,
      freezes: after.freezes,
      unsubscribed: after.cameraReleases >= i,
      zero: after.zero,
      deviceDeltaMs: Math.round(after.lastZero - before.time),
    })
    save()
  }
  result.complete = true
  console.log(result.browser + ' · 20 locked screen and freeze cycles, 20 releases')
} finally {
  save()
  browser.kill('SIGTERM')
  await done
  rmSync(folder, { recursive: true, force: true })
}
