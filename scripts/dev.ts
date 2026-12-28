import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'

const children = new Set<ChildProcess>()
const args = process.argv.slice(2)
const preview = args.includes('--preview')
const port = Number(process.env.FARM_PORT || 8787)
let stopping = false
function start(name: string, params: string[]) {
  const child = spawn(name, params, {
    shell: process.platform === 'win32',
    stdio: 'inherit',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  })
  children.add(child)
  child.once('error', () => stop(1))
  child.once('exit', (code, signal) => {
    children.delete(child)
    if (!stopping && (code || signal || name !== 'pnpm')) stop(code || 1)
  })
  return child
}
function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const c of children) c.kill('SIGTERM')
  process.exitCode = code
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop())
const [code] = await once(start('pnpm', ['build']), 'exit')
if (code === 0 && !stopping) {
  start('wrangler', [
    'dev',
    '--env',
    'preview',
    '--local',
    '--no-infer-origin-from-routes',
    '--ip',
    '127.0.0.1',
    '--port',
    String(port),
    '--log-level',
    'warn',
  ])
  const api = 'http://127.0.0.1:' + port
  for (let i = 0; i < 150 && !stopping; i++) {
    const ready = await fetch(api + '/api/health', { signal: AbortSignal.timeout(800) })
      .then((r) => r.ok)
      .catch(() => false)
    if (ready) {
      console.log('Built site and API  ' + api)
      if (!preview) start('vite', ['--host', '127.0.0.1', '--port', '5173', '--strictPort'])
      break
    }
    if (i === 149) {
      console.error('Local Worker did not start. Check the selected ports.')
      stop(1)
    }
    await wait(200)
  }
}
