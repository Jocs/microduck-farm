import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

import type { Pending, Terminal } from '../src/web/api'
type Invite = { code: string; expires: number }
type Roster = { pending?: Pending; terminals: Terminal[] }
const name = (process.argv[2] || 'Pip').replace(/[^a-z0-9]/gi, '').slice(0, 18)
const origin = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw new Error('Only a local test Worker is allowed')
const { key, admin } = JSON.parse(readFileSync('.work/sim/' + name + '.json', 'utf8'))
const id = createHash('sha256').update(key).digest('hex').slice(0, 32)
const localForm = randomBytes(32).toString('hex')
let host = '',
  invitation: Invite | undefined
function manage(action: 'issue'): Promise<Invite>
function manage(action: 'terminals'): Promise<Roster>
function manage(action: string, data: Record<string, string>): Promise<unknown>
async function manage(action: string, data = {}) {
  const r = await fetch(origin + '/api/v1/d/' + id + '/' + action, {
    method: 'POST',
    headers: {
      'X-Farm-Native': '1',
      Authorization: 'Bearer ' + admin,
      'content-type': 'application/json',
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(5500),
  })
  if (!r.ok) throw new Error('Manager request could not be completed')
  return r.json()
}
const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const form = (op: string, label: string, subject = '') =>
  '<form action="/" method="post"><input type="hidden" name="nonce" value="' +
  localForm +
  '"><input type="hidden" name="op" value="' +
  op +
  '"><input type="hidden" name="subject" value="' +
  esc(subject) +
  '"><button>' +
  label +
  '</button></form>'
const server = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  // A no-referrer policy serializes the Origin of an HTML POST as "null".
  // Keep it on loopback and never forward it to another port or host.
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; style-src 'unsafe-inline'",
  )
  if (req.headers.host === host && req.method === 'GET' && req.url === '/favicon.ico') {
    res.writeHead(204)
    res.end()
    return
  }
  if (req.headers.host !== host || req.url !== '/' || !['GET', 'POST'].includes(req.method ?? '')) {
    res.writeHead(404)
    res.end('Not found')
    return
  }
  try {
    if (req.method === 'POST') {
      if (
        req.headers.origin !== 'http://' + host ||
        req.headers['content-type'] !== 'application/x-www-form-urlencoded' ||
        Number(req.headers['content-length'] || '9999') > 650
      ) {
        res.writeHead(403)
        res.end('Local forms only')
        return
      }
      let body = ''
      for await (const part of req) {
        body += part
        if (body.length > 650) throw new Error('Invalid request')
      }
      const input = new URLSearchParams(body),
        op = input.get('op') ?? '',
        subject = input.get('subject') || ''
      if (input.get('nonce') !== localForm || !['issue', 'confirm', 'deny', 'revoke'].includes(op)) {
        res.writeHead(403)
        res.end('Stale form')
        return
      }
      if (op === 'issue') {
        const { code, expires } = await manage('issue')
        invitation = { code, expires }
      } else {
        if (!/^[a-f0-9]{12,64}$/.test(subject)) throw new Error('Invalid terminal')
        await manage(op, op === 'revoke' ? { terminal: subject } : { claim: subject })
        if (op !== 'revoke') invitation = undefined
      }
      res.writeHead(303, { Location: '/' })
      res.end()
      return
    }
    const { pending, terminals } = await manage('terminals')
    if (pending || (invitation && invitation.expires < Date.now())) invitation = undefined
    const approve = pending
      ? '<section><h2>Access request</h2><p>' +
        esc(pending.label) +
        ' · #' +
        esc(pending.claim.slice(-4)) +
        '</p>' +
        form('confirm', 'Approve', pending.claim) +
        form('deny', 'Decline', pending.claim) +
        '</section>'
      : ''
    const invite = invitation
      ? '<section><h2>Pairing code</h2><output>' +
        esc(invitation.code) +
        '</output><p>Expires at ' +
        new Date(invitation.expires).toLocaleTimeString() +
        '. Use once.</p></section>'
      : ''
    const guests = terminals
      .filter((t) => !t.manager)
      .map(
        (t) =>
          '<li>' +
          esc(t.label) +
          ' · #' +
          esc(t.id.slice(-4)) +
          ' · ' +
          (t.online ? 'Online' : 'Offline') +
          ' ' +
          form('revoke', 'Revoke', t.id) +
          '</li>',
      )
      .join('')
    res.end(
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Local simulator · MicroDuck Farm</title><style>body{background:#faf8f2;color:#101018;max-width:36rem;margin:7vh auto;padding:0 22px;font:16px/1.5 system-ui}h1{font-size:40px;line-height:1;margin:20px 0}section{margin-top:20px;padding:18px;border:2px solid;border-radius:6px;background:white;box-shadow:4px 4px #08080c}h2{font-size:20px;margin:0}form{display:inline-block}button,a{background:#ffd23f;color:#08080c;display:inline-block;border:2px solid;border-radius:4px;font:inherit;font-weight:700;padding:8px 12px;margin:6px 8px 4px 0;text-decoration:none;cursor:pointer}a{background:white}button:hover{background:#ff7a2f}output{font:bold 31px monospace;letter-spacing:5px}li{margin-bottom:14px}small{font-weight:bold}</style><main><small>MICRODUCK FARM · LOCAL SIMULATOR MANAGER</small><h1>' +
        esc(name) +
        ' · #' +
        id.slice(-6).toUpperCase() +
        '</h1><p>This page manages one virtual device. Generate a private code, enter it in the local console and refresh here to approve the request.</p><a target="_blank" rel="noreferrer" href="' +
        origin +
        '/app/add?simulator=1">Add in console ↗</a><a href="/">Refresh</a>' +
        (pending ? '' : form('issue', invitation ? 'Replace code' : 'Generate code')) +
        invite +
        approve +
        '<section><h2>Paired terminals</h2>' +
        (guests ? '<ul>' + guests + '</ul>' : '<p>No guests yet.</p>') +
        '</section></main></html>',
    )
  } catch {
    res.writeHead(503)
    res.end(
      'Check that the simulator and local Worker are running. Refresh to retry. A pending invitation may have expired.',
    )
  }
})
server.requestTimeout = 9000
server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing manager port')
  host = '127.0.0.1:' + address.port
  console.log('Local simulator manager  http://' + host + '/')
})
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
