import type { DuckRoom } from './room'
import type { TicketDesk } from './tickets'
export type Env = {
  STAGE: 'production' | 'preview'
  DUCKS: DurableObjectNamespace<DuckRoom>
  TICKETS: DurableObjectNamespace<TicketDesk>
  ASSETS: Fetcher
  VERSION: { id: string }
  TURN_KEY_ID?: string
  TURN_KEY_API_TOKEN?: string
  TURN_DEVICE_IDS?: string
}
export const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
export async function digest(input: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
}
export function json(data: unknown, status = 200, cookie?: string) {
  const h = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  })
  if (cookie) h.set('Set-Cookie', cookie)
  return new Response(JSON.stringify(data), { status, headers: h })
}
export const error = (reason: string, status = 400) => json({ error: reason }, status)
export const idOK = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s)
export const hashOK = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
export const label = (s: unknown, fallback = 'Duck') =>
  typeof s === 'string'
    ? s
        .replace(/[^\p{L}\p{N} ._-]/gu, '')
        .trim()
        .slice(0, 28) || fallback
    : fallback
export function cookie(id: string, value: string, demo: boolean, tls: boolean) {
  return (
    (tls ? '__Secure-' : '') +
    'farm=' +
    value +
    '; Path=/api/' +
    (demo ? 'demo/' : '') +
    'v1/d/' +
    id +
    '/; Max-Age=' +
    (value ? 2592000 : 0) +
    '; HttpOnly; SameSite=Strict' +
    (tls ? '; Secure' : '')
  )
}
export const FIVE = 300000
export const DAY = 86400000
