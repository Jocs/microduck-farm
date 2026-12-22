import { strict as assert } from 'node:assert'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { Notice } from '../src/core/protocol'
import { Transport } from '../src/web/transport'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function fixture(t: TestContext) {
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
    { id: 'a'.repeat(32), name: 'Pip', skin: 'pip', link: 'bridge', level: 'guest', lastSeen: 0 },
    (m) => messages.push(m),
  )
  t.after(() => link.close())
  return { sockets, peers, requests, timers, messages }
}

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
