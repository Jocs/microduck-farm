import { strict as assert } from 'node:assert'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { Notice } from '../src/core/protocol'
import { lanPollDelay, Transport } from '../src/web/transport'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function fixture(
  t: TestContext,
  invoke?: (command: string, args: { session?: string }) => unknown,
  level: 'native' | 'guest' = 'guest',
) {
  const messages: Notice[] = []
  const sockets: Socket[] = []
  const peers: Peer[] = []
  const requests: ReturnType<typeof deferred<Response>>[] = []
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let serial = 0
  class Socket {
    readyState = 1
    sent: string[] = []
    onerror?: () => void
    onclose?: (event: { code: number }) => void
    onmessage?: (event: { data: string }) => void
    constructor() {
      sockets.push(this)
    }
    message(type: string) {
      this.onmessage?.({ data: JSON.stringify({ type, session: 'unit-test', sdp: {} }) })
    }
    send(data: string) {
      this.sent.push(data)
    }
    close() {
      this.readyState = 3
    }
  }
  class Peer {
    iceGatheringState = 'complete'
    description = deferred<void>()
    constructor() {
      peers.push(this)
    }
    createDataChannel() {
      return { close() {} }
    }
    async createOffer() {
      return { type: 'offer' }
    }
    async setLocalDescription() {}
    setRemoteDescription() {
      return this.description.promise
    }
    close() {}
  }
  function replace(name: string, value: unknown) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  replace('location', { origin: 'https://fixture.invalid' })
  replace('window', {
    ...(invoke ? { __TAURI_INTERNALS__: { invoke } } : {}),
    setTimeout(fn: () => void, ms: number) {
      timers.set(++serial, { fn, ms })
      return serial
    },
  })
  replace('clearTimeout', (key: number) => timers.delete(key))
  replace('WebSocket', Socket)
  replace('RTCPeerConnection', Peer)
  replace('fetch', () => {
    const r = deferred<Response>()
    requests.push(r)
    return r.promise
  })
  const link = new Transport(
    { id: 'a'.repeat(32), name: 'Pip', skin: 'pip', link: 'bridge', level, lastSeen: 0 },
    (m) => messages.push(m),
  )
  t.after(() => link.close())
  return { link, sockets, peers, requests, timers, messages }
}

test('LAN polls follow the cached sample without extending its one-second lifetime', () => {
  for (const period of [650, 680, 710, 760]) {
    for (let offset = 0; offset < period; offset += 25) {
      for (let now = offset; now < 30_000; ) {
        const age = now % period
        const next = lanPollDelay(age) + 40 // Round trip on the local network.
        assert.ok(age + next < 1000)
        now += next
      }
    }
  }
  for (const age of [NaN, Infinity, -1, 0, 1000, 5000]) assert.equal(lanPollDelay(age), 720)
  assert.equal(lanPollDelay(999), 150)
})

test('LAN requests are serialized and closing discards a late response', async (t) => {
  const reads = [deferred<void>(), deferred<void>()]
  const responses = [deferred<unknown>(), deferred<unknown>()]
  let index = 0
  const consoleUrl = 'http://192.168.222.234:8091/'
  const { link, timers, messages } = fixture(
    t,
    (command, args) => {
      if (command === 'local_open')
        return { available: true, session: 'test', onsiteMac: true, consoleUrl }
      if (command === 'local_close') return
      assert.equal(command, 'local_status')
      assert.equal(args.session, 'test')
      reads[index].resolve()
      return responses[index++].promise
    },
    'native',
  )
  await reads[0].promise
  assert.equal(link.info.consoleUrl, consoleUrl)
  assert.equal(timers.size, 0)
  const state = { type: 'state', duck: { now: 1560, sampled: 1040 } }
  responses[0].resolve(state)
  await setImmediate()
  assert.deepEqual(
    messages.map((m) => m.type),
    ['connected', 'state'],
  )
  const [poll] = timers.values()
  assert.equal(poll.ms, 200)
  timers.clear()
  poll.fn()
  await reads[1].promise
  assert.equal(timers.size, 0)
  link.close()
  assert.equal(link.info.consoleUrl, undefined)
  responses[1].resolve(state)
  await setImmediate()
  assert.equal(messages.length, 2)
  assert.equal(timers.size, 0)
})

test('a late LAN open closes only its own session after a retry', async (t) => {
  const old = deferred<unknown>()
  const started = deferred<void>()
  const current = deferred<void>()
  let calls = 0
  const closed: (string | undefined)[] = []
  const { link, timers, messages } = fixture(t, (op, { session }) => {
    if (op === 'local_open') {
      if (++calls === 1) {
        started.resolve()
        return old.promise
      }
      return { available: true, session: 'new' }
    }
    if (op === 'local_close') return closed.push(session)
    assert.equal(op, 'local_status')
    assert.equal(session, 'new')
    current.resolve()
    return new Promise(() => {})
  })
  await started.promise
  link.retry()
  const [retry] = timers.values()
  retry.fn()
  await current.promise
  old.resolve({ available: true, session: 'old' })
  await setImmediate()
  assert.deepEqual(closed, ['old'])
  assert.deepEqual(
    messages.filter((m) => m.type === 'connected'),
    [{ type: 'connected', session: 'new' }],
  )
})

test('a delayed authorization check cannot revoke a reconnected terminal', async (t) => {
  const { sockets, requests, timers, messages } = fixture(t)
  sockets[0].onerror?.()
  sockets[0].onclose?.({ code: 1006 })
  const retry = [...timers.values()].find((timer) => timer.ms < 1000)
  assert.ok(retry)
  retry.fn()
  sockets[1].message('connected')
  requests[0].resolve(Response.json({ error: 'Expired' }, { status: 403 }))
  await setImmediate()
  assert.equal(sockets[1].readyState, 1)
  assert.ok(!messages.some((m) => m.type === 'revoked'))
})

test('an offline bridge cancels outstanding ICE setup and a stale SDP rejection', async (t) => {
  const {
    sockets: [socket],
    peers,
    requests,
    timers,
  } = fixture(t)
  socket.message('connected')
  socket.message('available')
  socket.message('offline')
  requests[0].resolve(Response.json({ iceServers: [] }))
  await setImmediate()
  assert.equal(peers.length, 0)
  assert.equal(socket.sent.length, 0)
  socket.message('available')
  requests[1].resolve(Response.json({ iceServers: [] }))
  await setImmediate()
  assert.equal(socket.sent.length, 1)
  assert.ok([...timers.values()].some((timer) => timer.ms === 15000))
  socket.message('rtc')
  socket.message('offline')
  socket.message('available')
  requests[2].resolve(Response.json({ iceServers: [] }))
  await setImmediate()
  peers[0].description.reject(new Error('Superseded'))
  await setImmediate()
  assert.equal(socket.readyState, 1)
  assert.equal(socket.sent.length, 2)
})
