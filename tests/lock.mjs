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
const pending = new Map()
let n = 0,
  buffer = '',
  sessionId
function send(method, params = {}, session = sessionId) {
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
    browser.stdio[3].write(JSON.stringify({ method, params, id, sessionId: session }) + '\0')
  })
}
browser.stdio[4].setEncoding('utf8')
browser.stdio[4].on('data', (chunk) => {
  buffer += chunk
  while (buffer.includes('\0')) {
    const end = buffer.indexOf('\0'),
      m = JSON.parse(buffer.slice(0, end))
    buffer = buffer.slice(end + 1)
    pending.get(m.id)?.(m)
    pending.delete(m.id)
  }
})
async function evaluate(expression) {
  const { exceptionDetails, result } = await send('Runtime.evaluate', { expression, returnByValue: true })
  if (exceptionDetails) throw new Error('No page result: ' + exceptionDetails.text)
  return result.value
}
async function until(expression) {
  const deadline = performance.now() + 8000
  while (performance.now() < deadline) {
    if (await evaluate(expression)) return
    await wait(30)
  }
  const snapshot = await evaluate(
    '({locks:window.locks, cameraReleases:window.cameraReleases, duck:window.duck, ' +
      'hidden:document.hidden, focused:document.hasFocus(), driving:document.activeElement?.matches(".screens")})',
  )
  throw new Error('Unmet screen state ' + expression + ' ' + JSON.stringify(snapshot))
}
const result = { started: new Date(), stage, complete: false, samples: [] }
const save = () => writeFileSync('docs/evidence/lock-' + stage + '.json', JSON.stringify(result, null, 2))
try {
  result.browser = (await send('Browser.getVersion')).product
  const cover = (await send('Target.createTarget', { url: 'about:blank', background: true })).targetId
  const targetId = (await send('Target.getTargets')).targetInfos.find(
    (i) => i.type === 'page' && i.targetId !== cover,
  ).targetId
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
        window.locks = 0
        window.freezes = 0
        window.cameraReleases = 0
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) window.locks++
        })
        document.addEventListener('freeze', () => window.freezes++)
        window.button = (name) =>
          Array.from(document.querySelectorAll('button')).find(
            (b) => b.textContent.trim() === name && !b.disabled,
          )
        window.Worker = class extends Worker {
          constructor(...args) {
            super(...args)
            this.addEventListener('message', ({ data: { duck: d } }) => {
              if (d?.skin === 'pip') {
                if (window.duck?.viewers && !d.viewers.length) window.cameraReleases++
                window.duck = {
                  gen: d.gen,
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
  await until("!!window.button?.('Take control')")
  for (let i = 1; i <= 20; i++) {
    await evaluate("button('Take control').click()")
    await until("!!document.querySelector('dialog input[type=checkbox]')")
    await evaluate("document.querySelector('dialog input[type=checkbox]').click()")
    await until("!!button('Confirm control')")
    await evaluate("button('Confirm control').click()")
    // Ownership can arrive before React closes the confirmation dialog.
    // Dispatch the single keydown only when keyboard control is actually enabled.
    await until(
      "!!button('Release') && !document.querySelector('dialog[open]') && " +
        "!!document.querySelector('[data-stick=move]:not(.inactive)') && duck.viewers===1",
    )
    await evaluate("document.querySelector('.screens').focus({preventScroll:true})")
    await until("document.hasFocus() && document.activeElement?.matches('.screens')")
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'w',
      code: 'KeyW',
      windowsVirtualKeyCode: 87,
    })
    await until('duck.velocity>0&&duck.viewers===1')
    const before = await evaluate('duck')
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
    const after = await evaluate('({...duck,locks,freezes,cameraReleases,visible:!document.hidden})')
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
