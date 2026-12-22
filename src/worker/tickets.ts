import { DurableObject } from 'cloudflare:workers'
import { digest, FIVE, token, type Env } from './common'

export type Ticket = { duck: string; nonce: string; expires: number }
type Entry = Ticket & { code: string; ticket: string; claim: string }
export class TicketDesk extends DurableObject<Env> {
  private sql: SqlStorage
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS codes(code TEXT PRIMARY KEY,ticket TEXT UNIQUE,duck TEXT UNIQUE,nonce TEXT,expires INTEGER,claim TEXT)',
    )
    this.sql.exec('CREATE TABLE IF NOT EXISTS counters(k TEXT PRIMARY KEY,n INTEGER,expires INTEGER)')
  }
  private schedule() {
    this.ctx.waitUntil(
      this.ctx.storage
        .getAlarm()
        .then((t) => (t === null ? this.ctx.storage.setAlarm(Date.now() + FIVE) : undefined)),
    )
  }
  consume(ip: string, kind: string) {
    const [max, duration] =
      kind === 'claim'
        ? [12, 60000]
        : kind === 'create'
          ? [24, FIVE]
          : kind === 'turn'
            ? [12, 60000]
            : [100, 60000]
    const now = Date.now()
    const key = kind + ip + Math.floor(now / duration)
    const count = this.sql
      .exec<{ n: number }>(
        'INSERT INTO counters VALUES (?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1 RETURNING n',
        key,
        now + duration,
      )
      .one().n
    if (count === 1) this.schedule()
    return count <= max ? 0 : Math.ceil((duration - (now % duration)) / 1000)
  }
  async issue(duck: string, nonce: string, ttl = FIVE) {
    const expires = Date.now() + Math.min(FIVE, ttl)
    const ticket = token(),
      hash = await digest(ticket)
    for (let i = 0; i < 10; i++) {
      const value = crypto.getRandomValues(new Uint32Array(1))[0]
      if (value >= 4200000000) continue
      const code = (value % 100000000).toString().padStart(8, '0')
      const key = await digest(code)
      const ok = this.sql
        .exec(
          'INSERT OR IGNORE INTO codes VALUES (?,?,?,?,?,?) ON CONFLICT(duck) DO UPDATE SET code=excluded.code,ticket=excluded.ticket,nonce=excluded.nonce,expires=excluded.expires,claim=excluded.claim RETURNING duck',
          key,
          hash,
          duck,
          nonce,
          expires,
          '',
        )
        .toArray()
      if (ok.length) {
        this.schedule()
        return { code, ticket, expires }
      }
    }
    throw new Error('Cannot reserve code')
  }
  async lookup(value: string, claim: string) {
    const hash = await digest(value)
    const now = Date.now()
    const found = claim
      ? this.sql
          .exec<Entry>(
            "UPDATE codes SET claim=? WHERE (code=? OR ticket=?) AND expires>? AND (claim='' OR claim=?) RETURNING *",
            claim,
            hash,
            hash,
            now,
            claim,
          )
          .toArray()
      : this.sql
          .exec<Entry>(
            "SELECT * FROM codes WHERE (code=? OR ticket=?) AND expires>? AND claim=''",
            hash,
            hash,
            now,
          )
          .toArray()
    const row = found[0]
    return row ? { duck: row.duck, nonce: row.nonce, expires: row.expires } : null
  }
  discard(duck: string, nonce: string) {
    this.sql.exec('DELETE FROM codes WHERE duck=? AND nonce=?', duck, nonce)
  }
  async alarm() {
    const t = Date.now()
    this.sql.exec('DELETE FROM codes WHERE expires<=?', t)
    this.sql.exec('DELETE FROM counters WHERE expires<=?', t)
    if (this.sql.exec('SELECT duck FROM codes UNION ALL SELECT k FROM counters LIMIT 1').toArray().length)
      await this.ctx.storage.setAlarm(t + FIVE)
  }
}
