import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { Page } from '@playwright/test'

// Virtual Macs may have no usable host candidates. Keep the actual WebRTC
// negotiation, transport and decoder, with a TURN endpoint on loopback only.
export async function loopbackTurn(page: Page, source: 'worker' | 'camera') {
  const credential = randomBytes(24).toString('hex')
  const server = spawn('./artifacts/relay', [], { env: { LOCAL_RELAY_SECRET: credential } })
  const stop = async () => {
    if (!server.pid || server.exitCode !== null || server.signalCode !== null) return
    const done = once(server, 'exit')
    server.kill()
    await done
  }
  try {
    const endpoint = await new Promise<string>((resolve, reject) => {
      server.once('error', reject)
      server.once('exit', () => reject(new Error('Local TURN server exited before startup')))
      server.stdout.once('data', (data) => resolve(String(data).trim()))
    })
    if (!/^127\.0\.0\.1:\d+$/.test(endpoint)) throw Error('Expected a loopback TURN server')
    await page.addInitScript(
      ({ endpoint, credential, source }) => {
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(config?: RTCConfiguration) {
            if (source === 'worker') {
              if (!config?.iceServers?.some((s) => s.urls === 'stun:stun.cloudflare.com:3478'))
                throw Error('Expected the local Worker ICE configuration')
            } else if (config?.iceServers?.length) throw Error('Unexpected external LAN ICE server')
            super({
              ...config,
              iceTransportPolicy: source === 'worker' ? 'relay' : 'all',
              iceServers: [{ urls: 'turn:' + endpoint + '?transport=udp', username: 'test', credential }],
            })
          }
        }
      },
      { endpoint, credential, source },
    )
    return stop
  } catch (error) {
    await stop()
    throw error
  }
}
