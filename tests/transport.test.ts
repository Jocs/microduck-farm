import { strict as assert } from 'node:assert'
import { type TestContext, test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { type Command, type Notice, jointIds } from '../src/core/protocol'
import { readRemoteState, RemoteDiagnostics } from '../src/web/remote-state'
import { feedbackPollDelay, lanPollDelay, Transport } from '../src/web/transport'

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
  level: 'native' | 'guest' | 'operator' = 'guest',
) {
  const messages: Notice[] = []
  const sockets: Socket[] = []
  const peers: Peer[] = []
  const requests: ReturnType<typeof deferred<Response>>[] = []
  const timers = new Map<number, { fn: () => void; ms: number }>()
  const intervals = new Map<number, () => void>()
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
    localDescription = { toJSON: () => ({ type: 'offer' }) }
    addTransceiver() {}
    description = deferred<void>()
    constructor(readonly config: RTCConfiguration) {
      peers.push(this)
    }
    packets: string[] = []
    channel = {
      onopen: undefined as undefined | (() => void),
      readyState: 'open',
      bufferedAmount: 0,
      onmessage: undefined as undefined | ((event: { data: string }) => void),
      send: (data: string) => this.packets.push(data),
      close() {},
    }
    snapshots = { ...this.channel }
    createDataChannel(label: string, options?: RTCDataChannelInit) {
      if (label === 'farm.state.gzip.v1') {
        assert.deepEqual(options, { ordered: false, maxRetransmits: 1, protocol: 'farm.split.v1' })
        return this.snapshots
      }
      return this.channel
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
    setInterval(fn: () => void) {
      intervals.set(++serial, fn)
      return serial
    },
    setTimeout(fn: () => void, ms: number) {
      timers.set(++serial, { fn, ms })
      return serial
    },
  })
  replace('clearTimeout', (key: number) => timers.delete(key))
  replace('clearInterval', (key: number) => intervals.delete(key))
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
  return { link, sockets, peers, requests, timers, intervals, messages }
}

test('idle LAN polling saves reads without slowing active or aging motion feedback', () => {
  assert.equal(feedbackPollDelay(false, 70, 10), 55)
  assert.equal(feedbackPollDelay(true, 70, 10), 40)
  for (const age of [490, 950, 1001, NaN, -1]) assert.equal(feedbackPollDelay(false, age, 10), 40)
  assert.equal(feedbackPollDelay(false, 800, 120), 5)
})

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

for (const level of ['native', 'operator'] as const)
  test(`${level} LAN requests are serialized and closing discards a late response`, async (t) => {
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
      level,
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

for (const mac of [true, false]) {
  const platform = mac ? 'macOS' : 'iOS'
  test(`paired ${platform} ignores legacy remote grants and never sends WebRTC input`, async (t) => {
    const { link, sockets, peers, messages } = fixture(
      t,
      (op) => {
        if (op === 'local_open') return { available: false, phonePaired: true }
        if (op === 'service') return { key: 'fixture', iceServers: [], relay: false }
        throw Error('unexpected native command')
      },
      'operator',
    )
    Object.assign(window, mac ? { __FARM_MACOS__: true } : { __FARM_IOS__: true, __FARM_MOBILE__: true })
    await setImmediate()
    sockets[0].message('connected')
    sockets[0].message('available')
    await setImmediate()
    const peer = peers[0]
    peer.channel.onmessage?.({
      data: JSON.stringify({
        type: 'state',
        duck: {
          now: 1,
          simulated: false,
          pilot: { ios: !mac, paired: mac, remote: true, enrolled: true },
        },
      }),
    })
    const state = messages.at(-1)
    assert.ok(state?.type === 'state')
    assert.equal(state.duck.pilot, undefined)
    for (const op of ['claim', 'pulse', 'drive'] as const) {
      assert.equal(
        link.send({
          v: 1,
          duck: 'a'.repeat(32),
          session: 'unit-test',
          gen: 4,
          seq: 1,
          id: 'one',
          at: 32,
          op,
          data: {},
          ttl: 950,
        }),
        false,
      )
    }
    assert.deepEqual(peer.packets, [])
  })
}

test('LAN stick samples can overlap one slow receipt without queuing old frames or delaying center', async (t) => {
  const first = deferred<unknown>()
  const sent: Command[] = []
  const opened = deferred<void>()
  const { link } = fixture(t, (op, args) => {
    if (op === 'local_open') return { available: true, session: 'lan' }
    if (op === 'local_status') {
      opened.resolve()
      return new Promise(() => {})
    }
    if (op === 'local_intent') {
      sent.push((args as { command: Command }).command)
      return first.promise
    }
  })
  await opened.promise
  let time = 100
  t.mock.method(performance, 'now', () => time)
  function send(seq: number, y: number) {
    assert.ok(
      link.send({
        v: 1,
        duck: 'a'.repeat(32),
        session: 'lan',
        gen: 4,
        seq,
        id: String(seq),
        at: time,
        op: 'drive',
        data: { y },
        ttl: 240,
      }),
    )
  }
  send(1, 0.3)
  // Hand the frame to IPC in the same turn as the ownership check. A
  // protection notice can revoke the session before the next task.
  assert.equal(sent[0]?.seq, 1)
  time += 5
  send(2, 0.4)
  time += 45
  send(3, 0.5)
  time += 50
  send(4, 0.6)
  send(5, 0)
  assert.deepEqual(
    sent.map((c) => c.seq),
    [1, 3, 5],
  )
  first.resolve({ type: 'receipt' })
  await setImmediate()
  assert.equal(sent.length, 3)
})

test('iOS switches from Wi-Fi to signaling and back without waiting for an offline socket or old poll', async (t) => {
  let opens = 0
  const old = deferred<unknown>()
  const ready = deferred<void>()
  const { link, sockets, timers, messages } = fixture(
    t,
    (op) => {
      if (op === 'local_open') {
        opens++
        return opens === 2
          ? { available: false, phonePaired: true }
          : { available: true, session: 'lan' + opens, iosPilot: true }
      }
      if (op === 'local_status') {
        ready.resolve()
        return opens === 1 ? old.promise : new Promise(() => {})
      }
      if (op === 'service') return { key: 'fixture' }
      assert.equal(op, 'local_close')
    },
    'operator',
  )
  Object.assign(window, { __FARM_MOBILE__: true, __FARM_IOS__: true })
  await ready.promise
  const switchNetwork = async () => {
    link.restart()
    const [key, timer] = [...timers][0]
    assert.equal(timer.ms, 420)
    timers.delete(key)
    timer.fn()
    await setImmediate()
  }
  await switchNetwork()
  assert.equal(link.info.iosPilot, false)
  sockets[0].message('connected')
  sockets[0].message('offline')
  assert.equal(link.info.failure, 'Duck offline')
  await switchNetwork()
  old.reject(new Error('old session gone'))
  sockets[0].onclose?.({ code: 1006 })
  await setImmediate()
  assert.equal(link.info.route, 'Authenticated LAN')
  assert.equal(link.info.iosPilot, true)
  assert.equal(link.info.failure, '')
  assert.deepEqual(messages.at(-1), { type: 'connected', session: 'lan3' })
})

test('a failed ICE attempt retries with TLS relay, then returns to direct-first on network change', async (t) => {
  const tls = 'turns:turn.cloudflare.com:443?transport=tcp'
  const servers = [
    { urls: ['stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:turn.cloudflare.com:3478?transport=udp', tls], username: 'test', credential: 'test' },
  ]
  const { sockets, peers, requests, timers, link } = fixture(t)
  const negotiate = async (index: number) => {
    sockets[index].message('connected')
    sockets[index].message('available')
    requests[index].resolve(Response.json({ iceServers: servers, relay: true }))
    await setImmediate()
    return peers[index]
  }
  function next() {
    const timer = [...timers.values()].find((x) => x.ms < 15000)
    assert.ok(timer)
    timers.clear()
    timer.fn()
  }
  const initial = await negotiate(0)
  assert.equal(initial.config.iceTransportPolicy, 'all')
  const timer = [...timers.values()].find((x) => x.ms === 15000)
  assert.ok(timer)
  timer.fn()
  next()
  const second = await negotiate(1)
  assert.equal(second.config.iceTransportPolicy, 'relay')
  assert.deepEqual(second.config.iceServers, [{ ...servers[1], urls: [tls] }])
  link.restart()
  next()
  const third = await negotiate(2)
  assert.equal(third.config.iceTransportPolicy, 'all')
  assert.deepEqual(third.config.iceServers, servers)
})

test('video keeps its own last measured route only until the next session', async (t) => {
  const { link, sockets, requests, peers } = fixture(t)
  sockets[0].message('available')
  requests[0].resolve(Response.json({ iceServers: [], relay: false }))
  await setImmediate()
  link.info.route = 'Direct · ICE'
  link.requestCamera(true, true)
  await setImmediate()
  const signal = JSON.parse(peers[0].packets[0])
  Object.assign(peers[1], {
    connectionState: 'connected',
    getStats: async () =>
      new Map<string, object>([
        ['transport', { type: 'transport', selectedCandidatePairId: 'selected' }],
        ['selected', { type: 'candidate-pair', remoteCandidateId: 'remote' }],
        ['remote', { candidateType: 'relay' }],
      ]),
  })
  peers[0].channel.onmessage?.({
    data: JSON.stringify({ type: 'camera', revision: signal.revision, sdp: { type: 'answer' } }),
  })
  await setImmediate()
  assert.equal(link.info.videoRoute, 'TURN relay')
  assert.equal(link.info.route, 'Direct · ICE')
  link.requestCamera(false, true)
  assert.equal(link.info.videoRoute, undefined)
  assert.equal(link.info.lastVideoRoute, 'TURN relay')
  link.restart()
  assert.equal(link.info.lastVideoRoute, undefined)
})

test('passive telemetry resumes after a stall and a subsequent busy timeout switches to TLS', async (t) => {
  const { link, sockets, peers, requests, timers, intervals, messages } = fixture(t)
  let now = 1000
  t.mock.method(performance, 'now', () => now)
  async function connect(i: number) {
    sockets[i].message('connected')
    sockets[i].message('available')
    requests[i].resolve(
      Response.json({
        relay: true,
        iceServers: [{ urls: 'turns:turn.cloudflare.com:443?transport=tcp' }],
      }),
    )
    await setImmediate()
    return peers[i]
  }
  const p = await connect(0)
  p.channel.onopen?.()
  const state = (owner: string) =>
    p.channel.onmessage?.({
      data: JSON.stringify({ type: 'state', duck: { owner } }),
    })
  state('')
  const tick = [...intervals.values()][0]
  now += 4100
  tick()
  assert.equal(link.info.state, 'Waiting for telemetry')
  assert.equal(messages.at(-1)?.type, 'offline')
  assert.equal(sockets[0].readyState, 1)
  state('')
  assert.equal(link.info.state, 'Connected')
  assert.equal(messages.at(-1)?.type, 'state')
  state('unit-test')
  now += 4100
  tick()
  assert.equal(link.info.failure, 'Telemetry unavailable')
  assert.equal(sockets[0].readyState, 3)
  const retry = [...timers.values()].find((t) => t.ms < 1000)
  assert.ok(retry)
  retry.fn()
  const next = await connect(1)
  assert.equal(next.config.iceTransportPolicy, 'relay')
  assert.deepEqual(next.packets, [])
})

function packedSnapshot(value: unknown) {
  return Uint8Array.from(gzipSync(JSON.stringify(value))).buffer
}

test('remote snapshots only carry bounded state for the current duck', async () => {
  const state = { type: 'state', duck: { id: 'duck', now: 81, sampled: 74 } }
  assert.deepEqual(await readRemoteState(packedSnapshot(state), 'duck'), state)
  for (const invalid of [
    { type: 'revoked' },
    { type: 'receipt' },
    { ...state, duck: { ...state.duck, id: 'other' } },
    { ...state, duck: { ...state.duck, sampled: 99 } },
    { ...state, oversized: 'x'.repeat(140000) },
  ])
    await assert.rejects(readRemoteState(packedSnapshot(invalid), 'duck'))
  await assert.rejects(readRemoteState(new ArrayBuffer(100), 'duck'))
})

test('a delayed snapshot cannot replace a fresh readout or cross a reconnect', async (t) => {
  const { link, sockets, peers, messages } = fixture(
    t,
    (op) => {
      if (op === 'local_open') return { available: false, phonePaired: true }
      if (op === 'service') return { key: 'fixture', iceServers: [], relay: false }
      throw Error('unexpected native operation')
    },
    'operator',
  )
  await setImmediate()
  sockets[0].message('connected')
  sockets[0].message('available')
  await setImmediate()
  const p = peers[0]
  const make = (now: number) => ({ type: 'state', duck: { id: 'a'.repeat(32), now, sampled: now - 1 } })
  const snapshot = (now: number) =>
    p.snapshots.onmessage?.({ data: packedSnapshot(make(now)) as unknown as string })
  p.channel.onmessage?.({ data: JSON.stringify(make(4)) })
  snapshot(3)
  snapshot(5)
  for (let i = 0; i < 100 && messages.filter((m) => m.type === 'state').length < 2; i++)
    await new Promise((r) => setTimeout(r, 2))
  snapshot(6)
  link.restart()
  await new Promise((r) => setTimeout(r, 15))
  assert.deepEqual(
    messages.filter((m) => m.type === 'state'),
    [make(4), make(5)],
  )
})

test('split state survives a lost full packet without reusing control fields or diagnostic timestamps', async () => {
  const cache = new RemoteDiagnostics()
  const sample = {
    id: 'duck',
    boot: 5,
    simulated: false,
    now: 650,
    sampled: 510,
    feedback: true,
    owner: '',
    motionReport: null,
    joints: jointIds.map((id) => [id, 610, id + 1, null, true]),
  }
  const quick = (data = sample, diagnostics = cache) =>
    readRemoteState(packedSnapshot({ type: 'state', compact: true, duck: data }), 'duck', diagnostics)
  const full = (now: number, temp: number) =>
    readRemoteState(
      packedSnapshot({
        type: 'state',
        duck: {
          ...sample,
          now,
          sampled: now - 10,
          owner: 'other',
          pilot: { remote: true },
          motionReport: { homed: true },
          cpuTemp: temp,
          joints: jointIds.map((id) => ({ id, at: now - 5, actual: 99, temp })),
        },
      }),
      'duck',
      cache,
    )
  const first = (await quick()).duck
  assert.equal(first.joints[0].actual, 11)
  assert.equal(first.joints[0].temp, null)
  assert.equal(first.uptime, null)
  await full(450, 35)
  await full(330, 30)
  const d = (await quick()).duck
  assert.equal(d.owner, '')
  assert.equal(d.pilot, undefined)
  assert.equal(d.motionReport, null)
  assert.equal(d.sampled, 510)
  assert.equal(d.diagnosticsAt, 440)
  assert.equal(d.cpuTemp, 35)
  assert.equal(d.joints[0].at, 610)
  assert.equal(d.joints[0].diagnosticsAt, 445)
  assert.equal(d.joints[0].temp, 35)
  assert.equal((await quick({ ...sample, feedback: false })).duck.joints[0].temp, null)
  assert.equal((await quick({ ...sample, boot: 6 })).duck.cpuTemp, null)
  assert.equal((await quick({ ...sample, now: 3500 })).duck.cpuTemp, null)
  assert.equal((await quick(sample, new RemoteDiagnostics())).duck.cpuTemp, null)
  await assert.rejects(quick({ ...sample, joints: [] }))
  await assert.rejects(
    quick({ ...sample, joints: sample.joints.map((row) => [row[0], 900, 1, null, true]) }),
  )
})
