import { type ChildProcess, fork, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { test, expect, click, buttons, tab, take, dialog, origin, stage, shot } from './helpers'

type State = {
  type: 'stats' | 'snapshot'
  driving: boolean
  gen: number
  vel: { y: number }
  active: number
  peers: number
  encoded: number
}
type Init = { type: 'ready'; id: string; admin: string }

test.use({ hasTouch: true })

// The device fixture is never registered against a public service.
if (stage === 'local')
  test('10 full Web console, native-confirmed invite, peer video, low-speed motion, freeze, reconnect and revoke', async ({
    page,
    browserName,
  }, info) => {
    test.setTimeout(125000)
    const child = fork('./src/simulator/index.ts', ['Pip'], {
      execArgv: ['--import', 'tsx'],
      env: { ...process.env, FARM_ORIGIN: origin },
    })
    // Read the actual peer on each transition. The 1 Hz health report can
    // miss a short drive, or hold a camera fault for an extra second while
    // the RTP sender is paused. This IPC read never ticks or renews control.
    const snapshot = () =>
      new Promise<State>((resolve, reject) => {
        const done = (m: State | Init) => {
          if (m.type !== 'snapshot') return
          clearTimeout(timer)
          child.off('message', done)
          resolve(m)
        }
        const timer = setTimeout(() => {
          child.off('message', done)
          reject(new Error('No simulator snapshot'))
        }, 1000)
        child.on('message', done)
        child.send({ type: 'snapshot' })
      })
    const expectReleased = () => expect.poll(snapshot).toMatchObject({ driving: false, vel: { y: 0 } })
    let relay: ChildProcess | undefined
    try {
      const { admin, id } = await new Promise<Init>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('No simulator handshake')), 15000)
        child.on('message', (m: State | Init) => {
          if (m.type === 'ready') {
            clearTimeout(timer)
            resolve(m)
          }
        })
        child.once('error', reject)
        child.once('exit', () => {
          clearTimeout(timer)
          reject(new Error('Simulator quit'))
        })
      })
      const manager = async (op: string, body = {}) => {
        const r = await fetch(origin + '/api/v1/d/' + id + '/' + op, {
          method: 'POST',
          headers: {
            'X-Farm-Native': '1',
            Authorization: 'Bearer ' + admin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        })
        expect(r.status, op).toBe(200)
        return r.json() as Promise<{
          code: string
          pending: { claim: string } | null
          terminals: { id: string; manager: boolean }[]
        }>
      }
      // Chromium tests a direct path. WebKit on virtual Macs may have no usable
      // host candidates, so exercise a real loopback TURN server on that engine.
      if (browserName === 'webkit') {
        const credential = randomBytes(24).toString('hex')
        const server = spawn('./artifacts/relay', [], { env: { LOCAL_RELAY_SECRET: credential } })
        relay = server
        const endpoint = await new Promise<string>((resolve, reject) => {
          server.once('error', reject)
          server.once('exit', () => reject(new Error('Local TURN server exited before startup')))
          server.stdout.once('data', (data) => resolve(String(data).trim()))
        })
        expect(endpoint).toMatch(/^127\.0\.0\.1:\d+$/)
        await page.addInitScript(
          ({ endpoint, credential }) => {
            window.RTCPeerConnection = class extends RTCPeerConnection {
              constructor(config?: RTCConfiguration) {
                // Keep the real, authenticated TURN request. Replace only the public
                // STUN fallback at the browser's ICE boundary for this local test.
                if (!config?.iceServers?.some((s) => s.urls === 'stun:stun.cloudflare.com:3478'))
                  throw new Error('Expected the local Worker ICE configuration')
                super({
                  ...config,
                  iceTransportPolicy: 'relay',
                  iceServers: [
                    { urls: 'turn:' + endpoint + '?transport=udp', username: 'test', credential },
                  ],
                })
              }
            }
          },
          { endpoint, credential },
        )
      }
      await page.goto('/app/add')
      const { code } = await manager('issue')
      await dialog(page).getByRole('textbox', { name: 'Pairing code' }).fill(code)
      await click(page, 'Check invitation')
      await expect(dialog(page).getByRole('heading', { name: 'Pip' })).toBeVisible()
      await click(page, 'Request access')
      await expect.poll(async () => !!(await manager('terminals')).pending).toBe(true)
      const { pending } = await manager('terminals')
      if (!pending) throw new Error('Request disappeared')
      await manager('confirm', { claim: pending.claim })
      await expect(page.locator('.duck-title h1'), 'Guest approval').toHaveText('Pip')
      await expect
        .poll(async () => (await snapshot()).active, {
          message: 'Simulator WebRTC data channel',
          timeout: 30000,
        })
        .toBe(1)
      await expect(page.locator('.health-head')).toContainText('Simulated telemetry', { timeout: 30000 })
      await expect(page.locator('.duck-title .status')).toHaveText('Simulated')
      const path = relay ? 'TURN relay' : /Direct · (host pair|ICE)/
      await expect(page.locator('.health')).toContainText(path)
      expect(await snapshot()).toMatchObject({ active: 1, peers: 0 })
      await expect(page.locator('video')).toHaveCount(0)
      await expect(page.locator('.demo-banner')).toHaveCount(0)
      await tab(page, 'Control')
      await expect(buttons(page, 'Take control')).toBeDisabled()
      await click(page, 'Open camera')
      const video = page.locator('.camera video')
      await expect
        .poll(
          async () =>
            video.evaluateAll((all) =>
              all.some(
                (el) =>
                  (el as HTMLVideoElement).videoWidth === 480 &&
                  (el as HTMLVideoElement).currentTime > 0.15,
              ),
            ),
          { timeout: 30000 },
        )
        .toBe(true)
      await expect(buttons(page, 'Take control')).toBeEnabled()
      await expect(page.locator('.drive-bar .limit')).toHaveText(path)
      await expect(page.locator('.camera .view-label')).toContainText('WebRTC · simulated')
      await take(page)
      await page.locator('.screens').focus()
      await page.keyboard.down('w')
      await expect.poll(async () => (await snapshot()).vel.y).toBe(0.36)
      expect((await snapshot()).driving).toBe(true)
      await shot(page, info, 'standalone')
      await page.keyboard.up('w')
      await expect.poll(async () => (await snapshot()).vel.y).toBe(0)
      await click(page, 'Stop')
      await expectReleased()

      // The mobile shell sends these lifecycle events. Check the actual
      // remote peer state over both the direct path and the local TURN relay.
      const desktop = page.viewportSize()
      await page.setViewportSize({ width: 844, height: 390 })
      await take(page)
      const move = page.locator('[data-stick="move"]')
      await expect(move).toBeInViewport()
      const box = await move.boundingBox()
      if (!box) throw new Error('Missing movement stick')
      await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.2)
      await page.mouse.down()
      await expect.poll(async () => (await snapshot()).vel.y).toBeGreaterThan(0)
      await page.evaluate(() => window.dispatchEvent(new Event('farm-suspend')))
      await expectReleased()
      await page.mouse.up()
      await page.evaluate(() => window.dispatchEvent(new Event('farm-resume')))
      await expect(buttons(page, 'Take control')).toBeEnabled()
      expect((await snapshot()).driving).toBe(false)
      await take(page)
      await buttons(page, 'Stop').tap()
      await expectReleased()
      if (desktop) await page.setViewportSize(desktop)

      await take(page)
      await page.locator('.screens').focus()
      await page.keyboard.down('w')
      await expect.poll(async () => (await snapshot()).vel.y).toBe(0.36)
      child.send({ type: 'fault', value: 'Frozen video' })
      await expectReleased()
      await expect(page.locator('.camera .stale')).toContainText('Frozen video')
      await page.keyboard.up('w')
      child.send({ type: 'fault' })
      await expect(buttons(page, 'Take control')).toBeEnabled()
      expect((await snapshot()).driving).toBe(false)
      // Decode a continuously updating VP8 stream of buffered, older captures.
      // Telemetry and the control path stay live. A render callback alone must
      // never turn those captures into fresh video.
      await take(page)
      await page.locator('.screens').focus()
      await page.keyboard.down('w')
      await expect.poll(async () => (await snapshot()).vel.y).toBe(0.36)
      child.send({ type: 'delay-video' })
      await expect(page.locator('.camera .stale')).toContainText('Delayed video')
      const videoAt = await video.first().evaluate((el) => (el as HTMLVideoElement).currentTime)
      await expectReleased()
      await expect
        .poll(() => video.first().evaluate((el) => (el as HTMLVideoElement).currentTime))
        .toBeGreaterThan(videoAt + 0.2)
      await expect(buttons(page, 'Take control')).toBeDisabled()
      await shot(page, info, 'delayed-video')
      await page.keyboard.up('w')
      child.send({ type: 'live-video' })
      await expect(buttons(page, 'Take control')).toBeEnabled()
      const previous = await snapshot()
      expect(previous.driving).toBe(false)
      child.send({ type: 'disconnect' })
      await expect(page.locator('.status.offline')).toBeVisible()
      await expect(buttons(page, 'Take control')).toBeEnabled({ timeout: 32000 })
      await expect.poll(async () => (await snapshot()).active).toBe(1)
      await expect(page.locator('.drive-bar .limit')).toHaveText(path)
      const reconnected = await snapshot()
      expect(reconnected.gen).toBeGreaterThanOrEqual(previous.gen)
      expect(reconnected.driving).toBe(false)
      await click(page, 'Close video')
      await expect(video).toHaveCount(0)
      await expect.poll(async () => (await snapshot()).peers).toBe(0)
      await expect(buttons(page, 'Take control')).toBeDisabled()
      const { terminals } = await manager('terminals')
      const guest = terminals.find((t) => !t.manager)
      if (!guest) throw new Error('Guest not found')
      await manager('revoke', { terminal: guest.id })
      await expect(page.getByText(/authorization ended/)).toBeVisible()
      await expect.poll(async () => (await snapshot()).active).toBe(0)
      await expect(page.locator('.duck-card')).toHaveCount(0)
    } finally {
      if (relay?.pid && relay.exitCode === null && relay.signalCode === null) {
        const done = once(relay, 'exit')
        relay.kill()
        await done
      }
      if (child.exitCode === null && child.signalCode === null) {
        const done = once(child, 'exit')
        child.send({ type: 'close' })
        await done
      }
    }
  })
