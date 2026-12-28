import { strict as assert } from 'node:assert'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { command, type Duck } from '../src/core/protocol'

const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw new Error('Worker integration fixtures require loopback Worker')
const prefix = '/api/demo/v1/'
function client(base = prefix, auth: Record<string, string> = {}) {
  const cookies: Record<string, string> = {}
  async function post(
    path: string,
    data: Record<string, string> = {},
    expected = 200,
    headers: Record<string, string> = {},
  ) {
    const id = path.split('/')[1] || ''
    const res = await fetch(origin + base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(!auth.Authorization ? { Origin: origin } : {}),
        ...auth,
        ...headers,
        Cookie: cookies[id] || '',
      },
      body: JSON.stringify(data),
    })
    const value = (await res.json()) as {
      id: string
      error?: string
      code: string
      expires: number
      ticket: string
      pending: { claim: string }
      manager: boolean
      relay?: boolean
      terminal: string
    }
    assert.equal(res.status, expected, path + ' ' + (value.error || res.status))
    const c = res.headers.get('set-cookie')
    if (c) {
      assert.match(c, /HttpOnly; SameSite=Strict/)
      assert.match(c, /Path=\/api\//)
      cookies[value.id || id] = c.split(';')[0]
    }
    return value
  }
  async function connect(id: string) {
    const ws = new WebSocket(origin.replace(/^http/, 'ws') + base + 'd/' + id + '/ws', {
      headers: { ...(!auth.Authorization ? { Origin: origin } : {}), ...auth, Cookie: cookies[id] || '' },
    })
    const messages: Record<string, unknown>[] = []
    ws.on('message', (data) => messages.push(JSON.parse(String(data))))
    const wait = async (type: string, pred: (d: Duck) => boolean = () => true) => {
      const start = Date.now()
      while (Date.now() - start < 6000) {
        const i = messages.findIndex((m) => m.type === type && pred(m.duck as Duck))
        if (i >= 0) return messages.splice(i, 1)[0]
        await new Promise((r) => setTimeout(r, 10))
      }
      throw new Error('No ' + type + ' · received ' + messages.map((m) => m.type).slice(-5))
    }
    await new Promise<void>((res, rej) => {
      ws.once('open', res)
      ws.once('error', rej)
    })
    const sid = String((await wait('connected')).session)
    let seq = 0
    return {
      ws,
      messages,
      wait,
      sid,
      send: (d: Duck, op: Parameters<typeof command>[3], a = {}) =>
        ws.send(JSON.stringify(command(d, sid, ++seq, op, a))),
    }
  }
  return { post, connect }
}
test('02 DO · manager, anonymous origin, one atomic winner, browser isolation, handoff, preemption, expiry, revoke', async () => {
  const id = randomBytes(16).toString('hex'),
    duck = 'd/' + id + '/'
  const owner = client(),
    a = client(),
    b = client()
  await a.post('register', { id }, 403, { Origin: 'https://malicious.invalid' })
  await owner.post('register', { id, skin: 'pip', name: 'Pip' }, 201)
  try {
    await b.post(duck + 'status', {}, 403)
    const first = await owner.post(duck + 'issue')
    assert.match(first.code, /^\d{8}$/)
    assert.ok(first.expires - Date.now() > 290000)
    await b.post('peek', { value: first.ticket })
    const retryA = randomBytes(32).toString('hex'),
      retryB = randomBytes(32).toString('hex')
    const claim = (c: ReturnType<typeof client>, value: string) =>
      c.post('claim', { value, label: 'Companion', attempt: c === a ? retryA : retryB }, 202)
    const race = await Promise.allSettled([claim(a, first.code), claim(b, first.ticket)])
    const win = race[0].status === 'fulfilled' ? a : b,
      loser = win === a ? b : a
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
    const rejected = race.find((r) => r.status === 'rejected')
    assert.equal(rejected?.reason.actual, 410)
    await loser.post('claim', { value: first.code }, 410)
    await win.post(duck + 'status', {}, 202)
    const { pending } = await owner.post(duck + 'terminals')
    const retried = client()
    const retry = () =>
      retried.post('claim', { value: first.code, attempt: win === a ? retryA : retryB }, 202)
    const restored = await retry()
    assert.equal(restored.terminal === pending.claim, true)
    await retried.post(duck + 'status', {}, 202)
    await owner.post(duck + 'confirm', { claim: pending.claim })
    await owner.post(duck + 'confirm', { claim: pending.claim })
    const ok = await win.post(duck + 'status')
    await retry()
    assert.equal((await retried.post(duck + 'status')).terminal === ok.terminal, true)
    assert.equal(ok.manager, false)
    await win.post(duck + 'issue', {}, 403)
    const master = await owner.connect(id),
      guest = await win.connect(id)
    const initial = (await master.wait('state')).duck as Duck
    master.send(initial, 'claim', { confirm: true })
    const view = (await guest.wait('state', (d) => d.owner === master.sid)).duck as Duck
    guest.send(view, 'request', { confirm: true })
    const req = (await master.wait('state', (d) => d.requester === guest.sid)).duck as Duck
    master.send(req, 'handoff', { value: guest.sid })
    const held = (await guest.wait('state', (d) => d.owner === guest.sid)).duck as Duck
    assert.ok(held.gen > view.gen)
    guest.send(held, 'drive', { y: 1 })
    const moving = (await master.wait('state', (d) => d.vel.y > 0)).duck as Duck
    master.send(moving, 'fault', { value: 'GameSir' })
    const paused = (await guest.wait('state', (d) => d.external === 'GameSir')).duck as Duck
    assert.equal(paused.vel.y, 0)
    assert.ok(!paused.owner)
    master.send(paused, 'recover')
    await master.wait('state', (d) => d.gen === paused.gen && !d.external)
    await owner.post(duck + 'revoke', { terminal: ok.terminal })
    await guest.wait('revoked')
    await win.post(duck + 'status', {}, 403)
    await retried.post(duck + 'status', {}, 403)
    master.ws.close()
    if (((await (await fetch(origin + '/api/health')).json()) as { stage: string }).stage === 'preview') {
      const short = await owner.post(duck + 'issue', { testTtl: 'short' })
      await new Promise((r) => setTimeout(r, 1410))
      await loser.post('claim', { value: short.code }, 410)
    }
  } finally {
    await owner.post(duck + 'wipe')
  }
})
test('real API rejects simulator controls, unauthorized admin, cross origin and cross domain', async () => {
  const key = randomBytes(32).toString('hex'),
    hash = (str: string) => createHash('sha256').update(str).digest('hex')
  const id = hash(key).slice(0, 32),
    root = 'd/' + id + '/'
  const web = client('/api/v1/'),
    bridge = client('/api/v1/', { Authorization: 'Bearer ' + key, 'X-Farm-Bridge': '1' })
  await web.post('register', { id }, 403)
  const manager = randomBytes(32).toString('hex')
  await bridge.post('register', { id, owner: hash(manager), name: 'Test device' }, 201)
  try {
    const native = client('/api/v1/', { Authorization: 'Bearer ' + manager, 'X-Farm-Native': '1' })
    await web.post(root + 'status', {}, 403)
    for (const path of ['peek', 'claim', root + 'issue', root + 'confirm', root + 'deny']) {
      await native.post(path, { value: '0'.repeat(64) }, 403)
      await web.post(path, { value: '0'.repeat(64) }, 403)
    }
    await native.post(root + 'terminals')
    await web.post(root + 'fault', { value: 'Fall' }, 404)
    await web.post(root + 'wipe', {}, 404)
    await web.post(root + 'issue', {}, 403, { Authorization: 'Bearer ' + manager })
    const radar = await bridge.connect(id),
      peer = await native.connect(id)
    await peer.wait('available')
    peer.ws.send(JSON.stringify({ type: 'fault', value: 'GameSir' }))
    await peer.wait('error')
    peer.ws.send(JSON.stringify({ type: 'rtc', from: 'fake', sdp: { type: 'offer', sdp: 'v=0\r\n' } }))
    assert.equal((await radar.wait('rtc')).from, peer.sid)
    // A delayed close from the previous socket must not take down the new bridge.
    const retired = new Promise<void>((resolve) => radar.ws.once('close', () => resolve()))
    const replacement = await bridge.connect(id)
    await peer.wait('offline')
    await peer.wait('available')
    await retired
    peer.ws.send(JSON.stringify({ type: 'rtc', sdp: { type: 'offer', sdp: 'v=0\r\n' } }))
    assert.equal((await replacement.wait('rtc')).from, peer.sid)
    replacement.ws.send(
      JSON.stringify({ type: 'rtc', to: peer.sid, sdp: { type: 'answer', sdp: 'v=0\r\n' } }),
    )
    await peer.wait('rtc')
    assert.ok(!peer.messages.some((m) => m.type === 'offline'))
    replacement.ws.close()
    await peer.wait('offline')
    peer.ws.close()
  } finally {
    await bridge.post(root + 'unregister')
  }
})

test('paired iOS and macOS clients signal independently and cannot impersonate the original manager', async () => {
  const key = randomBytes(32).toString('hex'),
    owner = randomBytes(32).toString('hex'),
    phone = randomBytes(32).toString('hex')
  const hash = (v: string) => createHash('sha256').update(v).digest('hex')
  const id = hash(key).slice(0, 32),
    root = 'd/' + id + '/'
  const bridge = client('/api/v1/', { Authorization: 'Bearer ' + key, 'X-Farm-Bridge': '1' })
  const native = (v: string) => client('/api/v1/', { Authorization: 'Bearer ' + v, 'X-Farm-Native': '1' })
  const manager = native(owner),
    ios = native(phone)
  const initial = { id, owner: hash(owner) }
  await bridge.post('register', initial, 201)
  try {
    await ios.post(root + 'status', {}, 403)
    await ios.post(root + 'turn', {}, 403)
    await bridge.post('register', { ...initial, phone: hash(phone) })
    assert.equal((await ios.post(root + 'turn')).relay, false)
    await manager.post(root + 'terminals')
    await ios.post(root + 'issue', {}, 403)
    await ios.post(root + 'terminals', {}, 403)
    await ios.post(root + 'remove', {}, 403)
    const leases = await bridge.post(root + 'leases')
    assert.deepEqual(leases, { guests: {} })
    const radar = await bridge.connect(id),
      peer = await ios.connect(id)
    await peer.wait('available')
    peer.ws.send(JSON.stringify({ type: 'rtc', sdp: { type: 'offer', sdp: 'v=0\r\n' } }))
    const offer = await radar.wait('rtc')
    assert.equal(offer.phone, undefined)
    const original = await manager.connect(id)
    await original.wait('available')
    original.ws.send(JSON.stringify({ type: 'rtc', sdp: { type: 'offer', sdp: 'v=0\r\n' } }))
    assert.equal((await radar.wait('rtc')).phone, undefined)
    original.ws.close()
    const macKey = randomBytes(32).toString('hex')
    const mac = native(macKey)
    await bridge.post('register', { ...initial, controllers: [hash(phone), hash(macKey)].join(',') })
    const other = await mac.connect(id)
    await other.wait('available')
    other.ws.send(JSON.stringify({ type: 'rtc', phone: 'owner', sdp: { type: 'offer', sdp: 'v=0\r\n' } }))
    assert.equal((await radar.wait('rtc')).phone, undefined)
    await bridge.post('register', { ...initial, controllers: hash(macKey) })
    await peer.wait('revoked')
    await ios.post(root + 'turn', {}, 403)
    await mac.post(root + 'status')
    await mac.post(root + 'terminals', {}, 403)
    await bridge.post('register', initial)
    await other.wait('revoked')
    await ios.post(root + 'status', {}, 403)
    await manager.post(root + 'terminals')
    radar.ws.close()
  } finally {
    await bridge.post(root + 'unregister')
  }
})
