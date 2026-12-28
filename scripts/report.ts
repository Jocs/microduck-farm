/** Recompute the acceptance summary from observed samples. No network or shell access. */
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Audit } from '../tests/accessibility'
import type { GalleryReport } from '../tests/gallery'
import type { GuardRound } from '../tests/guard'
import type { Measurement } from '../tests/loading'
import type { LockSample } from '../tests/lock'
import type { Observation, RTCReport, SoakReport } from '../tests/rtc'
import type { BrowserRun } from './evidence'
import type { SmokeReport } from './public-smoke'
import { buildDigest, type Release } from './build-digest.ts'
import { readIndex } from './gallery-index.ts'
import { measurements } from './results.ts'

const root = 'docs/evidence/'
type Times = { started: string; ended: string }
type BrowserEvidence = {
  http: Omit<SmokeReport, 'started'> & { started: string }
  browser: { runs: { tests: BrowserRun[] }[]; ok: boolean; passed: number; total: number }
  axe: Audit[]
  competition: {
    started: string
    httpsEdge: string[]
    socketEdge: string[]
    complete: boolean
    cleaned: boolean
    rounds: {
      mode: string
      grants: number
      rejectedClaims: number
      rejectedWrites: number
      forwardSamples: number[]
      lateReplays: number
      rejoinedWithControl: boolean
      exitDeltaMs: number
    }[]
  }
  lifecycle: {
    complete: boolean
    errors: string[]
    samples: { event: string; ackMs: number; stopped: boolean; visible: boolean }[]
  }
  lock: { complete: boolean; samples: LockSample[] }
}
type PlatformEvidence = {
  'linux-service': Times & {
    ok: boolean
    checks: string[]
    simulatedPad: { originalDriveAxes: number; timeoutMs: number; killMs: number; frames: number }
    bridgeRestartsMs: number[]
    guardRestartMs: number
    bridgeSha256: string
  }
  'index-build': { matchesWorkingBuild: Record<string, boolean>; sha256: string[] }
  ios: {
    passedTests: number
    failedTests: number
    returns: { background: boolean; returnedToViewOnly: boolean }[]
    records: { name: string; width: number; height: number }[]
    devices: { model: string; os: string; platform: string }[]
  }
  macos: { observations: unknown[]; launch: string; finished: string; packageSHA256: string }
  windows: {
    runtimeTested: boolean
    signed: boolean
    checked: string[]
    packaged: Record<string, { sha256: string }>
  }
  android: { check: boolean; clippy: boolean; manifest: boolean; apk: boolean; runtimeTested: boolean }
  'android-kotlin': {
    compiled: boolean
    apk: boolean
    runtimeTested: boolean
    farmWarnings: number
    contract: string
    lockSha256: string
    pluginSha256: string
    testSha256: string
  }
}
const read = <T>(key: string): T => JSON.parse(readFileSync(root + key + '.json', 'utf8'))
const round = (x: number) => Math.round(x * 1000) / 1000
const stats = (values: number[]) => {
  assert.ok(values.length && values.every(Number.isFinite))
  const x = values.toSorted((a, b) => a - b)
  const quantile = (p: number) => round(x[Math.ceil(x.length * p) - 1])
  return { n: x.length, min: round(x[0]), median: quantile(0.5), p95: quantile(0.95), max: quantile(1) }
}
export type Stats = ReturnType<typeof stats>
function windowOf(data: Times) {
  assert.ok(Date.parse(data.ended) >= Date.parse(data.started))
  return { start: data.started, end: data.ended }
}
const releases = read<Release[]>('deployments')
function marker(stage: string) {
  const release = releases.findLast((r) => r.stage === stage)
  assert.ok(release, 'No deployment for ' + stage)
  return release
}

function browser(stage: string) {
  const get = <K extends keyof BrowserEvidence>(key: K) => read<BrowserEvidence[K]>(key + '-' + stage)
  const http = get('http')
  const b = get('browser')
  const axe = get('axe')
  const comp = get('competition')
  const life = get('lifecycle')
  const lock = get('lock')
  assert.ok(http.ok && http.cleaned && http.productionInjectionBlocked && http.webSocket)
  assert.equal(http.upgrade, 101)
  assert.ok(http.assets.length >= 20 && http.checks.some((c) => c.status === 404))
  if (stage !== 'local') {
    assert.ok(http.dns.length && http.tls?.authorized)
    assert.equal(http.version, marker(stage).version)
    assert.equal(http.origin, marker(stage).address)
    assert.equal(marker(stage).percent, 100)
  }
  const tests = b.runs.flatMap((r) => r.tests)
  assert.ok(b.ok && b.passed === b.total && b.passed === tests.length)
  assert.equal(b.passed, stage === 'local' ? 115 : 113)
  assert.ok(tests.every((t) => t.status === 'passed' && t.retry === 0))
  const expiry = tests.filter((t) => t.name.includes('expired invitation'))
  assert.equal(expiry.length, 2)
  if (stage === 'production') assert.ok(expiry.every((t) => t.elapsedMs >= 300000))
  assert.ok(axe.length === 64 && axe.every((r) => !r.failures.length && !r.errors.length && r.checks > 0))
  const screens = readdirSync(root + stage).filter((x) => x.endsWith('.jpg'))
  const score: Record<string, number[]> = {}
  for (const engine of ['chromium', 'webkit']) {
    assert.ok(tests.some((x) => x.browser === engine && x.name.startsWith('blocked storage')))
    const audio = read<{
      stage: string
      engine: string
      started: string
      finished: string
      before: number
      after: number
      peak: { sine: number; triangle: number }
    }>('audio-' + stage + '-' + engine)
    const singing = tests.find((x) => x.browser === engine && x.name.startsWith('09 synchronized'))
    assert.ok(singing && Date.parse(singing.start) <= Date.parse(audio.started))
    assert.ok(Date.parse(audio.finished) <= Date.parse(singing.start) + singing.elapsedMs + 100)
    assert.ok(audio.stage === stage && audio.engine === engine && !audio.before && !audio.after)
    assert.ok(audio.peak.sine > 0.001 && audio.peak.triangle > 0.001)
    score[engine] = [round(audio.peak.sine), round(audio.peak.triangle)]
    for (const view of [
      'look-left',
      'look-right',
      'soccer-setup',
      'soccer-run',
      'soccer-goal',
      'tour-1440-games',
      'tour-390-share',
      'tour-844-compatibility',
      'tour-390-faq',
    ]) {
      assert.ok(screens.includes(engine + '-' + view + '.jpg'), [stage, engine, view].join(' '))
    }
    for (const width of [390, 844, 768, 1440, 1920]) {
      for (const view of [
        'home',
        'demo',
        'drive',
        'empty',
        'pair',
        'health',
        'joints',
        'fault',
        'chorus',
        'stop',
      ]) {
        assert.ok(
          screens.includes([engine, width, view].join('-') + '.jpg'),
          [stage, engine, width, view].join(' '),
        )
      }
    }
  }
  assert.ok(comp.complete && comp.cleaned && comp.rounds.length === 20)
  for (const mode of ['Explore', 'Laser', 'Person', 'Football'])
    assert.equal(comp.rounds.filter((r) => r.mode === mode).length, 5)
  assert.ok(
    comp.rounds.every(
      (r) =>
        r.grants === 1 &&
        r.rejectedClaims === 2 &&
        r.rejectedWrites === 2 &&
        r.forwardSamples.every((n) => n > 0) &&
        r.lateReplays === 0 &&
        !r.rejoinedWithControl &&
        r.exitDeltaMs >= 0 &&
        r.exitDeltaMs <= 1000,
    ),
  )
  assert.ok(
    lock.complete &&
      lock.samples.length === 20 &&
      lock.samples.every((s) => s.zero && s.unsubscribed && s.locks >= s.round && s.freezes >= s.round),
  )
  assert.ok(
    life.complete &&
      !life.errors.length &&
      life.samples.length === 40 &&
      life.samples.every((s) => s.stopped && s.visible),
  )
  const ack = (event: string) => {
    const data = stats(life.samples.filter((s) => s.event === event).map((s) => s.ackMs))
    assert.equal(data.n, 20)
    return data
  }
  return {
    version: http.version,
    checks: http.checks.length,
    assets: http.assets.length,
    tls: http.tls?.protocol,
    ws: http.upgrade,
    httpStarted: http.started,
    browserStarted: new Date(Math.min(...tests.map((t) => Date.parse(t.start)))).toISOString(),
    browserFinished: new Date(
      Math.max(...tests.map((t) => Date.parse(t.start) + t.elapsedMs)),
    ).toISOString(),
    passed: b.passed,
    score,
    shots: screens.length,
    expiryCaseMs: expiry.map((x) => x.elapsedMs),
    axeViews: axe.length,
    axePasses: axe.reduce((n, s) => n + s.checks, 0),
    competitionStarted: comp.started,
    competitionHttpsEdges: comp.httpsEdge,
    competitionSocketEdges: comp.socketEdge,
    competitionExitMs: stats(comp.rounds.map((r) => r.exitDeltaMs)),
    lateReplays: comp.rounds.reduce((a, b) => a + b.lateReplays, 0),
    browserFreezeToZeroMs: stats(lock.samples.map((s) => s.deviceDeltaMs)),
    switchAckMs: ack('switch'),
    offlineAckMs: ack('offline'),
    sandboxCleanup: http.cleaned && comp.cleaned,
  }
}

function rtc() {
  const data = read<RTCReport & Times>('rtc')
  assert.ok(data.ok && data.routes.length === 40 && data.clients.length === 40)
  assert.ok(
    data.monitors[0].requests.length === 40 &&
      data.monitors[0].requests.every(
        (r) => r.Kind === 'zero' && r.Reason === 'stop requested' && r.AfterMS <= 300,
      ),
  )
  const all = data.routes.map((x, i) => ({ ...x, client: data.clients[i] }))
  assert.ok(
    all.every(
      (r) =>
        r.drive &&
        r.firstState > 0 &&
        r.firstVideo > 0 &&
        r.frames > 0 &&
        !r.client.errors.length &&
        r.client.controlTicks >= 3 &&
        r.client.stats.decoded > 3 &&
        !r.client.releases &&
        !r.client.stale,
    ),
  )
  const perPath = (relay: boolean) => {
    const samples = all.filter((r) => (r.stats.local === 'relay') === relay)
    assert.equal(samples.length, 20)
    const recorded = data.samples.find((s) => s.relay === relay)
    assert.ok(recorded)
    const stateMs = stats(samples.map((r) => r.firstState))
    const firstFrameMs = stats(samples.map((r) => r.firstVideo))
    assert.equal(stateMs.p95, round(recorded.p95Connection))
    assert.equal(firstFrameMs.p95, round(recorded.p95Video))
    assert.ok(stateMs.p95 <= 3000 && firstFrameMs.p95 <= 3000)
    return {
      path: [...new Set(samples.map((r) => r.stats.local + '/' + r.stats.remote))],
      stateMs,
      firstFrameMs,
      displayedFrames: samples.reduce((n, x) => n + x.client.frames, 0),
      decoded: samples.reduce((n, x) => n + x.client.stats.decoded, 0),
      perSessionAgeP95Ms: stats(samples.map((r) => r.client.p95Age)),
    }
  }
  return {
    ...windowOf(data),
    platform: data.platform,
    firstRoundPerPathSeconds: data.targetSeconds,
    subsequentRoundSeconds: 1.2,
    host: perPath(false),
    localTurn: perPath(true),
  }
}

function guard() {
  const g = read<Times & { ok: boolean; rounds: GuardRound[] }>('guard')
  assert.ok(g.ok && g.rounds.length === 50)
  const calculate = (scenario: string, kind: string) => {
    const x = g.rounds.filter((r) => r.scenario === scenario && r.Kind === kind)
    assert.equal(x.length, kind === 'zero' ? 5 : 20)
    for (const mode of kind === 'zero' ? ['Manual'] : ['Explore', 'Laser', 'Person', 'Football'])
      assert.equal(x.filter((r) => r.mode === mode).length, 5)
    assert.ok(x.every((r) => r.AfterMS >= 0 && r.AfterMS <= (kind === 'zero' ? 300 : 1000)))
    if (scenario === 'expired')
      assert.ok(x.every((r) => r.after?.stopped && r.after.revoked && r.after.rejectedLateInput))
    return stats(x.map((r) => r.AfterMS))
  }
  const tests = readFileSync(root + 'bridge.log.txt', 'utf8')
  const goWatch = (event: string, kind: string) => {
    const lines = tests
      .split('\n')
      .filter((line) => line.includes(event + ' #') && line.includes(' ' + kind + ' '))
    const result = stats(lines.map((line) => Number(line.match(/([0-9.]+) ms/)?.[1])))
    assert.ok(result.n === 20 && result.max <= (kind === 'zero' ? 300 : 1000))
    return result
  }
  return {
    ...windowOf(g),
    modes: [...new Set(g.rounds.map((s) => s.mode))],
    expiredZeroMs: calculate('expired', 'zero'),
    expiredExitMs: calculate('expired', 'exit'),
    killZeroMs: calculate('killed', 'zero'),
    killExitMs: calculate('killed', 'exit'),
    goHeartbeatZeroMs: goWatch('heartbeat-loss', 'zero'),
    goHeartbeatExitMs: goWatch('heartbeat-loss', 'exit'),
    goKillZeroMs: goWatch('bridge-kill', 'zero'),
    goKillExitMs: goWatch('bridge-kill', 'exit'),
  }
}

function soak() {
  const data = read<SoakReport & Times>('soak')
  assert.ok(data.ok && data.wallSeconds >= 1800 && data.clients.length === 3)
  assert.ok(!data.interruptions.length && data.highestInputGap > 0 && data.highestInputGap < 205)
  const rows: { second: number; ms: number; states: Observation[] }[] = readFileSync(
    root + 'soak.ndjson',
    'utf8',
  )
    .trim()
    .split('\n')
    .map((r) => JSON.parse(r))
  assert.equal(rows.length, 1800)
  assert.equal(data.initial.length, 3)
  assert.ok(data.initial.every((s) => s.device.active === 1 && s.device.type === 'snapshot'))
  const initial = data.initial[0]
  assert.ok(initial.device.driving && initial.peer.stats.decoded > 0 && initial.device.acceptedDrives > 0)
  let lastAccepted = initial.device.acceptedDrives
  let lastDecoded = initial.peer.stats.decoded
  let priorMs = 0
  const tickGaps: number[] = []
  const zero = initial.device.zero
  rows.forEach(({ second, ms, states }, i) => {
    assert.ok(second === i + 1 && ms > priorMs && states.length === 3)
    tickGaps.push(ms - priorMs)
    priorMs = ms
    const d = states[0].device
    assert.ok(d.driving && d.zero === zero && d.acceptedDrives > 0)
    assert.ok(d.acceptedDrives > lastAccepted && states[0].peer.stats.decoded > lastDecoded)
    assert.ok(d.peakDriveGap <= data.highestInputGap)
    lastAccepted = d.acceptedDrives
    lastDecoded = states[0].peer.stats.decoded
    assert.ok(
      states.every(
        (s) =>
          s.device.type === 'snapshot' &&
          s.device.active === 1 &&
          s.peer.activeGap <= 1000 &&
          s.peer.stale === 0,
      ),
    )
    assert.ok(
      states
        .slice(1)
        .every((s) => !s.device.driving && !s.device.acceptedDrives && !s.peer.stats.decoded),
    )
  })
  const [primary] = data.clients
  const decoded = primary.stats.decoded - initial.peer.stats.decoded
  const bytes = primary.stats.bytes - initial.peer.stats.bytes
  assert.equal(primary.device.peakDriveGap, data.highestInputGap)
  assert.ok(decoded > data.wallSeconds * 15 && primary.p95Age > 0 && primary.p95Age < 500)
  assert.ok(primary.peakAge < 500)
  assert.ok(data.clients.slice(1).every((s) => !s.stats.decoded))
  assert.ok(data.monitors.every((m) => m.ready))
  assert.ok(
    data.monitors[0].requests.some(
      (r) => r.Kind === 'zero' && r.Reason === 'stop requested' && r.AfterMS <= 300,
    ),
  )
  assert.ok(!data.monitors.some((m) => m.requests.some((r) => r.Reason === 'timeout')))
  return {
    start: data.runStart,
    end: data.runEnd,
    finished: data.ended,
    driveIntervalMs: data.driveIntervalMs,
    seconds: round(data.wallSeconds),
    samples: rows.length,
    tickGapMs: stats(tickGaps),
    peakInputGapMs: round(data.highestInputGap),
    interruptions: data.interruptions.length,
    acceptedDrives: primary.device.acceptedDrives - initial.device.acceptedDrives,
    framesPresented: primary.frames - initial.peer.frames,
    decoded,
    peakFrameAgeMs: primary.peakAge,
    frameAgeP95Ms: primary.p95Age,
    dropped: primary.stats.dropped - initial.peer.stats.dropped,
    lostPackets: primary.stats.lost - initial.peer.stats.lost,
    bytes,
    mbps: round((bytes * 8) / (1e6 * data.wallSeconds)),
    simulators: data.clients.map((s, i) => {
      assert.ok(s.hz >= 15 && s.maxGap < 1000 && !s.stale && !s.errors.length && !s.releases)
      return {
        name: s.name,
        hz: round(s.hz),
        summaryHz: round(s.samples / data.wallSeconds),
        states: s.states - data.initial[i].peer.states,
        stale: s.stale,
        longestGapMs: round(s.maxGap),
        rssStartMiB: round(s.firstRSS / 1048576),
        rssLastMiB: round(s.lastRSS / 1048576),
        peakRssMiB: round(s.peakRSS / 1048576),
        cpuPercentSingleCore: round((s.cpu.user + s.cpu.system) / 1e4 / data.wallSeconds),
        simulatedC: s.device.temp,
      }
    }),
  }
}

function native() {
  const vm = read<PlatformEvidence['linux-service']>('linux-service')
  const clean = read<PlatformEvidence['index-build']>('index-build')
  const ios = read<PlatformEvidence['ios']>('ios')
  const mac = read<PlatformEvidence['macos']>('macos')
  const win = read<PlatformEvidence['windows']>('windows')
  const android = read<PlatformEvidence['android']>('android')
  const kotlin = read<PlatformEvidence['android-kotlin']>('android-kotlin')
  assert.equal(vm.ok, true)
  assert.equal(vm.checks.length, 20)
  assert.equal(vm.simulatedPad.originalDriveAxes, 6)
  assert.ok(vm.simulatedPad.timeoutMs >= 180 && vm.simulatedPad.timeoutMs < 300)
  assert.ok(vm.simulatedPad.killMs < 300 && vm.simulatedPad.frames >= 7)
  assert.equal(vm.bridgeRestartsMs.length, 20)
  assert.ok(
    ios.passedTests >= 3 &&
      ios.failedTests === 0 &&
      ios.returns.length === 20 &&
      ios.returns.every((r) => r.background && r.returnedToViewOnly),
  )
  assert.ok(ios.records.length >= 12 && mac.observations.length >= 8)
  assert.ok(ios.records.some((r) => r.name === 'chorus-stopped' && r.width > r.height))
  assert.ok(android.check && android.clippy && android.manifest && !android.apk && !android.runtimeTested)
  assert.ok(!win.runtimeTested && !win.signed && win.checked.includes('NSIS CRC32'))
  const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
  assert.ok(kotlin.compiled && !kotlin.apk && !kotlin.runtimeTested && !kotlin.farmWarnings)
  assert.equal(kotlin.contract, 'FarmVaultPlugin JVM contract passed')
  assert.equal(kotlin.lockSha256, hash('scripts/android-kotlin-lock.json'))
  assert.equal(kotlin.pluginSha256, hash('src-tauri/android/FarmVaultPlugin.kt'))
  assert.equal(kotlin.testSha256, hash('tests/FarmVaultContract.kt'))
  assert.equal(vm.bridgeSha256, hash('artifacts/duck-bridge-linux-arm64'))
  assert.deepEqual(clean.matchesWorkingBuild, {
    web: true,
    nativeResources: true,
    bridge: true,
    bridgeGzip: true,
  })
  assert.deepEqual(clean.sha256, [vm.bridgeSha256, hash('artifacts/duck-bridge-linux-arm64.gz')])
  assert.equal(mac.packageSHA256, hash('artifacts/macos/MicroDuck-Farm-local.zip'))
  for (const [name, o] of Object.entries(win.packaged)) assert.equal(o.sha256, hash(name))
  return {
    linuxArm64: {
      ...windowOf(vm),
      checks: vm.checks.length,
      bridgeRestartMs: stats(vm.bridgeRestartsMs),
      guardRestartMs: vm.guardRestartMs,
      bridgeSha256: vm.bridgeSha256,
    },
    ios: {
      device: ios.devices[0],
      backgroundReturns: ios.returns.length,
      shots: ios.records.length,
      simulatorZip: hash('artifacts/Farm-simulator.zip'),
      unsignedZip: hash('artifacts/Farm-unsigned.zip'),
    },
    mac: {
      launch: mac.launch,
      finished: mac.finished,
      checks: mac.observations.length,
      zip: mac.packageSHA256,
    },
    windows: { crossBuilt: true, runtimeTested: win.runtimeTested },
    android: {
      rustCheck: android.check,
      kotlinJVM: kotlin.compiled,
      pluginContract: kotlin.contract,
      manifest: android.manifest,
      apk: android.apk,
      runtimeTested: android.runtimeTested,
    },
  }
}

function loading() {
  const data = read<
    Times & {
      complete: boolean
      stage: string
      coldContexts: boolean
      origin: string
      measurements: Measurement[]
    }
  >('loading-production')
  assert.ok(data.complete && data.stage === 'production' && data.coldContexts)
  assert.equal(data.origin, marker('production').address)
  const rows = data.measurements
  assert.equal(rows.length, 40)
  assert.ok(rows.every((x) => x.overflowPx === 0 && x.readyMs > 0 && (x.ttfbMs ?? 0) > 0))
  type Metric =
    'ttfbMs' | 'readyMs' | 'firstContentMs' | 'largestContentMs' | 'layoutShiftSum' | 'demoOpenMs'
  const result: Record<string, Record<string, Record<Metric, Stats | null>>> = {}
  for (const engine of ['chromium', 'webkit']) {
    result[engine] = {}
    for (const path of ['/', '/app', '/app/demo', '/docs']) {
      const samples = rows.filter((x) => x.engine === engine && x.path === path)
      assert.deepEqual(
        samples.map((x) => x.width).sort((a, b) => a - b),
        [390, 768, 844, 1440, 1920],
      )
      if (path === '/') assert.ok(samples.every((x) => (x.demoOpenMs ?? 0) > 0 && x.renderer === 'ready'))
      const metric = (name: Metric) => {
        const values = samples.map((x) => x[name]).filter((v): v is number => Number.isFinite(v))
        return values.length ? stats(values) : null
      }
      result[engine][path] = {
        ttfbMs: metric('ttfbMs'),
        readyMs: metric('readyMs'),
        firstContentMs: metric('firstContentMs'),
        largestContentMs: metric('largestContentMs'),
        layoutShiftSum: metric('layoutShiftSum'),
        demoOpenMs: metric('demoOpenMs'),
      }
    }
  }
  return { ...windowOf(data), contexts: rows.length, results: result }
}
function gallery() {
  const data = read<GalleryReport & Times>('gallery')
  assert.equal(data.runs.length, 6)
  for (const engine of ['chromium', 'webkit']) {
    for (const width of [390, 844, 1440])
      assert.ok(
        data.runs.some(
          (r) =>
            r.width === width && r.engine === engine && r.sources === 4 && r.resources === 'file only',
        ),
      )
  }
  const files = readIndex().farmCaptures
  for (const stage of ['production', 'preview', 'local', 'ios']) {
    const actual = readdirSync(root + stage)
      .filter((f) => /\.(jpg|webp)$/.test(f))
      .sort()
    assert.deepEqual(files[stage], actual)
    assert.equal(data.files[stage], actual.length)
  }
  return {
    ...windowOf(data),
    files: data.files,
    total: Object.values(data.files).reduce((n, v) => n + v, 0),
  }
}

const publicTests = ['local', 'preview', 'production'].map((stage) => [stage, browser(stage)] as const)
const preview = marker('preview')
const prod = marker('production')
assert.equal(prod.build, preview.build)
assert.equal(buildDigest(), prod.build)
for (const item of [preview, prod]) {
  assert.match(item.version, /^[a-f0-9-]{36}$/)
  const dir = 'artifacts/releases/' + item.version
  const archive = JSON.parse(readFileSync(dir + '/release.json', 'utf8'))
  assert.equal(archive.deployment, item.deployment)
  assert.equal(buildDigest(dir), item.build)
}
const digest = (stage: string) =>
  read<SmokeReport>('http-' + stage)
    .assets.map((a) => a.file + ':' + a.sha256)
    .sort()
assert.deepEqual(digest('preview'), digest('production'))
assert.deepEqual(digest('local'), digest('production'))
assert.equal(read<{ ok: boolean }>('manager').ok, true)
for (const [name, total] of [
  ['device', 54],
  ['worker', 2],
]) {
  const tap = readFileSync(root + name + '.tap', 'utf8')
  assert.ok(
    tap.includes('# pass ' + total + '\n') && tap.includes('# fail 0\n') && tap.includes('# skipped 0\n'),
  )
}
assert.match(readFileSync(root + 'rust.log.txt', 'utf8'), /test result: ok\. 13 passed; 0 failed/)
const result = {
  generatedAt: new Date().toISOString(),
  scope: 'Simulated preview. Public Worker and isolated software tests only.',
  production: prod,
  preview,
  rtc: rtc(),
  guard: guard(),
  soak: soak(),
  browser: Object.fromEntries(publicTests),
  coldLoad: loading(),
  gallery: gallery(),
  native: native(),
}
export type Acceptance = typeof result
writeFileSync(root + 'acceptance.json', JSON.stringify(result, null, 2) + '\n')
writeFileSync('docs/RESULTS.md', measurements(result))
console.log('Validated measurements, deployment identity, build parity and local artifact hashes.')
