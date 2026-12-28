import {
  ArrowRight,
  Check,
  ClipboardCopy,
  Link,
  Radio,
  ShieldCheck,
  Trash2,
  UserRoundCheck,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import { shortId } from '../../core/protocol'
import {
  type Access,
  api,
  type Invitation,
  isIOS,
  isMacWindow,
  isNative,
  isStorageDenied,
  retryStorage,
  standaloneSimulator,
  type Ticket,
  unit,
} from '../api'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import { Dialog, Portrait } from '../ui'
import { PairingCode } from './DevicePair'

type Close = () => void
export function StorageRetry({ retry, compact }: { retry: () => Promise<void>; compact?: boolean }) {
  const tr = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  return (
    <div className={compact ? 'stack' : 'banner issue storage-retry'} role="alert">
      {!compact && <span>{tr('Secure storage paused. Unlock your device and retry when ready.')}</span>}
      <Button
        type="button"
        variant={compact ? 'link' : 'default'}
        size={compact ? 'default' : 'sm'}
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          fail('')
          try {
            await retry()
          } catch (e) {
            fail((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        {tr('Retry secure storage')}
      </Button>
      {error && <span className="error">{tr(error)}</span>}
    </div>
  )
}
function Countdown({ expires }: { expires: number }) {
  const tr = useTranslation()
  const [sec, tick] = useState(() => Math.ceil((expires - Date.now()) / 1000))
  useEffect(() => {
    const timer = setInterval(() => tick(Math.ceil((expires - Date.now()) / 1000)), 500)
    return () => clearInterval(timer)
  }, [expires])
  return (
    <span className="countdown">
      {sec > 0
        ? tr('Expires in') + ' ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')
        : tr('Expired · generate a new code')}
    </span>
  )
}
export function PairIn({
  farm,
  invitation,
  back,
  done,
}: {
  farm: Farm
  invitation: string
  back: Close
  done: Close
}) {
  const tr = useTranslation()
  const form = useRef<HTMLFormElement>(null)
  const [value, change] = useState(invitation)
  const [preview, set] = useState<Invitation>()
  const [waiting, wait] = useState(false)
  const [paused, pause] = useState(false)
  const [busy, lock] = useState(false)
  const [error, fail] = useState('')
  const [customName, label] = useState<string>()
  const name = customName ?? tr(isNative() ? 'Native app' : 'Web browser')
  const [attempt] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) => v.toString(16).padStart(2, '0')).join(
      '',
    ),
  )
  const demo = farm.demo
  async function lookup() {
    lock(true)
    fail('')
    try {
      set(await api<Invitation>(demo, 'peek', { value, ...(!demo ? { simulator: '1' } : {}) }))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  async function complete(info: Invitation) {
    // Native replies can arrive after Cancel or a switch to another farm.
    if (!form.current) return
    await farm.addDemoGrant(info)
    if (form.current) done()
  }
  const finishWaiting = useEffectEvent(complete)
  async function request() {
    if (!form.current || !preview) return
    if (farm.profiles.some((p) => p.id === preview.id)) {
      await farm.select(preview.id)
      if (form.current) done()
      return
    }
    lock(true)
    fail('')
    try {
      const r = await api<Invitation>(demo, 'claim', {
        value,
        label: name,
        attempt,
        ...(!demo ? { simulator: '1' } : {}),
      })
      if (r.approved) await complete(r)
      else {
        set(r)
        wait(true)
      }
      change('')
    } catch (e) {
      if (isStorageDenied(e)) pause(true)
      else fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  useEffect(() => {
    if (!waiting || !preview || paused) return
    let active = true,
      timeout = 0
    const poll = async () => {
      if (Date.now() >= preview.expires) {
        fail('Request expired. Ask for a new invitation.')
        wait(false)
        set(undefined)
        return
      }
      try {
        const r = await unit<Invitation>(demo, preview.id, 'status')
        if (active && r.approved) {
          await finishWaiting(r)
          return
        }
        if (active) timeout = window.setTimeout(poll, 1650)
      } catch (e) {
        if (!active) return
        if (isStorageDenied(e)) return pause(true)
        if (/revoked|missing|expired|denied/i.test((e as Error).message)) {
          fail('Request declined or expired. Ask the manager to try again.')
          wait(false)
          set(undefined)
        } else timeout = window.setTimeout(poll, 3000)
      }
    }
    timeout = window.setTimeout(poll, 800)
    return () => {
      active = false
      clearTimeout(timeout)
    }
  }, [waiting, preview, demo, paused])
  if (!demo && !standaloneSimulator()) return null
  return (
    <form
      ref={form}
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !waiting && !paused) void (preview ? request() : lookup())
      }}
    >
      <div className="eyebrow">
        <Link size={16} />
        {tr('Simulated invitation')}
      </div>
      {!preview ? (
        <>
          <p>{tr('Open the link shared by the manager or enter the eight-digit code for one duck.')}</p>
          {value.length === 64 ? (
            <div className="callout">
              <ShieldCheck />
              {tr('Private link received. Previewing does not use the invitation.')}
            </div>
          ) : (
            <Label>
              {tr('Pairing code')}
              <Input
                autoComplete="one-time-code"
                name="code"
                className="code-input"
                value={value}
                onChange={(e) => change(e.target.value.replace(/\D/g, '').slice(0, 8))}
                inputMode="numeric"
                pattern="[0-9]{8}"
                required
                placeholder="00000000"
              />
            </Label>
          )}
          <Button variant="primary" disabled={busy || ![8, 64].includes(value.length)}>
            {tr('Check invitation')} <ArrowRight />
          </Button>
        </>
      ) : (
        <>
          <div className="invite">
            <Portrait skin={preview.skin} />
            <div>
              <h3>{preview.name}</h3>
              <code>#{shortId(preview.id)}</code> · {tr(preview.online ? 'Online' : 'Offline')}
            </div>
          </div>
          <Countdown expires={preview.expires} />
          {paused ? (
            <StorageRetry
              retry={async () => {
                await retryStorage(demo, preview.id)
                pause(false)
                if (!waiting) await request()
              }}
            />
          ) : waiting ? (
            <div className="callout">
              <Radio />
              {tr('Waiting for approval. Check {terminal}Device settings on the original terminal.', {
                terminal: preview.terminal
                  ? tr('terminal #{id} in ', { id: preview.terminal.slice(-4) })
                  : '',
              })}
            </div>
          ) : (
            <>
              <Label>
                {tr('Name this terminal')}
                <Input value={name} onChange={(e) => label(e.target.value)} maxLength={28} required />
              </Label>
              <Button variant="primary" disabled={busy || !name.trim()}>
                {tr(
                  farm.profiles.some((p) => p.id === preview.id)
                    ? 'Open existing duck'
                    : 'Request access',
                )}{' '}
                <ArrowRight />
              </Button>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {tr(error)}
        </p>
      )}
      <Button variant="link" type="button" onClick={back}>
        {tr('Cancel')}
      </Button>
    </form>
  )
}
export function Devices({ farm, desktop = false }: { farm: Farm; desktop?: boolean }) {
  const tr = useTranslation()
  const p = farm.activeProfile
  const [ticket, show] = useState<Ticket>()
  const [data, update] = useState<Access>()
  const [syncError, syncFail] = useState('')
  const [error, fail] = useState('')
  const [pending, set] = useState('')
  const [busy, lock] = useState(false)
  const [confirm, ask] = useState<string>()
  const [revoked, note] = useState('')
  const [copy, copied] = useState(false)
  const apple = !farm.demo && (isIOS() || isMacWindow())
  const pairing = apple && (
    <PairingCode
      key={p.id + farm.sid + JSON.stringify(farm.duck?.pairedDevices ?? farm.duck?.phonePaired)}
      farm={farm}
    />
  )
  const ready = p.link !== 'local' && p.level !== 'guest' && p.level !== 'operator'
  const paused = farm.info(p.id).storagePaused
  const pairingRevision = farm.pairingRevision
  const load = useCallback(async () => {
    if (!ready || farm.info(p.id).storagePaused) return
    try {
      const result = await unit<Access>(farm.demo, p.id, 'terminals')
      // Existing guest access can still be revoked. Ignore old approval requests.
      update(
        farm.demo ? result : { pending: null, terminals: result.terminals.filter((t) => !t.manager) },
      )
      syncFail('')
    } catch (e) {
      if (isStorageDenied(e)) farm.pauseStorage(p.id)
      else syncFail((e as Error).message)
    }
  }, [ready, farm, p.id])
  useEffect(() => {
    if (!ready || paused || pairingRevision !== farm.pairingRevision) return
    let active = true,
      timer = 0
    const poll = async () => {
      // A system permission prompt can outlive the normal refresh interval.
      await load()
      if (active && farm.demo) timer = window.setTimeout(poll, 7000)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [ready, paused, farm, pairingRevision, load])
  const perform = async (op: 'issue' | 'confirm' | 'deny' | 'revoke', id?: string) => {
    if (!farm.demo && op !== 'revoke') return
    lock(true)
    fail('')
    note('')
    try {
      if (op === 'issue') {
        show(await farm.offer())
        copied(false)
      } else if (id) {
        const result = await unit<{ pending?: boolean }>(
          farm.demo,
          p.id,
          op,
          op === 'revoke' ? { terminal: id } : { claim: id },
        )
        if (op === 'revoke') {
          ask(undefined)
          note(
            result.pending
              ? 'Cloud access revoked. Device confirmation pending while offline.'
              : 'Access revoked. Session closed.',
          )
        } else {
          show(undefined)
          set(op === 'confirm' ? 'Access approved · view only' : 'Request declined')
        }
      }
      await load()
    } catch (e) {
      if (isStorageDenied(e)) {
        ask(undefined)
        farm.pauseStorage(p.id)
      } else fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  const link = ticket
    ? (isNative() ? 'https://microduckfarm.dev' : location.origin) + '/app/add#sandbox=' + ticket.ticket
    : ''
  if (paused) return <StorageRetry retry={() => farm.resumeStorage(p.id)} />
  if (!farm.demo && !apple && !data?.terminals.length && !revoked && !error) return null
  if (p.level === 'guest')
    return (
      <div className="callout">
        <ShieldCheck />
        {tr(
          !farm.demo
            ? 'To control this duck, choose Add duck and pair with a code.'
            : 'This terminal can view this duck and request control. Only its manager can invite another terminal.',
        )}
      </div>
    )
  return (
    <section className="block stack device-sharing">
      {pairing}
      {farm.demo && (
        <>
          <h3>
            <Users />
            {tr('Connect another device')}
          </h3>
          {desktop ? (
            <ol className="pair-steps">
              <li>
                <strong>{tr('Share a single invitation')}</strong>
                <p>
                  {tr('The link and code for {name} share one use and expire in five minutes.', {
                    name: p.name + ' #' + shortId(p.id),
                  })}
                </p>
              </li>
              <li>
                <strong>{tr('Verify the terminal')}</strong>
                <p>{tr('Match the terminal ID on both devices before you approve the request.')}</p>
              </li>
              <li>
                <strong>{tr('Manage access')}</strong>
                <p>
                  {tr(
                    'Taking back control leaves access in place. Revoke the terminal below to end access.',
                  )}
                </p>
              </li>
            </ol>
          ) : (
            <>
              <p>
                {tr('One invitation for')} {p.name} <code>#{shortId(p.id)}</code>
                {tr('. Review the new terminal before approval.')}
              </p>
              <p>
                {tr(
                  'The link and code share one use and expire in five minutes. An approved device keeps access until you revoke it here, even if you take back the controls.',
                )}
              </p>
            </>
          )}
          <p className="sandbox-note">{tr('Simulated native manager · sandbox access only')}</p>
          {!data?.pending && (
            <Button
              variant="primary"
              disabled={busy || !!farm.chorusTargets.length || farm.stoppingChorus || farm.owns}
              onClick={() => void perform('issue')}
            >
              {tr(ticket ? 'Generate new code' : 'Generate pairing code')}
              <Link />
            </Button>
          )}
          {(farm.owns || !!farm.chorusTargets.length || farm.stoppingChorus) && (
            <small>{tr('Release control and end the chorus before sharing.')}</small>
          )}
          {ticket && !data?.pending && (
            <div className="invitation-code">
              <div>
                <output aria-label={tr('Pairing code')}>{ticket.code}</output>
                <Countdown expires={ticket.expires} />
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link)
                    copied(true)
                  } catch {
                    fail('Clipboard blocked. Use the short code instead.')
                  }
                }}
              >
                <ClipboardCopy />
                {tr(copy ? 'Copied' : 'Copy link')}
              </Button>
            </div>
          )}
          {data?.pending ? (
            <div className="request stack" role="status">
              <strong>
                <UserRoundCheck /> {data.pending.label} {tr('wants access')}
              </strong>
              <span>
                {tr('Check terminal #')}
                {data.pending.claim.slice(-4)} · <Countdown expires={data.pending.expires} />
              </span>
              <div className="row">
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => void perform('confirm', data.pending?.claim)}
                >
                  <Check />
                  {tr('Approve')}
                </Button>
                <Button disabled={busy} onClick={() => void perform('deny', data.pending?.claim)}>
                  {tr('Decline')}
                </Button>
              </div>
            </div>
          ) : (
            pending && !ticket && <p role="status">{tr(pending)}</p>
          )}
        </>
      )}
      {(farm.demo ? data || (desktop && p.link === 'local') : !!data?.terminals.length) && (
        <div className="device-terminals">
          <h4>
            {desktop && <ShieldCheck />}
            {tr('Authorized terminals')}
          </h4>
          {desktop && p.link === 'local' && (
            <div className="terminal">
              <b>{tr('This terminal')}</b>
              <Badge>{tr('Manager')}</Badge>
            </div>
          )}
          {desktop && data && !data.terminals.length && <small>{tr('No authorized terminals.')}</small>}
          {data?.terminals.map((t) => (
            <div className="terminal" key={t.id}>
              <div>
                <b>{t.label}</b>
                <small>
                  #{t.id.slice(-4)} · {tr(t.online ? 'Online' : 'Offline')}
                </small>
              </div>
              {t.manager ? (
                <Badge>{tr('Manager')}</Badge>
              ) : (
                <Button variant="link" className="danger" onClick={() => ask(t.id)}>
                  <Trash2 />
                  {tr('Revoke')}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {revoked && <p role="status">{tr(revoked)}</p>}
      {farm.demo && syncError && !error && (
        <p className="error" role="alert">
          {tr(syncError)}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {tr(error)}
        </p>
      )}
      {confirm && (
        <Dialog title={tr('Revoke access?')} close={() => ask(undefined)}>
          <p>
            {tr('Disconnect terminal #{id} from {name}. Other pairings will stay active.', {
              id: confirm.slice(-4),
              name: p.name,
            })}
          </p>
          <Button variant="destructive" disabled={busy} onClick={() => void perform('revoke', confirm)}>
            {tr('Revoke access')}
          </Button>
        </Dialog>
      )}
    </section>
  )
}
