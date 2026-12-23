import { useTranslation } from '../i18n'
import { useCallback, useEffect, useEffectEvent, useState } from 'react'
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
import { shortId } from '../../core/protocol'
import { type Access, api, incoming, type Invitation, isNative, type Ticket, unit } from '../api'
import { Dialog, Portrait } from '../ui'
import type { Farm } from '../farm'
type Close = () => void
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
export function PairIn({ farm, back, done }: { farm: Farm; back: Close; done: Close }) {
  const tr = useTranslation()
  const [value, change] = useState(incoming?.value || '')
  const [preview, set] = useState<Invitation>()
  const [waiting, wait] = useState(false)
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
      set(await api<Invitation>(demo, 'peek', { value }))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  async function complete(info: Invitation) {
    await farm.addGrant(info)
    wait(false)
    done()
  }
  const finishWaiting = useEffectEvent(complete)
  async function request() {
    if (!preview) return
    if (farm.profiles.some((p) => p.id === preview.id)) {
      await farm.select(preview.id)
      done()
      return
    }
    lock(true)
    fail('')
    try {
      const r = await api<Invitation>(demo, 'claim', { value, label: name, attempt })
      if (r.approved) await complete(r)
      else {
        set(r)
        wait(true)
      }
      change('')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  useEffect(() => {
    if (!waiting || !preview) return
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
  }, [waiting, preview, demo])
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (!waiting) void (preview ? request() : lookup())
      }}
    >
      <div className="eyebrow">
        <Link size={16} />
        {tr(demo ? 'Simulated invitation' : 'Single-duck invitation')}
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
            <label className="field">
              {tr('Pairing code')}
              <input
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
            </label>
          )}
          <button className="button primary" disabled={busy || ![8, 64].includes(value.length)}>
            {tr('Check invitation')} <ArrowRight />
          </button>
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
          {waiting ? (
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
              <label className="field">
                {tr('Name this terminal')}
                <input value={name} onChange={(e) => label(e.target.value)} maxLength={28} required />
              </label>
              <button className="button primary" disabled={busy || !name.trim()}>
                {tr(
                  farm.profiles.some((p) => p.id === preview.id)
                    ? 'Open existing duck'
                    : 'Request access',
                )}{' '}
                <ArrowRight />
              </button>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {tr(error)}
        </p>
      )}
      <button className="text-button" type="button" onClick={back}>
        {tr('Cancel')}
      </button>
    </form>
  )
}
export function Devices({ farm }: { farm: Farm }) {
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
  const ready = p.link !== 'local' && p.level !== 'guest'
  const pairingRevision = farm.pairingRevision
  const load = useCallback(async () => {
    if (!ready) return
    try {
      update(await unit(farm.demo, p.id, 'terminals'))
      syncFail('')
    } catch (e) {
      syncFail((e as Error).message)
    }
  }, [ready, farm.demo, p.id])
  useEffect(() => {
    if (!ready || pairingRevision !== farm.pairingRevision) return
    void load()
    const timer = setInterval(load, 7000)
    return () => clearInterval(timer)
  }, [ready, farm, pairingRevision, load])
  const perform = async (op: 'issue' | 'confirm' | 'deny' | 'revoke', id?: string) => {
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
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  const link = ticket
    ? (isNative() ? 'https://microduckfarm.dev' : location.origin) +
      '/app/add#' +
      (farm.demo ? 'sandbox' : 'ticket') +
      '=' +
      ticket.ticket
    : ''
  if (p.level === 'guest')
    return (
      <div className="callout">
        <ShieldCheck />
        {tr(
          'This terminal can view this duck and request control. Only its manager can invite another terminal.',
        )}
      </div>
    )
  return (
    <section className="block stack">
      <h3>
        <Users />
        {tr('Connect another device')}
      </h3>
      <p>
        {tr('One invitation for')} {p.name} <code>#{shortId(p.id)}</code>
        {tr('. Review the new terminal before approval.')}
      </p>
      <p>
        {tr(
          'The link and code share one use and expire in five minutes. An approved device keeps access until you revoke it here, even if you take back the controls.',
        )}
      </p>
      {farm.demo && (
        <p className="sandbox-note">{tr('Simulated native manager · sandbox access only')}</p>
      )}
      {!data?.pending && (
        <button
          className="button primary"
          disabled={busy || !!farm.chorusTargets.length || farm.stoppingChorus || farm.owns}
          onClick={() => void perform('issue')}
        >
          {tr(ticket ? 'Generate new code' : 'Generate pairing code')}
          <Link />
        </button>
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
          <button
            className="button small"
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
          </button>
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
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void perform('confirm', data.pending?.claim)}
            >
              <Check />
              {tr('Approve')}
            </button>
            <button
              className="button"
              disabled={busy}
              onClick={() => void perform('deny', data.pending?.claim)}
            >
              {tr('Decline')}
            </button>
          </div>
        </div>
      ) : (
        pending && !ticket && <p role="status">{tr(pending)}</p>
      )}
      {data && (
        <div>
          <h4>{tr('Authorized terminals')}</h4>
          {data.terminals.map((t) => (
            <div className="terminal" key={t.id}>
              <div>
                <b>{t.label}</b>
                <small>
                  #{t.id.slice(-4)} · {tr(t.online ? 'Online' : 'Offline')}
                </small>
              </div>
              {t.manager ? (
                <span className="tag">{tr('Manager')}</span>
              ) : (
                <button className="text-button danger" onClick={() => ask(t.id)}>
                  <Trash2 />
                  {tr('Revoke')}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {revoked && <p role="status">{tr(revoked)}</p>}
      {syncError && !error && (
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
          <button
            className="button danger-button"
            disabled={busy}
            onClick={() => void perform('revoke', confirm)}
          >
            {tr('Revoke access')}
          </button>
        </Dialog>
      )}
    </section>
  )
}
