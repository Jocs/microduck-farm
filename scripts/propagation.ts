// HTML, the Worker and lazy route chunks can reach an edge at different times.
// The strict, independent acceptance check still runs once after this gate.
import { strict as assert } from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const { FARM_ORIGIN: origin, FARM_VERSION: version } = process.env
assert.match(
  origin || '',
  /^https:\/\/(?:(?:preview\.)?microduckfarm\.dev|microduck-farm-preview\.[\w-]+\.workers\.dev)$/,
)
assert.match(version || '', /^[0-9a-f-]{36}$/)

type Asset = [path: string, bytes: Buffer]
const entryPoints: Asset[] = [
  ['/', 'index'],
  ['/#demo', 'index'],
  ['/app/demo', 'app'],
  ['/docs', 'docs'],
].map(([path, file]) => [path, readFileSync('dist/' + file + '.html')])
const chunks: Asset[] = readdirSync('dist/assets')
  .filter((name) => /\.(js|css)$/.test(name))
  .map((name) => ['/assets/' + name, readFileSync('dist/assets/' + name)])
assert.ok(chunks.some(([path]) => path.endsWith('.js')))
assert.ok(chunks.some(([path]) => path.endsWith('.css')))

async function get(path: string) {
  const response = await fetch(origin + path, {
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(7500),
  })
  if (response.ok) return response
  if (response.status !== 404 && response.status < 500)
    throw new Error('Unexpected response for ' + path + ' · ' + response.status)
  await response.body?.cancel()
  return null
}
async function settled() {
  const health = await get('/api/health')
  if (!health) return false
  const current = (await health.json()) as { version: string; product: string; stage: string }
  if (current.version !== version) return false
  assert.equal(current.product, 'Microduck Farm')
  assert.equal(current.stage, origin === 'https://microduckfarm.dev' ? 'production' : 'preview')
  if (!(await matches(entryPoints))) return false
  // Include dynamic imports, workers and retained bundles for existing clients.
  for (let i = 0; i < chunks.length; i += 4) {
    if (!(await matches(chunks.slice(i, i + 4)))) return false
  }
  return true
}
async function matches(files: Asset[]) {
  const results = await Promise.all(
    files.map(async ([path, expected]) => {
      const r = await get(path)
      return r && expected.equals(Buffer.from(await r.arrayBuffer()))
    }),
  )
  return results.every(Boolean)
}

const start = performance.now()
let observations = 0
let consecutive = 0
while (consecutive < 2) {
  observations++
  try {
    consecutive = (await settled()) ? consecutive + 1 : 0
  } catch (err) {
    const transient = [
      'ENOTFOUND',
      'EAI_AGAIN',
      'ECONNRESET',
      'ECONNREFUSED',
      'ETIMEDOUT',
      'UND_ERR_CONNECT_TIMEOUT',
    ]
    if (!(err instanceof Error)) throw err
    const code = (err.cause as NodeJS.ErrnoException | undefined)?.code
    if (!transient.includes(code ?? '') && err.name !== 'TimeoutError') throw err
    consecutive = 0
  }
  if (consecutive === 2) break
  if (performance.now() - start > 150000)
    throw new Error('Worker, HTML or chunks did not settle. Check DNS, release and local assets.')
  await sleep(consecutive ? 1100 : 3500)
}
console.log(
  'Exact version, HTML and ' + chunks.length + ' JS/CSS chunks available after',
  Math.round(performance.now() - start),
  'ms and',
  observations,
  'checks',
)
