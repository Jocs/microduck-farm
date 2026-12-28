import { invoke } from '@tauri-apps/api/core'
import type { Skin } from '../core/protocol'
export const isNative = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
export const isDesktop = () => isNative() && !('__FARM_MOBILE__' in window)
export const isIOS = () => isNative() && '__FARM_MOBILE__' in window && '__FARM_IOS__' in window
export const isMacWindow = () => isDesktop() && '__FARM_MACOS__' in window
export async function native<T>(op: string, args: Record<string, unknown> = {}) {
  if (!isNative()) throw new Error('Use the installed app for on-site maintenance.')
  // Dispatch before yielding. A lazy import here can let an already sampled
  // drive frame reach IPC after a newer state has revoked ownership.
  try {
    return await invoke<T>(op, args)
  } catch (e) {
    if (e instanceof Error) throw e
    throw new Error(String(e))
  }
}
const storageDenied = 'Secure storage unavailable. Unlock this device and check app permissions.'
export function isStorageDenied(error: unknown) {
  return isNative() && error instanceof Error && error.message === storageDenied
}
// Only a user action may clear the native denial for this one credential.
export function retryStorage(demo: boolean, id: string) {
  return native<void>('retry_storage', { id, demo })
}
export class APIError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export type Invitation = {
  id: string
  name: string
  skin: Skin
  expires: number
  online: boolean
  approved?: boolean
  manager?: boolean
  terminal?: string
}
export type Ticket = Invitation & { code: string; ticket: string }
export type Terminal = { id: string; label: string; online: boolean; manager: boolean }
export type Pending = { claim: string; label: string; expires: number }
export type Access = { pending: Pending | null; terminals: Terminal[] }
export function base(demo: boolean) {
  return '/api/' + (demo ? 'demo/' : '') + 'v1/'
}
export async function api<T>(demo: boolean, path: string, data: Record<string, string> = {}): Promise<T> {
  if (isNative()) return native('service', { path, data, demo })
  const r = await fetch(base(demo) + path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
    cache: 'no-store',
    signal: AbortSignal.timeout(9500),
  })
  const json = (await r.json()) as T & { error?: string }
  if (!r.ok) throw new APIError(json.error || 'Connection failed. Try again.', r.status)
  return json
}
export function unit<T>(demo: boolean, id: string, path: string, data: Record<string, string> = {}) {
  return api<T>(demo, 'd/' + id + '/' + path, data)
}
export function route() {
  if (isNative()) {
    const target = new URLSearchParams(location.search).get('route') ?? ''
    return /^\/app(?:[/?]|$)/.test(target) ? target : '/app'
  }
  return location.pathname.replace(/\/$/, '') || '/'
}
export function url(path: string) {
  if (!isNative()) return path
  const [target, fragment] = path.split('#')
  return '/index.html?route=' + encodeURIComponent(target) + (fragment ? '#' + fragment : '')
}
export function go(path: string) {
  location.href = url(path)
}
// Standalone WebRTC fixtures run only on the loopback preview Worker.
export const standaloneSimulator = () =>
  !isNative() &&
  typeof location !== 'undefined' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
  location.pathname === '/app/add' &&
  new URLSearchParams(location.search).get('simulator') === '1'
export function getTicket() {
  if (typeof location === 'undefined') return
  const m = location.hash.match(/^#(ticket|sandbox)=([a-f0-9]{64})$/)
  if (!m) return
  history.replaceState(null, '', location.pathname + location.search)
  // Scrub retired hardware links without retaining or redeeming their secrets.
  if (m[1] === 'sandbox') return { demo: true, value: m[2] }
}
export const incoming = getTicket()
