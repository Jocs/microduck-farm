import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { pairedIceServers } from '../src/worker/ice'

test('both paired peers retain direct STUN and only use TLS on 443 for relay', () => {
  const stun = 'stun:stun.cloudflare.com:3478'
  const tls = 'turns:turn.cloudflare.com:443?transport=tcp'
  const auth = { username: 'temporary', credential: 'test' }
  const provider = [
    { urls: [stun, 'stun:stun.cloudflare.com:443'] },
    { ...auth, urls: ['turn:turn.cloudflare.com:3478?transport=udp', tls] },
    { ...auth, urls: 'turn:turn.cloudflare.com:80?transport=tcp' },
  ]
  const expected = [{ urls: [stun] }, { ...auth, urls: [tls] }]
  assert.deepEqual(pairedIceServers(provider), expected)
  assert.deepEqual(pairedIceServers([{ urls: stun }, { ...auth, urls: tls }]), expected)
  assert.equal(provider[1].urls.length, 2)
})
