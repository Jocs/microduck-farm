import { strict as assert } from 'node:assert'
import { lookup } from 'node:dns/promises'
import { connect } from 'node:tls'
import { globalAgent } from 'node:https'
import { once } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { WebSocket } from 'ws'

const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
const stage = origin.startsWith('http://127.0.0.1:')
  ? 'local'
  : origin === 'https://microduckfarm.dev'
    ? 'production'
    : 'preview'
if (
  stage === 'preview' &&
  origin !== 'https://preview.microduckfarm.dev' &&
  !/^https:\/\/microduck-farm-preview\.[a-z0-9-]+\.workers\.dev$/.test(origin)
)
  throw new Error('Expected the isolated preview origin')
const host = new URL(origin).hostname,
  base = origin + '/api/demo/v1/'
export type SmokeReport = {
  origin: string
  stage: string
  started: Date
  ok: boolean
  dns: string[]
  checks: { path: string; status: number; type: string; ms: number; size: number }[]
  assets: { file: string; sha256: string }[]
  webSocket: boolean
  cleaned: boolean
  version?: string
  productionInjectionBlocked?: boolean
  upgrade?: number
  tls?: {
    protocol: string | null
    authorized: boolean
    cn?: string | string[]
    issuer?: string | string[]
    validTo: string
  }
}
const report: SmokeReport = {
  origin,
  stage,
  started: new Date(),
  ok: false,
  dns: [],
  checks: [],
  assets: [],
  webSocket: false,
  cleaned: false,
}
mkdirSync('docs/evidence', { recursive: true })
const save = () => writeFileSync('docs/evidence/http-' + stage + '.json', JSON.stringify(report, null, 2))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const controller = () => AbortSignal.timeout(21000)
async function check(path: string, status: number, type: RegExp) {
  const time = performance.now(),
    r = await fetch(origin + path, { redirect: 'manual', signal: controller() })
  const b = Buffer.from(await r.arrayBuffer())
  const mime = (r.headers.get('content-type') || '').split(';')[0]
  report.checks.push({
    path,
    status: r.status,
    type: mime,
    ms: Math.round(performance.now() - time),
    size: b.length,
  })
  assert.equal(r.status, status, path + ' HTTP ' + r.status)
  assert.match(mime, type, path + ' MIME ' + mime)
  if (status === 200 && mime === 'text/html') {
    assert.match(r.headers.get('cache-control') || '', /no-transform/)
    assert.doesNotMatch(b.toString(), /cloudflareinsights|data-cf-beacon/i)
    assert.ok(r.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"))
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
    if (path.startsWith('/app') || stage === 'preview')
      assert.equal(r.headers.get('x-robots-tag'), 'noindex')
    assert.match(b.toString(), /<title>[^<]*Microduck Farm/)
  }
  if (path.startsWith('/api/')) assert.match(r.headers.get('cache-control') || '', /no-store/)
  return { r, b }
}
const types: Record<string, RegExp> = {
  css: /^text\/css$/,
  js: /(?:java|ecma)script$/,
  woff2: /woff2/,
  webp: /image\/webp/,
  jpg: /image\/jpeg/,
  svg: /image\/svg/,
  ico: /^image\/(x-icon|vnd\.microsoft\.icon)$/,
  png: /image\/png/,
  glb: /model\/gltf-binary|application\/octet-stream/,
  xml: /xml/,
  txt: /text\/plain/,
}
const id = randomBytes(16).toString('hex')
let cookie = '',
  ws: WebSocket | undefined
async function demo(op: string, data = {}, status = 200) {
  const response = await fetch(base + (op === 'register' ? '' : 'd/' + id + '/') + op, {
    method: 'POST',
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: controller(),
  })
  assert.equal(response.status, status, op + ' ' + response.status)
  assert.match(response.headers.get('cache-control') || '', /no-store/)
  const c = response.headers.get('set-cookie')
  if (c) {
    cookie = c.split(';')[0]
    assert.ok(c.includes('HttpOnly') && c.includes('SameSite=Strict'))
    if (stage !== 'local') assert.ok(c.includes('Secure') && cookie.startsWith('__Secure-farm='))
  }
  await response.arrayBuffer()
}
try {
  report.dns = (await lookup(host, { all: true })).map((a) => a.address)
  assert.ok(report.dns.length)
  if (stage !== 'local') {
    const socket = connect({
      host,
      port: 443,
      servername: host,
      rejectUnauthorized: true,
      timeout: 14000,
    })
    socket.on('timeout', () => socket.destroy(new Error('TLS timeout')))
    try {
      await once(socket, 'secureConnect')
      const cert = socket.getPeerCertificate()
      assert.equal(socket.authorized, true)
      report.tls = {
        protocol: socket.getProtocol(),
        authorized: true,
        cn: cert.subject.CN,
        issuer: cert.issuer.O,
        validTo: cert.valid_to,
      }
    } finally {
      socket.end()
    }
  }
  const health = JSON.parse((await check('/api/health', 200, /json/)).b.toString())
  assert.deepEqual(Object.keys(health).sort(), ['product', 'protocol', 'stage', 'status', 'version'])
  assert.equal(health.product, 'Microduck Farm')
  assert.equal(health.protocol, 1)
  assert.equal(health.status, 'ok')
  assert.equal(health.stage, stage === 'production' ? 'production' : 'preview')
  if (process.env.FARM_VERSION) assert.equal(health.version, process.env.FARM_VERSION)
  if (stage !== 'local') assert.match(health.version, /^[0-9a-f-]{36}$/)
  report.version = health.version
  for (const path of [
    '/',
    '/#demo',
    '/app',
    '/app/demo',
    '/app/add',
    '/app/ducks/0123456789abcdef0123456789abcdef',
    '/app/settings',
    '/docs',
  ]) {
    const { b } = await check(path, 200, /text\/html/)
    const file = path.startsWith('/app') ? 'app' : path === '/docs' ? 'docs' : 'index'
    assert.equal(
      sha(b),
      sha(readFileSync('dist/' + file + '.html')),
      path + ' content differs from local build',
    )
    if (file === 'index') {
      assert.ok(b.toString().includes('id="demo"'))
      const tagline = b.toString().match(/class="tagline">([^<]+)</)?.[1]
      assert.ok(tagline && b.toString().includes('<title>Microduck Farm — ' + tagline + '</title>'))
    }
  }
  for (const path of [
    '/api/unknown',
    '/api/v1/not-implemented',
    '/api/demo/v1/nope',
    '/app/missing',
    '/docs/nope',
    '/assets/not-a-file.js',
    '/media/not-a-file.webp',
    '/ws',
    '/not-a-route',
  ]) {
    await check(path, 404, /json/)
  }
  for (const op of ['fault', 'restart', 'recover', 'wipe']) {
    const r = await fetch(origin + '/api/v1/d/' + id + '/' + op, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
      signal: controller(),
    })
    assert.equal(r.status, 404, op + ' must not be exposed')
    assert.match(r.headers.get('content-type') || '', /json/)
    await r.arrayBuffer()
  }
  report.productionInjectionBlocked = true
  const files = readdirSync('dist', { recursive: true, encoding: 'utf8' })
    .filter((f) => statSync('dist/' + f).isFile() && !f.endsWith('.html'))
    .sort()
  for (let i = 0; i < files.length; i += 4) {
    await Promise.all(
      files.slice(i, i + 4).map(async (f) => {
        const file = f.replaceAll('\\', '/')
        const { r, b } = await check('/' + file, 200, types[f.split('.').pop() ?? ''] || /./)
        const hash = sha(b)
        assert.equal(hash, sha(readFileSync('dist/' + f)), file + ' integrity')
        if (file.startsWith('assets/')) assert.match(r.headers.get('cache-control') || '', /immutable/)
        report.assets.push({ file, sha256: hash })
      }),
    )
  }
  await demo('register', { id, name: 'Smoke', skin: 'pip' }, 201)
  const uri = base.replace(/^http/, 'ws') + 'd/' + id + '/ws'
  const socket = new WebSocket(uri, {
    headers: { Origin: origin, Cookie: cookie },
    handshakeTimeout: 14000,
    agent: stage === 'local' ? undefined : globalAgent,
  })
  ws = socket
  const session = new Promise<void>((resolve, reject) => {
    let connected = false
    const timer = setTimeout(() => reject(new Error('No WebSocket telemetry')), 14000)
    socket.on('upgrade', (r) => {
      report.upgrade = r.statusCode
    })
    socket.on('error', reject)
    socket.on('message', (buf) => {
      const m = JSON.parse(String(buf))
      if (m.type === 'connected') connected = !!m.session
      if (
        m.type === 'state' &&
        m.duck.id === id &&
        m.duck.online &&
        !m.duck.owner &&
        m.duck.joints.length === 15 &&
        connected
      ) {
        clearTimeout(timer)
        resolve()
      }
    })
  })
  await session
  assert.equal(report.upgrade, 101)
  report.webSocket = true
  ws.close()
  await demo('wipe')
  report.cleaned = true
  await demo('status', {}, 404)
  report.ok = true
  console.log(
    origin,
    report.version,
    report.assets.length,
    'assets matched, TLS as applicable, route isolation, 101, telemetry and cleanup passed',
  )
} finally {
  ws?.terminate()
  if (cookie && !report.cleaned)
    try {
      await demo('wipe')
      report.cleaned = true
    } finally {
      save()
    }
  save()
}
