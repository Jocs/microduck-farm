import { spawn, fork } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
import { arch, platform, release } from 'node:os'

const folder = mkdtempSync('/tmp/farm-test-')
const watch = spawn('./artifacts/lease-guard', [folder])
const done = once(watch, 'exit')
const lines = createInterface({ input: watch.stdout })
export type GuardRound = {
  scenario: string
  iteration: number
  mode: string
  speed: number
  Kind: string
  Confirmed: boolean
  Reason: string
  AfterMS: number
  after?: { stopped: boolean; revoked: boolean; rejectedLateInput: boolean }
}
const result: { platform: string[]; started: Date; ended?: Date; ok: boolean; rounds: GuardRound[] } = {
  platform: [platform(), release(), arch()],
  started: new Date(),
  ok: false,
  rounds: [],
}
let child: ReturnType<typeof fork> | undefined
try {
  for (let i = 0; i < 100 && !existsSync(folder + '/watch.sock'); i++) await wait(20)
  assert.ok(existsSync(folder + '/watch.sock'))
  for (const scenario of ['killed', 'expired']) {
    for (let i = 0; i < 25; i++) {
      const mode = ['Manual', 'Explore', 'Laser', 'Person', 'Football'][i % 5]
      const request = once(lines, 'line', { signal: AbortSignal.timeout(7500) })
      child = fork('./tests/crash-driver.ts', [mode, folder + '/watch.sock'], {
        execArgv: ['--import', 'tsx'],
      })
      const end = once(child, 'exit')
      const [before] = await once(child, 'message', { signal: AbortSignal.timeout(5000) })
      assert.ok(before.armed && before.speed > 0)
      assert.equal(before.mode || 'Manual', mode)
      const stopped =
        scenario === 'expired' ? once(child, 'message', { signal: AbortSignal.timeout(3000) }) : undefined
      if (scenario === 'killed') child.kill('SIGKILL')
      const [line] = await request
      const r = JSON.parse(line)
      assert.equal(r.Kind, mode === 'Manual' ? 'zero' : 'exit')
      assert.equal(r.Confirmed, false)
      assert.equal(r.Reason, scenario === 'killed' ? 'link closed' : 'timeout')
      assert.ok(r.AfterMS >= 0 && r.AfterMS <= (mode === 'Manual' ? 300 : 1000))
      const after = stopped ? (await stopped)[0] : undefined
      if (scenario === 'expired') {
        assert.deepEqual(after, { stopped: true, revoked: true, rejectedLateInput: true })
        child.kill('SIGTERM')
      }
      const [, signal] = await end
      assert.equal(signal, scenario === 'killed' ? 'SIGKILL' : 'SIGTERM')
      result.rounds.push({ scenario, iteration: i + 1, mode, speed: before.speed, ...r, after })
      child = undefined
    }
  }
  result.ok = true
  console.log('Independent watchdog · 25 SIGKILL and 25 client heartbeat failures')
} finally {
  child?.kill('SIGKILL')
  watch.kill('SIGTERM')
  await done
  lines.close()
  rmSync(folder, { recursive: true, force: true })
  result.ended = new Date()
  writeFileSync('docs/evidence/guard.json', JSON.stringify(result, null, 2))
}
