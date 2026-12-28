import { DurableObject } from 'cloudflare:workers'
import { Device } from '../core/device'
import { type Skin, valid } from '../core/protocol'
import { cookie, DAY, digest, type Env, error, hashOK, json, label, token } from './common'
import type { Ticket } from './tickets'
import { pairedIceServers } from './ice'

type Grant = {
  native?: boolean
  id: string
  key: string
  label: string
  manager: boolean
  expires: number
}
type Pending = Grant & { nonce: string }
type Auth = {
  standalone?: boolean
  root?: string
  id: string
  name: string
  skin: Skin
  demo: boolean
  owner: Grant
  bridge: string
  phone?: Grant // Bridge 0.4.0 storage
  controllers?: Grant[]
  guests: Grant[]
  pending: Pending | null
  nonce: string
  issued?: string
  expires: number
}
type Attachment = { sid: string; terminal: string; role: 'bridge' | 'manager' | 'guest'; until: number }
type Form = Record<string, string>
type RequestInfo = {
  local: boolean
  proof: string
  native: boolean
  tls: boolean
  guest: string
  device: boolean
}
const controllers = (d: Auth) => d.controllers ?? (d.phone ? [d.phone] : [])
const controllerGrant = (key: string): Grant => ({
  key,
  native: true,
  id: token().slice(0, 12),
  manager: false,
  label: 'Controller',
  expires: Number.MAX_SAFE_INTEGER,
})
const manager = (key: string, demo: boolean): Grant => ({
  id: token().slice(0, 12),
  key,
  label: demo ? 'Simulator manager' : 'Native manager',
  manager: true,
  expires: demo ? Date.now() + DAY : Number.MAX_SAFE_INTEGER,
})
export class DuckRoom extends DurableObject<Env> {
  private data?: Auth
  private sim?: Device
  private timer?: ReturnType<typeof setInterval>
  private rates = new Map<string, { from: number; n: number }>()
  private lastBroadcast = 0
  private issuing = false
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS state(k INTEGER PRIMARY KEY, value TEXT NOT NULL)')
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS ws_tokens(k TEXT PRIMARY KEY, proof TEXT NOT NULL, until_ms INTEGER NOT NULL)',
    )
    const row = ctx.storage.sql.exec<{ value: string }>('SELECT value FROM state WHERE k=1').toArray()[0]
    if (row) this.data = JSON.parse(row.value)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  private persist() {
    if (!this.data) return
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO state VALUES(1,?)', JSON.stringify(this.data))
    let earliest = this.data.expires
    for (const g of this.data.guests) earliest = Math.min(earliest, g.expires)
    if (this.data.pending) earliest = Math.min(earliest, this.data.pending.expires)
    if (earliest < Number.MAX_SAFE_INTEGER) this.ctx.waitUntil(this.ctx.storage.setAlarm(earliest))
  }
  private sockets(tag?: string) {
    return this.ctx.getWebSockets(tag).filter((w) => w.readyState === 1)
  }
  private send(data: unknown, tag?: string) {
    const s = JSON.stringify(data)
    for (const ws of this.sockets(tag)) {
      try {
        ws.send(s)
      } catch {
        ws.close(1011, 'Send interrupted')
      }
    }
  }
  private meta() {
    const d = this.data
    if (!d) throw new Error('Duck unavailable')
    return {
      id: d.id,
      name: d.name,
      skin: d.skin,
      online: d.demo ? (this.sim?.d.online ?? d.skin !== 'dot') : this.sockets('bridge').length > 0,
    }
  }
  private access(key: string, native: boolean) {
    const d = this.data
    if (!d || !key || d.expires <= Date.now()) return
    if ((d.demo || native) && d.owner.key === key) return d.owner
    if (!d.demo && native) {
      const paired = controllers(d).find((g) => g.key === key)
      if (paired) return paired
    }
    return d.guests.find((g) => g.expires > Date.now() && g.key === key)
  }
  private kick(terminal: string) {
    for (const ws of this.sockets(terminal)) {
      ws.send(JSON.stringify({ type: 'revoked' }))
      this.lost(ws)
      ws.close(4003, 'Revoked')
    }
  }
  private wipe() {
    for (const ws of this.sockets()) {
      ws.send(JSON.stringify({ type: 'revoked' }))
      ws.serializeAttachment(null)
      ws.close(4003, 'Closed')
    }
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.rates.clear()
    this.data = undefined
    this.sim = undefined
    this.ctx.storage.sql.exec('DELETE FROM ws_tokens')
    this.ctx.storage.sql.exec('DELETE FROM state')
  }
  alarm() {
    const d = this.data
    if (!d) return
    const now = Date.now()
    this.ctx.storage.sql.exec('DELETE FROM ws_tokens WHERE until_ms<=?', now)
    if (d.expires <= now) {
      this.wipe()
      return
    }
    if (d.pending && d.pending.expires <= now) d.pending = null
    d.guests = d.guests.filter((g) => {
      if (g.expires <= now) this.kick(g.id)
      return g.expires > now
    })
    this.persist()
  }
  async register(id: string, demo: boolean, form: Form, auth: RequestInfo) {
    if (this.data && this.data.expires <= Date.now()) this.wipe()
    if (!demo && (!auth.device || !hashOK(form.owner) || auth.proof.slice(0, 32) !== id))
      return error('Device identity required', 403)
    const standalone = !demo && auth.local && this.env.STAGE === 'preview' && form.simulator === '1'
    const raw = form.controllers ?? form.phone ?? ''
    const keys = demo || !raw ? [] : [...new Set(raw.split(','))]
    if (keys.length > 12 || keys.some((k) => !hashOK(k) || k === form.owner || k === auth.proof))
      return error('Invalid controller registration')
    if (this.data) {
      if (demo || this.data.bridge !== auth.proof) return error('Identity is in use', 409)
      if (standalone !== !!this.data.standalone) {
        this.data.standalone = standalone
        this.persist()
      }
      // Only the authenticated bridge publishes controller digests. Preserve
      // socket identities across upgrades and close only removed terminals.
      const previous = controllers(this.data)
      if (previous.map((g) => g.key).join(',') !== keys.join(',')) {
        for (const g of previous) if (!keys.includes(g.key)) this.kick(g.id)
        this.data.controllers = keys.map(
          (key) => previous.find((g) => g.key === key) ?? controllerGrant(key),
        )
        delete this.data.phone
        this.persist()
      }
      if (form.root && this.data.root !== form.root) {
        this.data.root = form.root
        this.persist()
      }
      if (form.owner !== this.data.owner.key) {
        this.kick(this.data.owner.id)
        this.data.owner = manager(form.owner, false)
        this.data.nonce = ''
        this.data.pending = null
        this.persist()
      }
      return json(this.meta())
    }
    const skin = form.skin === 'echo' || form.skin === 'dot' ? form.skin : 'pip'
    const secret = token()
    const key = demo ? await digest(secret) : form.owner
    if (this.data) return error('Identity is in use', 409)
    this.data = {
      id,
      demo,
      standalone,
      root: demo ? '' : form.root || '',
      name: label(form.name),
      skin,
      owner: manager(key, demo),
      bridge: demo ? '' : auth.proof,
      controllers: keys.map(controllerGrant),
      guests: [],
      pending: null,
      nonce: '',
      expires: demo ? Date.now() + DAY : Number.MAX_SAFE_INTEGER,
    }
    this.persist()
    return json(this.meta(), 201, demo ? cookie(id, secret, true, auth.tls) : undefined)
  }
  async pending(t: Ticket, auth: RequestInfo, form: Form, preview: boolean) {
    const d = this.data
    if (!d || d.id !== t.duck || d.expires <= Date.now() || t.expires <= Date.now())
      return error('Expired or used code', 410)
    if (!d.demo && !(auth.local && d.standalone)) return error('Hardware invitations are disabled', 403)
    // The manager can approve while an HTTP reply is lost. Re-issue only
    // the same credential. The client then checks its actual grant via status.
    if (!preview && d.guests.some((g) => g.key === auth.guest && g.expires > Date.now()))
      return json({ ...this.meta(), approved: false, expires: t.expires }, 202)
    if (d.nonce !== t.nonce) return error('Expired or used code', 410)
    if (preview) return json({ ...this.meta(), expires: t.expires })
    const current = this.access(auth.proof, auth.native)
    if (current) return json({ ...this.meta(), approved: true, manager: current.manager })
    if (d.guests.length >= 12) return error('Revoke an unused terminal first', 409)
    if (d.pending && d.pending.expires > Date.now() && d.pending.key !== auth.guest)
      return error('Already claimed', 409)
    if (!d.pending || d.pending.key !== auth.guest) {
      d.pending = {
        native: auth.native,
        id: token().slice(0, 12),
        key: auth.guest,
        label: label(form.label, 'Browser'),
        manager: false,
        expires: t.expires,
        nonce: t.nonce,
      }
      this.persist()
      this.send(
        { type: 'pending', claim: d.pending.id, label: d.pending.label, expires: t.expires },
        'manager',
      )
    }
    return json({ ...this.meta(), approved: false, terminal: d.pending.id, expires: t.expires }, 202)
  }
  async operate(op: string, form: Form, auth: RequestInfo) {
    const d = this.data
    if (!d || d.expires <= Date.now()) return error('Unknown duck', 404)
    const invitations = d.demo || (auth.local && d.standalone)
    if (!invitations && ['issue', 'confirm', 'deny'].includes(op))
      return error('Hardware invitations are disabled', 403)
    if (auth.device && d.bridge === auth.proof && !d.demo) {
      if (op === 'unregister') {
        this.wipe()
        await this.env.TICKETS.getByName('bridge').discard(d.id, d.issued || d.nonce)
        return json({ removed: true })
      }
      if (op === 'leases')
        return json({
          guests: Object.fromEntries(
            d.guests
              .filter((g) => g.native && g.expires > Date.now())
              .map((g) => [g.key, Math.min(Date.now() + DAY, g.expires)]),
          ),
        })
      if (op === 'turn') return this.credentials(d)
    }
    const grant = this.access(auth.proof, auth.native)
    if (!grant) {
      if (
        invitations &&
        op === 'status' &&
        d.pending?.key === auth.proof &&
        d.pending.expires > Date.now()
      )
        return json({ ...this.meta(), approved: false }, 202)
      return error('Authorization missing, expired or revoked', 403)
    }
    if (op === 'status')
      return json({
        ...this.meta(),
        manager: grant.manager,
        approved: true,
        terminal: grant.id,
        root: auth.native && !d.demo ? d.root : undefined,
      })
    if (op === 'turn' && !d.demo) return this.credentials(d, grant)
    if (op === 'socket-ticket' && auth.native) {
      const key = token(),
        hash = await digest(key)
      const sql = this.ctx.storage.sql
      sql.exec('DELETE FROM ws_tokens WHERE until_ms<=?', Date.now())
      if (sql.exec<{ n: number }>('SELECT count(*) AS n FROM ws_tokens').one().n >= 20)
        return error('Try again shortly', 429)
      if (!this.access(auth.proof, true)) return error('Revoked', 403)
      sql.exec('INSERT INTO ws_tokens VALUES(?,?,?)', hash, auth.proof, Date.now() + 25000)
      this.ctx.waitUntil(
        this.ctx.storage
          .getAlarm()
          .then((a) =>
            !a || a > Date.now() + 30000 ? this.ctx.storage.setAlarm(Date.now() + 30000) : undefined,
          ),
      )
      return json({ key })
    }
    if (op === 'remove' && !controllers(d).includes(grant) && !grant.manager) {
      this.kick(grant.id)
      d.guests = d.guests.filter((g) => g.id !== grant.id)
      this.persist()
      this.send({ type: 'leases' }, 'bridge')
      return json({ removed: true }, 200, cookie(d.id, '', d.demo, auth.tls))
    }
    if (!grant.manager) return error('Manager only', 403)
    if (op === 'wipe' && d.demo) {
      this.wipe()
      await this.env.TICKETS.getByName('sandbox').discard(d.id, d.issued || d.nonce)
      return json({ removed: true }, 200, cookie(d.id, '', true, auth.tls))
    }
    if (op === 'issue') {
      if (this.issuing) return error('Invitation generation already in progress', 409)
      if (d.pending && d.pending.expires > Date.now())
        return error('Review the pending request first', 409)
      d.name = label(form.name, d.name)
      d.nonce = token()
      d.issued = d.nonce
      d.pending = null
      this.persist()
      const lifetime = this.env.STAGE === 'preview' && d.demo && form.testTtl === 'short' ? 1300 : 300000
      const nonce = d.nonce
      this.issuing = true
      try {
        const issued = await this.env.TICKETS.getByName(d.demo ? 'sandbox' : 'bridge').issue(
          d.id,
          nonce,
          lifetime,
        )
        if (d !== this.data || d.nonce !== nonce || this.access(auth.proof, auth.native) !== grant)
          return error('Invitation canceled', 410)
        return json({ ...issued, ...this.meta() })
      } finally {
        this.issuing = false
      }
    }
    if (op === 'terminals') {
      const pending =
        invitations && d.pending && d.pending.expires > Date.now()
          ? { claim: d.pending.id, label: d.pending.label, expires: d.pending.expires }
          : null
      return json({
        pending,
        terminals: [d.owner, ...d.guests].map((g) => ({
          id: g.id,
          label: g.label,
          manager: g.manager,
          online: this.sockets(g.id).length > 0,
        })),
      })
    }
    if (op === 'confirm' || op === 'deny') {
      if (op === 'confirm' && d.guests.some((g) => g.id === form.claim)) return json({ approved: true })
      if (
        !d.pending ||
        form.claim !== d.pending.id ||
        d.pending.expires <= Date.now() ||
        d.nonce !== d.pending.nonce
      )
        return error('No valid request', 410)
      if (op === 'confirm') {
        const { id, key, label, native } = d.pending
        d.guests.push({
          id,
          key,
          label,
          native,
          manager: false,
          expires: Math.min(d.expires, Date.now() + DAY * 30),
        })
      }
      d.pending = null
      d.nonce = ''
      this.persist()
      this.send({ type: 'updated' }, 'manager')
      this.send({ type: 'leases' }, 'bridge')
      return json({ approved: op === 'confirm' })
    }
    if (op === 'revoke') {
      if (!d.guests.some((g) => g.id === form.terminal)) return error('Terminal not found', 404)
      d.guests = d.guests.filter((g) => g.id !== form.terminal)
      this.persist()
      this.kick(form.terminal)
      this.send({ type: 'leases' }, 'bridge')
      return json({ revoked: true, pending: !this.meta().online })
    }
    return error('Not found', 404)
  }
  private async credentials(d: Auth, grant?: Grant) {
    const { TURN_KEY_ID, TURN_KEY_API_TOKEN, TURN_DEVICE_IDS } = this.env
    // Only issue relay credentials to a connected Bridge and its authenticated
    // owner or paired terminals. Legacy guest sockets retain direct preview.
    const allowed = TURN_DEVICE_IDS === 'paired' || TURN_DEVICE_IDS?.split(',').includes(d.id)
    const members = [d.owner, ...controllers(d)]
    if (
      !allowed ||
      !TURN_KEY_ID ||
      !TURN_KEY_API_TOKEN ||
      d.standalone ||
      !this.sockets('bridge').length ||
      !members.some((g) => (!grant || grant === g) && this.sockets(g.id).length)
    )
      return json({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }], relay: false })
    const res = await fetch(
      'https://rtc.live.cloudflare.com/v1/turn/keys/' + TURN_KEY_ID + '/credentials/generate-ice-servers',
      {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: { Authorization: 'Bearer ' + TURN_KEY_API_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 3600 }),
      },
    )
    if (!res.ok) return error('Relay unavailable', 503)
    const data = (await res.json()) as { iceServers: RTCIceServer | RTCIceServer[] }
    const servers = Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers]
    const iceServers = pairedIceServers(servers)
    if (
      !iceServers.some(
        (s) => s?.username && s.credential && [s.urls].flat().some((url) => /^turns?:/.test(url)),
      )
    )
      return error('Relay unavailable', 503)
    return json({ iceServers, relay: true, ttl: 3600 })
  }
  private simulator() {
    if (!this.data?.demo) throw new Error('Wrong namespace')
    if (!this.sim) {
      this.sim = new Device(this.data.id, this.data.skin, Date.now())
      this.sim.d.gen = Date.now()
    }
    return this.sim
  }
  private snapshot() {
    if (!this.data?.demo) return
    const sim = this.simulator()
    this.lastBroadcast = Date.now()
    sim.tick(this.lastBroadcast)
    this.send({ type: 'state', duck: { ...sim.d, logs: sim.d.logs.slice(-55) } })
    if ((!sim.d.owner && !sim.d.action && !sim.d.choir) || !this.sockets().length) {
      if (this.timer) clearInterval(this.timer)
      this.timer = undefined
    } else if (!this.timer) this.timer = setInterval(() => this.snapshot(), 50)
  }
  async fetch(request: Request) {
    const d = this.data
    if (!d) return error('Unknown duck', 404)
    const h = request.headers
    const proof = h.get('x-proof') || ''
    const ticket = h.get('x-ticket') || ''
    const one = ticket
      ? this.ctx.storage.sql
          .exec<{ proof: string }>(
            'DELETE FROM ws_tokens WHERE k=? AND until_ms>? RETURNING proof',
            ticket,
            Date.now(),
          )
          .toArray()[0]
      : undefined
    const viaNative = !!one
    const grant = this.access(viaNative ? one.proof : proof, h.get('x-native') === '1' || viaNative)
    const bridge = h.get('x-device') === '1' && !d.demo && d.bridge === proof
    if (!bridge && !grant) return error('Authorization required', 403)
    if (!bridge && grant && (this.sockets().length >= 18 || this.sockets(grant.id).length >= 4))
      return error('Too many sessions', 429)
    if (bridge)
      for (const old of this.sockets('bridge')) {
        this.lost(old)
        old.close(4001, 'Reconnected')
      }
    const pair = new WebSocketPair()
    const sid = token().slice(0, 24)
    const a: Attachment = {
      sid,
      terminal: grant?.id ?? 'device',
      role: bridge ? 'bridge' : grant?.manager ? 'manager' : 'guest',
      until: grant?.expires ?? Number.MAX_SAFE_INTEGER,
    }
    this.ctx.acceptWebSocket(pair[1], [sid, a.role, a.terminal])
    pair[1].serializeAttachment(a)
    pair[1].send(JSON.stringify({ type: 'connected', session: sid }))
    if (d.demo) this.snapshot()
    else if (bridge) {
      this.send({ type: 'available' }, 'manager')
      this.send({ type: 'available' }, 'guest')
    } else pair[1].send(JSON.stringify({ type: this.sockets('bridge').length ? 'available' : 'offline' }))
    const headers = new Headers()
    if (h.get('x-protocol') === '1') headers.set('Sec-WebSocket-Protocol', 'farm.v1')
    return new Response(null, { status: 101, webSocket: pair[0], headers })
  }
  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const a = ws.deserializeAttachment() as Attachment | null
    if (!a || ws.readyState !== 1) return
    const d = this.data
    const now = Date.now()
    if (
      !d ||
      now >= a.until ||
      (a.role !== 'bridge' &&
        !controllers(d).some((g) => g.id === a.terminal) &&
        ![d.owner, ...d.guests].some((g) => g.id === a.terminal))
    ) {
      this.lost(ws)
      ws.close(4003, 'Revoked')
      return
    }
    const r = this.rates.get(a.sid) || { from: now, n: 0 }
    if (now - r.from >= 1000) {
      r.from = now
      r.n = 0
    }
    r.n++
    this.rates.set(a.sid, r)
    if (
      r.n > (d.demo ? 65 : 24) ||
      typeof message !== 'string' ||
      message.length > (d.demo ? 2500 : 52500)
    ) {
      this.lost(ws)
      ws.close(1008, 'Quota exceeded')
      return
    }
    let payload: { type?: string; to?: string; sdp?: RTCSessionDescriptionInit }
    try {
      payload = JSON.parse(message)
    } catch {
      ws.close(1007, 'JSON required')
      return
    }
    if (d.demo) {
      if (payload?.type === 'refresh') {
        if (now - this.lastBroadcast >= 450) this.snapshot()
        return
      }
      if (!valid(payload)) {
        ws.send(JSON.stringify({ type: 'error', reason: 'Invalid command' }))
        return
      }
      const sim = this.simulator()
      const receipt = sim.command(
        payload,
        { session: a.sid, manager: a.role === 'manager', sandbox: true, near: true },
        now,
      )
      ws.send(JSON.stringify({ type: 'receipt', receipt }))
      if ((payload.op !== 'pulse' && payload.op !== 'drive') || !this.timer) this.snapshot()
      return
    }
    if (
      payload?.type !== 'rtc' ||
      typeof payload.sdp?.sdp !== 'string' ||
      !payload.sdp.sdp.startsWith('v=0') ||
      payload.sdp.sdp.length > 48000
    ) {
      ws.send(JSON.stringify({ type: 'error', reason: 'Signaling only' }))
      return
    }
    if (a.role === 'bridge') {
      if (
        typeof payload.to !== 'string' ||
        !/^[a-f0-9]{24}$/.test(payload.to) ||
        payload.sdp.type !== 'answer'
      )
        return
      this.send({ type: 'rtc', sdp: { type: 'answer', sdp: payload.sdp.sdp } }, payload.to)
    } else if (payload.sdp.type === 'offer') {
      if (!this.sockets('bridge').length) {
        ws.send(JSON.stringify({ type: 'offline' }))
        return
      }
      this.send(
        {
          type: 'rtc',
          from: a.sid,
          // Older Bridges treat a phone or owner tag as a remote control grant.
          // A paired socket is authorized only to exchange read-only offers.
          sdp: { type: 'offer', sdp: payload.sdp.sdp },
        },
        'bridge',
      )
    }
  }
  private lost(ws: WebSocket) {
    const a = ws.deserializeAttachment() as Attachment | null
    if (!a) return
    // Explicit replacement and revocation also produce a later close event.
    // Retire the attachment now so that event cannot disconnect a new peer.
    if (ws.readyState === 1) ws.serializeAttachment(null)
    this.rates.delete(a.sid)
    if (this.data?.demo) {
      this.sim?.detach(a.sid, Date.now())
    } else if (a.role === 'bridge') {
      if (this.sockets('bridge').some((live) => live !== ws)) return
      this.send({ type: 'offline' }, 'manager')
      this.send({ type: 'offline' }, 'guest')
    } else this.send({ type: 'left', session: a.sid }, 'bridge')
  }
  webSocketClose(ws: WebSocket, code: number) {
    this.lost(ws)
    if (code !== 1006) ws.close(1000, 'Closed')
    if (this.data?.demo) this.snapshot()
  }
  webSocketError(ws: WebSocket) {
    this.lost(ws)
    ws.close(1011, 'Socket error')
  }
}
