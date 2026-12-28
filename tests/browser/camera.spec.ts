import { expect, type Page, test as base } from '@playwright/test'
import { Device } from '../../src/core/device'
import type { Duck } from '../../src/core/protocol'
import type { VideoSignal } from '../../src/web/bridge-video'
import { stage } from './helpers'
import { loopbackTurn } from './loopback-turn'

const test = base.extend({
  page: async ({ page }, use) => {
    const stop = stage === 'local' ? await loopbackTurn(page, 'camera') : undefined
    try {
      await use(page)
    } finally {
      await stop?.()
    }
  },
})

async function cameraFixture(page: Page) {
  const id = 'd'.repeat(32)
  const duck: Duck = {
    ...new Device(id, 'pip', 1).d,
    simulated: false,
    app: '1.0.377',
    bridge: '0.3.0',
    camera: 'off',
    viewers: [],
    ready: false,
  }
  await page.addInitScript((d) => {
    localStorage.setItem(
      'farm.devices.1',
      JSON.stringify({
        current: d.id,
        profiles: [{ id: d.id, name: 'Pip', skin: 'pip', lastSeen: 1, level: 'native', link: 'bridge' }],
      }),
    )
    let peer: RTCPeerConnection | undefined
    let stream: MediaStream | undefined
    let timer = 0
    let revision = 0
    let pictureWidth = 304
    window.addEventListener('fixture-source-failed', () => {
      // Bridge can report a failure before the old peer disconnects.
      d.camera = 'failed'
    })
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args?: { id: string; session: string; request: VideoSignal }) => {
          const state = document.documentElement.dataset
          if (cmd === 'local_open') return { available: true, session: 'fixture' }
          if (cmd === 'local_status') {
            const now = Math.floor(performance.now()) + 1000
            return { type: 'state', duck: { ...d, now, sampled: now } }
          }
          if (cmd === 'local_intent') state.intent = 'unexpected'
          if (cmd !== 'local_camera' || args?.id !== d.id || args?.session !== 'fixture')
            throw Error('Unexpected bridge command')
          const request = args.request
          if (request.type !== 'camera' || request.revision <= revision)
            throw Error('Invalid video session')
          revision = request.revision
          const result = { type: 'camera', revision }
          if (!request.enable) {
            clearInterval(timer)
            for (const track of stream?.getTracks() || []) track.stop()
            peer?.close()
            d.camera = 'off'
            d.viewers = []
            state.camera = 'closed'
            return result
          }
          if (
            !request.sdp ||
            !/m=video /.test(request.sdp.sdp || '') ||
            !/a=recvonly/.test(request.sdp.sdp || '') ||
            /m=audio |m=application /.test(request.sdp.sdp || '')
          )
            throw Error('Not a video-only offer')
          if (state.camera === 'unavailable') return result
          state.camera = 'opening'
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')
          if (!ctx) throw Error('Fixture canvas unavailable')
          pictureWidth += 16
          canvas.width = pictureWidth
          canvas.height = 180
          timer = window.setInterval(() => {
            ctx.fillStyle = 'rgb(40,155,190)'
            ctx.fillRect(0, 0, canvas.width, 180)
            ctx.fillStyle = 'white'
            ctx.fillRect(Math.floor(performance.now() / 4) % 300, 40, 16, 40)
          }, 40)
          stream = canvas.captureStream(24)
          peer = new RTCPeerConnection({ iceServers: [] })
          await peer.setRemoteDescription(request.sdp)
          peer.addTrack(stream.getVideoTracks()[0], stream)
          await peer.setLocalDescription(await peer.createAnswer())
          if (peer.iceGatheringState !== 'complete') {
            const pc = peer
            await new Promise<void>((resolve) => {
              pc.onicegatheringstatechange = () => {
                if (pc.iceGatheringState === 'complete') resolve()
              }
              setTimeout(resolve, 1500)
            })
          }
          d.camera = 'on'
          d.viewers = ['fixture']
          state.camera = 'streaming'
          return { ...result, sdp: peer.localDescription?.toJSON() }
        },
      },
    })
  }, duck)
  await page.goto('/app')
}

test('desktop video persists across layout changes and closes on leaving Control', async ({ page }) => {
  await cameraFixture(page)
  await page.getByRole('tab', { name: 'Control' }).click()
  const open = page.getByRole('button', { name: 'Open camera' })
  const state = page.locator('html')
  await expect(page.locator('.primary-monitor .pose')).toBeVisible()
  await expect(page.locator('.secondary-monitor')).toBeHidden()
  await expect(state).not.toHaveAttribute('data-camera')
  await open.click()
  const video = page.locator('.camera video')
  await expect(page.locator('.primary-monitor .camera video')).toHaveJSProperty('videoWidth', 320)
  const stream = await video.evaluateHandle((el) => (el as HTMLVideoElement).srcObject)
  await page.getByRole('button', { name: /^Rotate video/ }).click()
  await page.getByRole('button', { name: 'Swap', exact: true }).click()
  await expect(page.locator('.secondary-monitor .camera video')).toBeVisible()
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  for (const [width, height] of [
    [844, 390],
    [390, 844],
    [1320, 850],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(page.locator('.desktop-title h1')).toHaveText('Control')
    await expect(page.locator('.rotate-video')).toContainText('180°')
    expect(await video.evaluate((el, s) => (el as HTMLVideoElement).srcObject === s, stream)).toBe(true)
  }
  await stream.dispose()
  await page.getByRole('tab', { name: 'Health' }).click()
  await expect(state).toHaveAttribute('data-camera', 'closed')
  await page.getByRole('tab', { name: 'Control' }).click()
  await expect(open).toBeVisible()
  await expect(video).toHaveCount(0)
  await expect(state).not.toHaveAttribute('data-intent')
})

test('mobile Bridge video is opt-in, closes on demand and never requests motion', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { __FARM_MOBILE__: true })
  })
  await cameraFixture(page)
  await page.getByRole('tab', { name: 'Control' }).click()
  const video = page.locator('.camera video')
  const open = page.getByRole('button', { name: 'Open video' })
  const rotate = page.getByRole('button', { name: /^Rotate video/ })
  const layout = () =>
    video.evaluate((el) => {
      const style = getComputedStyle(el)
      const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform)
      const angle = (Math.round((Math.atan2(matrix.b, matrix.a) * 180) / Math.PI) + 360) % 360
      const box = el.getBoundingClientRect()
      const frame = el.closest('.camera')?.getBoundingClientRect()
      const edges = ['left', 'right', 'top', 'bottom'] as const
      const fills = frame && edges.every((edge) => Math.abs(box[edge] - frame[edge]) <= 1)
      return { angle, fills, objectFit: style.objectFit }
    })
  const expectRotation = async (angle: number) => {
    await expect(rotate).toContainText(new RegExp('(?:^|[^0-9])' + angle + '°'))
    await expect.poll(layout, { timeout: 1500 }).toEqual({ angle, fills: true, objectFit: 'contain' })
  }
  // A peer can be sending even when the client discarded its answer.
  // Verify a decoded frame on every new connection, including after a retry.
  const expectPicture = async (width: number) => {
    await expect(page.locator('html')).toHaveAttribute('data-camera', 'streaming')
    await expect(video).toHaveJSProperty('videoWidth', width)
    await expect(page.locator('.camera .video-rate')).toContainText('Frame age unknown')
  }
  await expect(open).toBeVisible()
  await expect(video).toHaveCount(0)
  await expect(rotate).toHaveCount(0)
  await expect(page.locator('html')).not.toHaveAttribute('data-camera')
  await page.getByRole('button', { name: 'Open camera' }).click()
  await expectPicture(320)
  await expectRotation(90)
  const stream = await video.evaluateHandle((el) => (el as HTMLVideoElement).srcObject)
  for (const angle of [180, 270, 0, 90]) {
    await rotate.click()
    await expectRotation(angle)
  }
  expect(await video.evaluate((el, s) => (el as HTMLVideoElement).srcObject === s, stream)).toBe(true)
  await stream.dispose()
  const swap = page.getByRole('button', { name: 'Swap', exact: true })
  await swap.click()
  await expectRotation(90)
  await rotate.click()
  await expectRotation(180)
  await swap.click()
  await page.getByRole('button', { name: 'Close video' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-camera', 'closed')
  await expect(video).toHaveCount(0)
  await expect(rotate).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  const camera = page.locator('.camera')
  const fits = await camera.evaluate((view) => {
    const button = view.querySelector('button')?.getBoundingClientRect()
    const bounds = view.getBoundingClientRect()
    return (
      button &&
      button.top >= bounds.top &&
      button.bottom <= bounds.bottom &&
      button.left >= bounds.left &&
      button.right <= bounds.right
    )
  })
  expect(fits).toBe(true)
  await open.click()
  await expectPicture(336)
  await expectRotation(180)
  await rotate.click()
  await expectRotation(270)
  await page.setViewportSize({ width: 844, height: 390 })
  await swap.click()
  await expectRotation(270)
  await swap.click()
  await page.evaluate(() => window.dispatchEvent(new Event('farm-suspend')))
  await expect(page.locator('html')).toHaveAttribute('data-camera', 'closed')
  await page.evaluate(() => window.dispatchEvent(new Event('farm-resume')))
  await expect(open).toBeVisible()
  await expect(video).toHaveCount(0)
  // Returning to phone portrait selects Health. Reopen Control explicitly.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('tab', { name: 'Health' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Control' }).click()
  await page.evaluate(() => {
    document.documentElement.dataset.camera = 'unavailable'
  })
  await open.click()
  await expect(camera.locator('.stale')).toContainText('Video connection failed')
  const retry = camera.getByRole('button', { name: 'Retry camera' })
  await retry.click()
  await expectPicture(352)
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-source-failed')))
  await expect(camera.locator('.stale')).toContainText('Camera unavailable')
  await expect(camera.locator('.cross')).toHaveCount(0)
  await retry.click()
  await expectPicture(368)
  await page.getByRole('tab', { name: 'Health' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-camera', 'closed')
  await page.getByRole('tab', { name: 'Control' }).click()
  await expect(video).toHaveCount(0)
  await open.click()
  await expectPicture(384)
  await expectRotation(270)
  await rotate.click()
  await expectRotation(0)
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('farm.devices.1') || '{}').profiles[0].cameraRotation,
    ),
  ).toBe(0)
  await page.getByRole('tab', { name: 'Health' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-camera', 'closed')
  await expect(page.locator('html')).not.toHaveAttribute('data-intent')
})

test('iOS opens the read-only camera on demand and ends its stream when leaving Control', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    Object.assign(window, { __FARM_MOBILE__: true, __FARM_IOS__: true })
  })
  await cameraFixture(page)
  await page.getByRole('tab', { name: 'Control' }).click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const state = page.locator('html')
  const video = page.locator('.camera video')
  await expect(page.locator('.ios-readonly .pose')).toBeVisible()
  await button('Video').click()
  await expect(state).not.toHaveAttribute('data-camera')
  await button('Open camera').click()
  await expect(video).toHaveJSProperty('videoWidth', 320)
  await page.getByRole('button', { name: /^Rotate video/ }).click()
  for (const [width, height] of [
    [844, 390],
    [744, 1133],
    [500, 960],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(video).toHaveJSProperty('videoWidth', 320)
    await expect(page.getByRole('button', { name: /^Rotate video/ })).toContainText('180°')
    await expect(page.locator('.ios-readonly .camera')).toBeInViewport()
    await expect(page.locator('.stop, .cockpit, [data-stick]')).toHaveCount(0)
  }
  await button('3D pose').click()
  await expect(state).toHaveAttribute('data-camera', 'closed')
  await button('Video').click()
  await button('Open camera').click()
  await expect(video).toHaveJSProperty('videoWidth', 336)
  await page.getByRole('tab', { name: 'Health' }).click()
  await expect(state).toHaveAttribute('data-camera', 'closed')
  await page.getByRole('tab', { name: 'Control' }).click()
  await expect(page.locator('.ios-readonly .pose')).toBeVisible()
  await expect(video).toHaveCount(0)
  await expect(state).not.toHaveAttribute('data-intent')
})
