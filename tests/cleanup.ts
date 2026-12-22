import { setTimeout as sleep } from 'node:timers/promises'

// Only the sandbox owner and only the id created by the current test. A
// response can be lost after a wipe commits, so verify with a separate read.
export async function cleanupSandbox(
  send: (op: 'wipe' | 'status') => Promise<number>,
  wait: (delay: number) => Promise<unknown> = sleep,
) {
  for (const action of ['wipe', 'status'] as const) {
    for (const delay of [0, 500, 1500, 4000, 9000]) {
      if (delay) await wait(delay)
      let code: number
      try {
        code = await send(action)
      } catch {
        code = 0
      }
      if (code === 404 || (action === 'wipe' && code === 200)) break
      if ((code && code < 500 && code !== 429) || delay === 9000)
        throw new Error('Sandbox cleanup ' + action + ' unconfirmed (' + (code || 'network') + ')')
    }
  }
}
