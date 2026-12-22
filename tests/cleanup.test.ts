import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanupSandbox } from './cleanup'

const noDelay = async () => {}

test('sandbox teardown recovers a lost response and verifies that the record is gone', async () => {
  const calls: string[] = []
  const replies = [0, 503, 404, 429, 404]
  await cleanupSandbox(async (action) => {
    calls.push(action)
    const reply = replies.shift()
    if (!reply) throw new TypeError('Offline')
    return reply
  }, noDelay)
  assert.deepEqual(calls, ['wipe', 'wipe', 'wipe', 'status', 'status'])
})

test('sandbox teardown refuses to mark a live, unauthorized or unreachable room as removed', async () => {
  for (const [status, count] of [
    [200, 2],
    [403, 1],
    [504, 5],
  ] as const) {
    let calls = 0
    await assert.rejects(
      cleanupSandbox(async () => {
        calls++
        return status
      }, noDelay),
      /unconfirmed/,
    )
    assert.equal(calls, count)
  }
})
