import { cookie, digest, type Env, error, hashOK, idOK, json, token } from './common'

export { DuckRoom } from './room'
export { TicketDesk } from './tickets'

const appPath = /^\/app(?:\/(?:add|demo|settings|ducks\/[a-zA-Z0-9_-]{1,64}))?\/?$/
const actions = [
  'status',
  'terminals',
  'issue',
  'confirm',
  'deny',
  'revoke',
  'remove',
  'turn',
  'socket-ticket',
  'leases',
  'unregister',
  'wipe',
  'ws',
]
const nativeOrigins = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'])
async function api(req: Request, env: Env, u: URL) {
  const path = u.pathname
  if (path === '/api/health' && req.method === 'GET' && !req.headers.has('Upgrade'))
    return json({
      status: 'ok',
      product: 'Microduck Farm',
      protocol: 1,
      stage: env.STAGE,
      version: env.VERSION?.id || 'local',
    })
  const match = path.match(/^\/api\/(demo\/)?v1\/(register|peek|claim|d\/([0-9a-f]{32})\/([a-z-]+))$/)
  if (!match || (match[4] && !actions.includes(match[4])) || u.search) return error('Not found', 404)
  const demo = !!match[1],
    action = match[4] || match[2],
    socket = action === 'ws'
  const tls = u.protocol === 'https:',
    h = req.headers,
    origin = h.get('Origin')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && env.STAGE === 'preview'
  const protocol =
    h
      .get('Sec-WebSocket-Protocol')
      ?.split(',')
      .map((s) => s.trim()) || []
  const ticket = protocol.find((v) => v.startsWith('proof.'))?.slice(6) || ''
  const bearer = h.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  const native = !origin && h.get('X-Farm-Native') === '1'
  const device = !origin && !demo && !!bearer && h.get('X-Farm-Bridge') === '1'
  const nativeWs =
    socket && !!origin && nativeOrigins.has(origin) && hashOK(ticket) && protocol.includes('farm.v1')
  if (
    !native &&
    !device &&
    !nativeWs &&
    origin !== u.origin &&
    !(local && origin === 'http://127.0.0.1:5173')
  )
    return error('Invalid origin', 403)
  if (!tls && !local) return error('HTTPS required', 403)
  if (
    socket
      ? req.method !== 'GET' || h.get('Upgrade')?.toLowerCase() !== 'websocket'
      : req.method !== 'POST' || h.has('Upgrade')
  )
    return error('Invalid method', 405)
  // The standalone simulator also uses the non-demo signaling protocol,
  // but only in a loopback preview. The room verifies its registration.
  if (!demo && !local && ['peek', 'claim', 'issue', 'confirm', 'deny'].includes(action))
    return error('Hardware invitations are disabled. Pair in the app on the local network.', 403)
  let form: Record<string, string> = {}
  if (!socket) {
    if (!h.get('content-type')?.startsWith('application/json')) return error('JSON required', 415)
    if (Number(h.get('Content-Length') || '0') > 2400) return error('Payload too large', 413)
    try {
      let total = 0
      const reader = req.body?.getReader(),
        decoder = new TextDecoder()
      let buf = ''
      if (reader)
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > 2400) {
            await reader.cancel()
            return error('Payload too large', 413)
          }
          buf += decoder.decode(value, { stream: true })
        }
      form = JSON.parse(buf + decoder.decode() || '{}')
      if (
        !form ||
        typeof form !== 'object' ||
        Array.isArray(form) ||
        Object.values(form).some((v) => typeof v !== 'string')
      )
        return error('Invalid data')
    } catch {
      return error('Invalid JSON')
    }
  }
  const name = demo ? 'sandbox' : 'bridge',
    desk = env.TICKETS.getByName(name)
  const ip = await digest(
    name + ':' + (h.get('CF-Connecting-IP') || 'local') + ':' + Math.floor(Date.now() / 86400000),
  )
  const kind =
    action === 'claim' || action === 'peek'
      ? 'claim'
      : action === 'issue' || action === 'register'
        ? 'create'
        : action === 'turn'
          ? 'turn'
          : 'api'
  const retry = await desk.consume(ip, kind)
  if (retry) {
    const response = error('Too many attempts. Try again in ' + retry + ' seconds.', 429)
    response.headers.set('Retry-After', String(retry))
    return response
  }
  const raw =
    (native || device ? bearer : undefined) ||
    h
      .get('cookie')
      ?.split(';')
      .map((s) => s.trim())
      .find((v) => v.startsWith((tls ? '__Secure-' : '') + 'farm='))
      ?.split('=')[1] ||
    ''
  const auth = { native, device, tls, local, proof: hashOK(raw) ? await digest(raw) : '', guest: '' }
  if (action === 'peek' || action === 'claim') {
    if (!demo && (!local || form.simulator !== '1'))
      return error('Hardware invitations are disabled', 403)
    if (!/^([0-9]{8}|[a-f0-9]{64})$/.test(form.value || '')) return error('Enter an eight-digit code')
    const preview = action === 'peek'
    // An in-memory retry key lets the same browser resume an interrupted
    // exchange without giving another claimant a second chance to redeem it.
    if (form.attempt !== undefined && !hashOK(form.attempt)) return error('Invalid request ID')
    const attempt = await digest((native ? 'native:' : 'web:') + (form.attempt || token()))
    const t = await desk.lookup(form.value, preview ? '' : attempt)
    if (!t) return error('Expired or used code', 410)
    const secret = await digest('farm-v1:' + t.nonce + ':' + attempt)
    auth.guest = await digest(secret)
    const room = env.DUCKS.getByName(name + ':' + t.duck)
    const result = await room.pending(t, auth, form, preview)
    if (result.status !== 202) return result
    const r = new Response(result.body, result)
    r.headers.set('Set-Cookie', cookie(t.duck, secret, demo, tls))
    return r
  }
  const id = match[3] || form.id
  if (!idOK(id)) return error('Invalid duck ID')
  const room = env.DUCKS.getByName(name + ':' + id)
  if (action === 'register') {
    if (!demo && !device) return error('Bridge required', 403)
    return room.register(id, demo, form, auth)
  }
  if (socket) {
    const headers = new Headers({
      Upgrade: 'websocket',
      'x-proof': auth.proof,
      'x-ticket': nativeWs ? await digest(ticket) : '',
      'x-native': native ? '1' : '0',
      'x-device': device ? '1' : '0',
      'x-protocol': protocol.includes('farm.v1') ? '1' : '',
    })
    return room.fetch(new Request(u, { headers }))
  }
  if ((!demo && action === 'wipe') || (demo && action === 'unregister')) return error('Not found', 404)
  return room.operate(action, form, auth)
}
async function site(req: Request, env: Env, u: URL) {
  const p = u.pathname
  if ((req.method !== 'GET' && req.method !== 'HEAD') || req.headers.has('Upgrade'))
    return error('Not found', 404)
  if (p === '/') u.pathname = '/index.html'
  else if (p === '/docs' || p === '/docs/') u.pathname = '/docs.html'
  else if (appPath.test(p)) u.pathname = '/app.html'
  else if (
    !/^\/(?:assets|media|fonts)\/[a-zA-Z0-9._-]+$/.test(p) &&
    ![
      '/robots.txt',
      '/notices.txt',
      '/sitemap.xml',
      '/favicon.svg',
      '/favicon.ico',
      '/og.jpg',
      '/apple-touch-icon.png',
      '/manifest.webmanifest',
    ].includes(p)
  )
    return error('Not found', 404)
  const response = await env.ASSETS.fetch(new Request(u, { method: req.method, headers: req.headers }))
  if (response.status === 404) return error('Not found', 404)
  const r = new Response(response.body, response)
  // Serve byte-identical HTML without zone-level analytics injection.
  // The page may carry a pairing fragment before our own module clears it.
  r.headers.set(
    'Cache-Control',
    p.startsWith('/assets/')
      ? 'public, max-age=31536000, immutable'
      : u.pathname.endsWith('.html')
        ? 'public, no-transform, no-cache'
        : 'public, max-age=3600',
  )
  r.headers.set('Referrer-Policy', 'no-referrer')
  r.headers.set('X-Content-Type-Options', 'nosniff')
  r.headers.set('X-Frame-Options', 'DENY')
  r.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  r.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; img-src 'self' data: blob:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' " +
      (u.protocol === 'https:' ? 'wss://' : 'ws://') +
      u.host +
      "; media-src 'self' blob:",
  )
  if (env.STAGE === 'preview' || p.startsWith('/app')) r.headers.set('X-Robots-Tag', 'noindex')
  return r
}
export default {
  async fetch(req: Request, env: Env) {
    const u = new URL(req.url)
    try {
      return await (u.pathname.startsWith('/api/') ? api(req, env, u) : site(req, env, u))
    } catch (err) {
      console.error('Request failed', err instanceof Error ? err.name : 'Failure')
      return error('Service temporarily unavailable', 503)
    }
  },
}
