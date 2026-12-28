import sharp from 'sharp'
import { execFileSync } from 'node:child_process'
import { chromium, type Browser } from '@playwright/test'
import { createServer } from 'vite'
const path = 'public/media/'
for (const name of ['workbench', 'bench-mobile']) {
  await sharp('.work/' + name + '.png')
    .webp({ quality: 90, effort: 6 })
    .toFile(path + name + '.webp')
}
// Old lazy chunks still request duck.glb and require its movable J34.
execFileSync('node_modules/.bin/gltfpack', [
  '-i',
  '.work/raw.glb',
  '-o',
  path + 'duck-v377.glb',
  '-kn',
  '-km',
  '-cc',
  '-ce',
  'ext',
])
const vite = await createServer({
  server: { port: 0, strictPort: false, host: '127.0.0.1', open: false },
})
let browser: Browser | undefined
try {
  await vite.listen()
  const origin = vite.resolvedUrls?.local[0]
  if (!origin) throw new Error('Vite did not expose a local URL')
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') console.error(e.text().slice(0, 1200))
  })
  await page.route(origin, (r) =>
    r.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Print pass</title>',
    }),
  )
  await page.goto(origin)
  const stills = await page.evaluate(async (url) => {
    const module: typeof import('../art/portraits') = await import(url)
    return module.portraits()
  }, '/art/portraits.ts')
  for (const [key, bytes] of Object.entries(stills)) {
    const shot = sharp(Buffer.from(bytes, 'base64'))
    const { width, height } = await shot.metadata()
    const folder = ['hero', 'hero-mobile', 'pip', 'echo', 'dot'].includes(key) ? path : '.work/'
    const result = await shot
      .webp({ quality: 94, effort: 6, alphaQuality: 100 })
      .toFile(folder + key + '.webp')
    console.log(key, width, height, result.size)
  }
} finally {
  await browser?.close()
  await vite.close()
}

await import('../art/cards.ts')
