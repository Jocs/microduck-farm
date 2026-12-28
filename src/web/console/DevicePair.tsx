import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import { shortId } from '../../core/protocol'
import { native } from '../api'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'

type Nearby = { id: string; fingerprint: string; ip: string }
type Code = { code: string; fingerprint: string; expires: number }

export function DevicePair({ farm, done, back }: { farm: Farm; done: () => void; back: () => void }) {
  const tr = useTranslation()
  const [rows, set] = useState<Nearby[]>()
  const [selected, select] = useState<Nearby>()
  const [code, change] = useState('')
  const [busy, lock] = useState(false)
  const [error, fail] = useState('')
  const [scan, refresh] = useState(true)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!scan) return
    let active = true
    set(undefined)
    void native<Nearby[]>('find_devices')
      .then((v) => {
        if (active) {
          set(v)
          if (v.length === 1) select(v[0])
        }
      })
      .catch(() => {
        if (active) set([])
      })
      .finally(() => {
        if (active) refresh(false)
      })
    return () => {
      active = false
    }
  }, [scan])
  const pair = async () => {
    if (!selected || busy || code.length !== 8 || farm.owns || farm.blocked.size) return
    lock(true)
    fail('')
    try {
      await native('pair_device', { ...selected, code })
      if (!form.current) return
      const current = farm.profiles.find((p) => p.id === selected.id)
      await farm.add({
        id: selected.id,
        skin: 'pip',
        name: current?.name ?? 'Microduck',
        lastSeen: 0,
        level: 'operator',
        link: 'bridge',
      })
      if (form.current) done()
    } catch {
      fail('Pairing failed. Check the code, network and Bridge version.')
    } finally {
      change('')
      lock(false)
    }
  }
  return (
    <form
      ref={form}
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        void pair()
      }}
    >
      <strong>{tr('Pair with a code')}</strong>
      {!selected ? (
        <>
          <p>{tr('Connect to the same Wi-Fi and select your duck.')}</p>
          {!rows ? (
            <p role="status">{tr('Searching…')}</p>
          ) : (
            <>
              {!rows.length && (
                <p role="status">{tr('No nearby ducks. Allow Local Network access and try again.')}</p>
              )}
              {rows.map((row) => (
                <Button key={row.id + row.ip} type="button" onClick={() => select(row)}>
                  Microduck #{shortId(row.id)} · {row.ip}
                </Button>
              ))}
              <Button type="button" onClick={() => refresh(true)}>
                {tr('Retry')}
              </Button>
            </>
          )}
          <Button type="button" variant="link" onClick={back}>
            {tr('Cancel')}
          </Button>
        </>
      ) : (
        <>
          <p>
            {tr('Match the duck ID and certificate fingerprint with the code issuer before continuing.')}
          </p>
          <strong>
            #{shortId(selected.id)} · <code>{selected.fingerprint}</code>
          </strong>
          <Label>
            {tr('Pairing code')}
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              required
              pattern="[0-9]{8}"
              value={code}
              disabled={busy}
              onChange={(e) => change(e.target.value.replace(/\D/g, '').slice(0, 8))}
            />
          </Label>
          <Button
            variant="primary"
            disabled={code.length !== 8 || busy || farm.owns || !!farm.blocked.size}
          >
            {tr('Fingerprint matches · pair')}
          </Button>
          {error && (
            <p role="alert" className="error">
              {tr(error)}
            </p>
          )}
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              select(undefined)
              change('')
              fail('')
            }}
          >
            {tr('Back')}
          </Button>
        </>
      )}
    </form>
  )
}

export function PairingCode({ farm }: { farm: Farm }) {
  const tr = useTranslation()
  const [ticket, show] = useState<Code>()
  const [busy, lock] = useState(false)
  const [target, ask] = useState('')
  const [error, fail] = useState(false)
  const d = farm.duck
  const session = farm.sid
  const id = farm.current
  const legacy = !d?.pairedDevices && typeof d?.phonePaired === 'boolean'
  const devices =
    d?.pairedDevices ?? (d?.phonePaired ? [{ id: 'ios', platform: 'iOS', self: false }] : [])
  useEffect(() => {
    if (!ticket) return
    const timer = setTimeout(() => show(undefined), Math.max(0, ticket.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [ticket])
  if (farm.demo || !['native', 'operator'].includes(farm.activeProfile.level)) return null
  if (!d?.online || farm.info().route !== 'Authenticated LAN')
    return (
      <div className="stack">
        <p>{tr('Connect to the duck on the same Wi-Fi to generate a pairing code.')}</p>
        <Button disabled={busy || !!d?.owner || !!farm.blocked.size} onClick={() => farm.retryLocal()}>
          {tr('Retry LAN connection')}
        </Button>
      </div>
    )
  if (!legacy && !d.pairedDevices) return <p>{tr('Upgrade to Bridge 0.4.6 to pair a Mac or iPhone.')}</p>
  const act = async (revoke?: string) => {
    if (busy) return
    lock(true)
    fail(false)
    try {
      const result = await native<Code>('pairing_code', { id, session, legacy, revoke })
      if (farm.current === id && farm.sid === session) show(revoke ? undefined : result)
    } catch {
      fail(true)
    } finally {
      lock(false)
      ask('')
    }
  }
  return (
    <div className="stack device-pairing">
      <h3>{tr('Pair a device')}</h3>
      {legacy && <p>{tr('This Bridge can pair an iPhone. Upgrade to 0.4.6 to pair either device.')}</p>}
      {(!legacy || !d.phonePaired) && (
        <>
          <p>
            {tr(
              'Pair on the same Wi-Fi. A paired device can control this duck and pair other devices. Each code works once for five minutes.',
            )}
          </p>
          {ticket && (
            <div className="invitation-code">
              <output aria-label={tr('Pairing code')}>{ticket.code}</output>
              <code>
                #{shortId(id)} · {ticket.fingerprint}
              </code>
            </div>
          )}
          <Button variant="primary" disabled={busy || !!d.owner} onClick={() => void act()}>
            {tr(ticket ? 'Generate new code' : 'Generate pairing code')}
          </Button>
        </>
      )}
      {devices.map((device) => (
        <div key={device.id} className="terminal">
          <b>
            {device.platform} {legacy ? '' : '#' + device.id.slice(-6).toUpperCase()}
          </b>
          {device.self ? (
            <small>{tr('This terminal')}</small>
          ) : target === device.id ? (
            <>
              <Button disabled={busy} variant="destructive" onClick={() => void act(device.id)}>
                {tr('Confirm revocation')}
              </Button>
              <Button disabled={busy} onClick={() => ask('')}>
                {tr('Cancel')}
              </Button>
            </>
          ) : (
            <Button variant="link" disabled={busy} onClick={() => ask(device.id)}>
              {tr('Revoke')}
            </Button>
          )}
        </div>
      ))}
      {error && (
        <p className="error" role="alert">
          {tr('Check the connection and try again.')}
        </p>
      )}
    </div>
  )
}
