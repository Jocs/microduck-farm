import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import { Channel } from '@tauri-apps/api/core'
import {
  ArrowRight,
  Check,
  Cpu,
  Fingerprint,
  LoaderCircle,
  Radio,
  RefreshCw,
  Router,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { shortId } from '../../core/protocol'
import { native } from '../api'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import { Dialog } from '../ui'

type Close = () => void
type Stage = 'nearby' | 'trust' | 'inspect' | 'confirm' | 'name' | 'complete' | 'updated'
type Host = { ip: string; user: string; fingerprint: string; trusted: boolean; changed: boolean }
type Found = { name: string; ip: string; id: string; authenticated: boolean }
type Probe = {
  macClient?: boolean
  macPilotAvailable?: boolean
  os: string
  arch: string
  firmware: string
  app: string
  bridge: string
  active: boolean
  previous: boolean
  freeMB: number
  systemd: number
  motion: boolean
  phase: string
  owner: string
  diagnostic: string
  privileged: boolean
  sudoAvailable: boolean
  target: string
  supported: boolean
}
const actions = {
  install: [
    'Install Bridge',
    'Install Bridge and its independent monitor. Control is off by default. Remote access is read only.',
  ],
  upgrade: ['Upgrade Bridge', 'Activate the bundled package. Keep the current version for rollback.'],
  repair: [
    'Repair Bridge',
    'Verify the bundled package and restart both services. A failed health check triggers a rollback.',
  ],
  rollback: ['Roll back', 'Restore the previously verified service and check its local connection.'],
  recover: [
    'Replace manager',
    'Rotate management access for this duck. The old manager will lose access after reconnecting. Guest approvals stay in place.',
  ],
  uninstall: [
    'Uninstall Bridge',
    'Disconnect every Farm terminal and remove Bridge services and credentials from this duck.',
  ],
  bind: [
    'Pair this terminal',
    'Store the duck identity and manager credential on this device. Only add a duck you manage.',
  ],
} as const
type Op = keyof typeof actions
const enrollmentTarget = '0.4.6'
const upgradeVersions = [
  '0.2.0',
  '0.2.1',
  '0.3.0',
  '0.3.1',
  '0.3.2',
  '0.4.0',
  '0.4.1',
  '0.4.2',
  '0.4.3',
  '0.4.4',
  '0.4.5',
]
const stages: Record<string, string> = {
  upload: 'Transferring the package',
  checking: 'Checking the archive and executable',
  verified: 'Checksums verified',
  authorizing: 'Authorizing this operation on the duck',
  applying: 'Applying on the duck',
  health: 'Reading service health',
  discovery: 'Listening for nearby ducks',
  identity: 'Reading the SSH fingerprint',
  connect: 'Connecting to SSH',
}
export default function Install({
  farm,
  close,
  done,
  enrollment = false,
}: {
  farm: Farm
  close: Close
  done: Close
  enrollment?: boolean
}) {
  const tr = useTranslation()
  const [stage, step] = useState<Stage>('nearby')
  const [target] = useState(() => ({ id: farm.current, name: farm.selected?.name }))
  const [upgradeDrive] = useState(
    () => enrollment && upgradeVersions.includes(farm.duck?.bridge ?? '') && farm.localPilot(),
  )
  const [address, edit] = useState(enrollment ? 'radxa' : '')
  const [host, setHost] = useState<Host>()
  const [nearby, found] = useState<Found[]>()
  const [probe, inspect] = useState<Probe>()
  const [op, choose] = useState<Op>('install')
  const [name, label] = useState('')
  const [confirmed, confirm] = useState(false)
  const [macPilot, enroll] = useState(false)
  const [error, fail] = useState('')
  const [changed, replace] = useState(false)
  const [progress, status] = useState('')
  const [note, show] = useState('')
  const [id, bind] = useState('')
  const [guide, ready] = useState(false)
  const [busy, lock] = useState(false)
  const password = useRef<HTMLInputElement>(null)
  const sudoPassword = useRef<HTMLInputElement>(null)
  const deferred = useRef(false)
  const active = useRef(true)
  const wasHidden = useRef(false)
  const running = useRef(false)
  const title = {
    nearby: upgradeDrive ? 'Upgrade Bridge' : enrollment ? 'Enroll this Mac' : 'Connect nearby',
    trust: 'Confirm this duck',
    inspect: 'Installation check',
    confirm: enrollment && op !== 'upgrade' ? 'Confirm Mac enrollment' : actions[op][0],
    name: 'Name this duck',
    updated: enrollment && op !== 'upgrade' ? 'Check Mac enrollment' : 'Bridge updated',
    complete: 'Bridge removed',
  }[stage]
  const progressChannel = () => {
    const ch = new Channel<string>()
    ch.onmessage = (v) => {
      if (active.current) status(v)
    }
    return ch
  }
  async function run(action: string, task: () => Promise<void>) {
    if (running.current) return
    running.current = true
    lock(true)
    status(action)
    fail('')
    show('')
    try {
      await task()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      running.current = false
      lock(false)
      status('')
      if (deferred.current && !document.hidden) {
        deferred.current = false
        void refresh()
      }
    }
  }
  function advance(next: Stage) {
    confirm(false)
    if (!enrollment || next === 'nearby' || next === 'updated') enroll(false)
    replace(false)
    step(next)
  }
  async function refresh() {
    await run('health', async () => {
      const current = await native<Probe>('maintain', {
        op: 'probe',
        confirmed: false,
        progress: progressChannel(),
      })
      inspect(current)
      advance('inspect')
      show('Read the current installation state from the duck.')
    })
  }
  const refreshVisible = useEffectEvent(refresh)
  useEffect(() => {
    active.current = true
    function visible(event: Event) {
      if (event.type === 'farm-suspend' || document.hidden) {
        wasHidden.current = true
        if (password.current) password.current.value = ''
        if (sudoPassword.current) sudoPassword.current.value = ''
        return
      }
      if (wasHidden.current && ['inspect', 'confirm'].includes(stage)) {
        if (running.current) deferred.current = true
        else void refreshVisible()
      }
      wasHidden.current = false
    }
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('farm-suspend', visible)
    window.addEventListener('farm-resume', visible)
    return () => {
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('farm-suspend', visible)
      window.removeEventListener('farm-resume', visible)
    }
  }, [stage])
  useEffect(
    () => () => {
      active.current = false
      void native('end_maintenance').catch(() => {
        /* The OS also closes SSH on process exit. */
      })
    },
    [],
  )
  function check() {
    return run('identity', async () => {
      if (enrollment && (!guide || !macPilot || target.id !== farm.current)) return
      const h = await native<Host>('check_host', {
        address,
        ...(enrollment ? { enrollFor: target.id } : {}),
      })
      setHost(h)
      advance('trust')
    })
  }
  function login() {
    return run('connect', async () => {
      if (!host || !password.current) return
      const pending = native<Probe>('sign_in', {
        login: {
          address: enrollment ? host.user + '@' + host.ip : address,
          fingerprint: host.fingerprint,
          confirmed,
          replace: changed,
          password: password.current.value,
        },
        progress: progressChannel(),
      })
      password.current.value = ''
      inspect(await pending)
      advance('inspect')
    })
  }
  function execute() {
    return run('connect', async () => {
      const input = sudoPassword.current
      if (!confirmed || block || (needsSudo && !input?.value)) return
      if (
        enrollment &&
        (op !== enrollOp || !macPilot || !probe?.macPilotAvailable || target.id !== farm.current)
      )
        return
      const pending = native<{ id: string; status: Probe; message: string }>('maintain', {
        op,
        confirmed,
        ...(macPilot && probe?.macPilotAvailable ? { macPilot: true } : {}),
        ...(needsSudo ? { sudoPassword: input?.value } : {}),
        progress: progressChannel(),
      })
      if (input) input.value = ''
      const result = await pending.catch((e: Error) => {
        if (e.message === 'This operation requires a sudo password.' && probe?.sudoAvailable) {
          inspect({ ...probe, privileged: false })
        }
        throw e
      })
      if (op === 'bind') {
        bind(result.id)
        label(farm.profiles.find((p) => p.id === result.id)?.name || '')
        advance('name')
      } else if (op === 'uninstall') {
        advance('complete')
        show(result.message)
      } else if (op === 'upgrade' || enrollment) {
        inspect(result.status)
        if (!result.status.active || result.status.bridge !== probe?.target) {
          advance('inspect')
          fail('Bridge version unconfirmed. Check again before retrying.')
          return
        }
        advance('updated')
        await native('end_maintenance')
        farm.retryLocal()
      } else {
        inspect(result.status)
        show(result.message)
        advance('inspect')
        if (op === 'repair' || op === 'rollback') farm.retryLocal()
      }
    })
  }
  const chooseOp = (action: Op) => {
    choose(action)
    advance('confirm')
    fail('')
    show('')
  }
  const progressText = progress.startsWith('upload-')
    ? tr('Transferring ·') + ' ' + progress.slice(7) + '%'
    : tr(stages[progress] || '')
  const needsSudo = probe && !probe.privileged && probe.sudoAvailable
  const updateAvailable = probe?.active && probe.target && probe.target !== probe.bridge
  const enrollOp = probe && upgradeVersions.includes(probe.bridge) ? 'upgrade' : 'repair'
  const enrollmentBlocked =
    enrollment &&
    (!probe?.macPilotAvailable ||
      !probe.active ||
      probe.target !== enrollmentTarget ||
      (enrollOp === 'repair' && probe.bridge !== probe.target) ||
      (upgradeDrive && enrollOp !== 'upgrade') ||
      target.id !== farm.current)
  const block =
    enrollmentBlocked ||
    (probe &&
      (!probe.supported ||
        (!probe.privileged && !probe.sudoAvailable) ||
        (!!probe.owner && probe.owner !== 'Unknown owner' && probe.owner !== 'Maintenance')))
  return (
    <Dialog
      title={tr(title)}
      close={() => {
        if (!busy) close()
      }}
    >
      {enrollment && (
        <div className="eyebrow">
          <ShieldCheck /> {target.name} · #{shortId(target.id)}
        </div>
      )}
      {stage === 'nearby' && enrollment && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void check()
          }}
        >
          <div className="callout pilot-enrollment">
            <Label checkbox>
              <Input
                type="checkbox"
                checked={macPilot}
                disabled={busy}
                onChange={(e) => {
                  enroll(e.target.checked)
                  ready(false)
                }}
              />
              {tr('Enable on-site controls from this Mac')}
            </Label>
            <small>
              {tr(
                upgradeDrive
                  ? 'Keep this pairing and restart Bridge for live joint feedback, camera preview and V377 controls. Walking and turning use the full range. Take control separately.'
                  : 'Keep the existing pairing. Registration restarts Bridge. Each control session needs separate Mac approval.',
              )}
            </small>
          </div>
          <p>
            {tr(
              'Support the duck, turn off walking and disconnect the physical gamepad. Leave the original controls idle and check the duck ID above.',
            )}
          </p>
          <Label checkbox>
            <Input
              type="checkbox"
              checked={guide}
              disabled={!macPilot || busy}
              onChange={(e) => ready(e.target.checked)}
            />
            {tr('I am next to the duck and have finished these checks.')}
          </Label>
          <Label>
            {tr('SSH username')}
            <Input
              required
              maxLength={32}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              value={address}
              disabled={busy}
              onChange={(e) => edit(e.target.value)}
            />
            <small>{tr('Farm uses the paired duck’s authenticated LAN address.')}</small>
          </Label>
          <Button
            variant="primary"
            disabled={!macPilot || !guide || busy || !address.trim() || target.id !== farm.current}
          >
            {tr('Check identity')} <ArrowRight />
          </Button>
        </form>
      )}
      {stage === 'nearby' && !enrollment && (
        <div className="stack">
          <div className="eyebrow">
            <Router />
            {tr('Local network · setup')}
          </div>
          {farm.selected?.level === 'native' && (
            <p>{tr('Sign in over SSH and run preflight to see available upgrades and repairs.')}</p>
          )}
          <p>
            {tr(
              'Finish flashing, join Wi-Fi and verify servo calibration and IMU readings in the original console. Keep the duck supported and still.',
            )}
          </p>
          <Label checkbox>
            <Input type="checkbox" checked={guide} onChange={(e) => ready(e.target.checked)} />
            {tr('I am next to the duck and have finished these checks.')}
          </Label>
          <Button
            disabled={busy || !guide}
            onClick={() =>
              void run('discovery', async () => {
                const preferred = farm.selected?.level === 'native' ? farm.selected.id : null
                found(await native<Found[]>('discover', { preferred }))
              })
            }
          >
            <Radio />
            {tr(nearby ? 'Search again' : 'Find nearby ducks')}
          </Button>
          {nearby?.map((d) => (
            <button disabled={busy} className="option" key={d.ip} onClick={() => edit(d.ip)}>
              <Cpu />
              <span>
                <b>{d.authenticated && d.id === farm.selected?.id ? farm.selected.name : d.name}</b>
                <small>
                  {d.authenticated && tr('Authenticated LAN') + ' · '}
                  {d.ip} · {tr(d.id ? '#' + shortId(d.id) : 'Verify SSH identity')}
                </small>
              </span>
            </button>
          ))}
          {nearby?.length === 0 && (
            <p className="callout">
              {tr(
                'Nothing discovered. Try the address below. Guest Wi-Fi can isolate devices on the same network.',
              )}
            </p>
          )}
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void check()
            }}
          >
            <Label>
              {tr('SSH user and local IP')}
              <Input
                value={address}
                required
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => edit(e.target.value)}
                placeholder="radxa@192.168.1.42"
              />
            </Label>
            <details>
              <summary>{tr('How do I find the IP?')}</summary>
              <div className="callout">
                <Router />
                {tr('Router → Connected devices → ZERO 3W → IPv4')}
              </div>
              <div className="callout">
                <Radio />
                {tr('Bluetooth settings → kissqy 192.168.1.42')}
              </div>
              <small>
                {tr(
                  'Use your duck’s address. Reading the Bluetooth name does not require pairing. The default SSH user in this form is radxa. Change it to match your system.',
                )}
              </small>
            </details>
            <Button variant="primary" disabled={!guide || busy || !address.trim()}>
              {tr('Check identity')} <ArrowRight />
            </Button>
          </form>
          <Button
            variant="link"
            disabled={busy}
            onClick={() => void native('system_settings').catch((e) => fail(e.message))}
          >
            {tr('Open network permission settings')}
          </Button>
        </div>
      )}
      {stage === 'trust' && host && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void login()
          }}
        >
          <div className="eyebrow">
            <Fingerprint />
            {host.user}@{host.ip}
          </div>
          <p>{tr('Compare this fingerprint with the SSH host key on the duck.')}</p>
          <code className="fingerprint">{host.fingerprint}</code>
          {host.changed && (
            <>
              <p className="banner error">
                <TriangleAlert />
                {tr(
                  'Host changed. This address may have been reused or the duck reflashed. Stop and verify it on site.',
                )}
              </p>
              <Label checkbox>
                <Input
                  type="checkbox"
                  checked={changed}
                  disabled={busy}
                  onChange={(e) => {
                    replace(e.target.checked)
                    confirm(false)
                  }}
                />
                {tr('I checked the new host key independently. Replace the saved key.')}
              </Label>
            </>
          )}
          {(!host.changed || changed) && (
            <>
              <Label checkbox>
                <Input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(e) => {
                    confirm(e.target.checked)
                    if (password.current) password.current.value = ''
                  }}
                />
                {tr(
                  host.trusted
                    ? 'Recognized host. Continue with this duck.'
                    : 'Trust this verified host on this device.',
                )}
              </Label>
              <Label>
                {tr('SSH password')}
                <Input
                  ref={password}
                  required
                  disabled={!confirmed || busy}
                  type="password"
                  placeholder={tr(
                    confirmed ? 'Enter the duck’s SSH password' : 'Verify the host above first',
                  )}
                  autoComplete="off"
                  maxLength={512}
                />
              </Label>
              <small>
                {tr(
                  'Used for this local SSH session only. A temporary read-only probe is transferred, verified and removed. No service is installed yet.',
                )}
              </small>
              <Button variant="primary" disabled={!confirmed || busy}>
                <ShieldCheck />
                {tr('Run preflight')}
              </Button>
            </>
          )}
        </form>
      )}
      {stage === 'inspect' && probe && (
        <div className="stack">
          <div className="eyebrow">
            <Cpu />
            {tr(
              enrollment && enrollOp !== 'upgrade'
                ? 'Enroll this Mac'
                : updateAvailable
                  ? 'Bridge update available'
                  : probe.active
                    ? 'Bridge installed · ready to pair'
                    : probe.bridge
                      ? 'Repair needed'
                      : probe.supported
                        ? 'Ready to install'
                        : 'Check system requirements',
            )}
          </div>
          <dl className="readings">
            {Object.entries({
              System: probe.os + ' · ' + probe.arch,
              'Free space': probe.freeMB + ' MB',
              'Service manager': 'systemd ' + probe.systemd,
              Firmware: probe.firmware,
              'Device app': probe.app,
              Bridge: updateAvailable
                ? probe.bridge + ' → ' + probe.target
                : probe.bridge || 'Not installed',
              'Motion service': probe.motion ? 'Online' : 'Offline',
              Phase: probe.phase || 'Unknown',
              Input: probe.owner || 'Idle',
              'Install permission': probe.privileged
                ? 'Available'
                : needsSudo
                  ? 'Verify with sudo'
                  : 'Denied',
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{tr(k)}</dt>
                <dd>{tr(v)}</dd>
              </div>
            ))}
          </dl>
          <p className="callout">
            <ShieldCheck />
            {tr(
              enrollment && enrollOp === 'repair' && !enrollmentBlocked && !block
                ? 'Preflight passed. This Mac is not enrolled yet. Continue and confirm to save the enrollment.'
                : probe.macPilotAvailable
                  ? 'Local control is optional. No firmware update or changes to calibration, models or the original console.'
                  : 'Version unverified. Read-only access only. No firmware update or changes to calibration, models or the original console.',
            )}
          </p>
          {probe.diagnostic && (
            <p className="error">
              {tr(probe.diagnostic)} {tr('· Check the original console.')}
            </p>
          )}
          {(enrollmentBlocked || (probe.macClient && !probe.macPilotAvailable)) && (
            <p role="alert" className="error">
              {tr(
                !probe.macPilotAvailable
                  ? 'Mac enrollment unavailable. Check the app and firmware readings, then run preflight again.'
                  : 'Check the paired duck on authenticated LAN before enrollment.',
              )}
            </p>
          )}
          {block && !enrollmentBlocked && (
            <p className="error">
              {tr(
                !probe.supported
                  ? 'Requires Linux ARM64, systemd 247+ and 65 MB free.'
                  : !probe.privileged && !probe.sudoAvailable
                    ? 'sudo is unavailable. Ask the duck administrator for installation access.'
                    : 'Release the active input before maintenance.',
              )}
            </p>
          )}
          <div className="row">
            {(enrollment
              ? [enrollOp]
              : probe.active
                ? [
                    ...(updateAvailable ? ['upgrade'] : []),
                    'bind',
                    'repair',
                    ...(probe.previous ? ['rollback'] : []),
                    'recover',
                    'uninstall',
                  ]
                : probe.bridge
                  ? ['repair', ...(probe.previous ? ['rollback'] : []), 'uninstall']
                  : ['install']
            ).map((v, i) => (
              <Button
                variant={i === 0 ? 'primary' : v === 'uninstall' ? 'destructive' : 'default'}
                key={v}
                disabled={!!block || busy}
                onClick={() => chooseOp(v as Op)}
              >
                {tr(
                  enrollment && enrollOp !== 'upgrade'
                    ? 'Continue to enrollment confirmation'
                    : actions[v as Op][0],
                )}
              </Button>
            ))}
          </div>
          <Button variant="link" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw />
            {tr('Check again')}
          </Button>
        </div>
      )}
      {stage === 'confirm' && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void execute()
          }}
        >
          {op === 'upgrade' && probe && (
            <b>
              Bridge {probe.bridge} → {probe.target}
            </b>
          )}
          <p>{tr(actions[op][1])}</p>
          <p>
            {tr('Keep this app open. The original console, calibration and model files stay in place.')}
          </p>
          {enrollment && (
            <div className="callout">
              <Check /> {tr('Enable on-site controls from this Mac')}
            </div>
          )}
          {!enrollment &&
            (probe?.macClient || probe?.macPilotAvailable) &&
            ['install', 'upgrade', 'repair'].includes(op) && (
              <div className="callout pilot-enrollment">
                <Label checkbox>
                  <Input
                    type="checkbox"
                    checked={macPilot}
                    disabled={busy || !probe.macPilotAvailable}
                    onChange={(e) => {
                      enroll(e.target.checked)
                      confirm(false)
                      if (sudoPassword.current) sudoPassword.current.value = ''
                    }}
                  />
                  {tr('Enable on-site controls from this Mac')}
                </Label>
                <small>
                  {tr(
                    op === 'upgrade'
                      ? 'Upgrading keeps the existing Mac enrollment. Check to register this Mac instead. Each session needs your approval.'
                      : probe.macPilotAvailable
                        ? 'Registers this Mac for the new Bridge. Each session needs your approval. Leave unchecked to install a read-only version.'
                        : 'Mac enrollment unavailable. Check the app and firmware readings, then run preflight again.',
                  )}
                </small>
              </div>
            )}
          {probe?.owner === 'Unknown owner' && (
            <p className="callout">
              <TriangleAlert />
              {tr(
                'Input source unknown. Check that the original console, gamepad and AI are idle before continuing.',
              )}
            </p>
          )}
          <Label checkbox>
            <Input
              type="checkbox"
              disabled={busy}
              checked={confirmed}
              onChange={(e) => {
                confirm(e.target.checked)
                if (sudoPassword.current) sudoPassword.current.value = ''
              }}
            />
            {tr('I am on site, the duck is supported and I authorize this operation.')}
          </Label>
          {needsSudo && (
            <>
              <Label>
                {tr('sudo password on the duck')}
                <Input
                  ref={sudoPassword}
                  type="password"
                  placeholder={tr(
                    confirmed
                      ? 'Enter the SSH account’s sudo password'
                      : 'Confirm the operation above first',
                  )}
                  required
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={512}
                  disabled={!confirmed || busy}
                />
              </Label>
              <small>
                {tr(
                  'Use the sudo password for your SSH account. It is sent over SSH for this operation only and is not saved.',
                )}
              </small>
            </>
          )}
          <Button
            type="submit"
            disabled={!confirmed || busy || !!block}
            variant={op === 'uninstall' ? 'destructive' : 'primary'}
          >
            {tr(enrollment && op !== 'upgrade' ? 'Confirm Mac enrollment' : actions[op][0])}
          </Button>
          <Button
            type="button"
            variant="link"
            disabled={busy}
            onClick={() => {
              if (sudoPassword.current) sudoPassword.current.value = ''
              void refresh()
            }}
          >
            {tr('Return to preflight')}
          </Button>
        </form>
      )}
      {stage === 'name' && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void run('health', async () => {
              await farm.add({
                id,
                level: 'native',
                link: 'bridge',
                name: name.trim(),
                skin: 'pip',
                lastSeen: 0,
              })
              done()
            })
          }}
        >
          <div className="callout">
            <Check />
            {tr('Verified duck #')}
            {shortId(id)} {tr('· manager credential stored securely.')}
          </div>
          <Label>
            {tr('Name on this device')}
            <Input
              value={name}
              required
              maxLength={28}
              placeholder={tr('e.g. Pip')}
              onChange={(e) => label(e.target.value)}
            />
          </Label>
          <Button variant="primary" disabled={!name.trim() || busy}>
            {tr('Open read-only health')}
          </Button>
        </form>
      )}
      {stage === 'updated' && probe && (
        <div className="stack">
          <div className="callout" role="status">
            <Check /> Bridge {probe.bridge} · {tr('Online')}
          </div>
          <p>
            {tr(
              enrollment
                ? farm.current === target.id &&
                  farm.duck?.online &&
                  farm.duck?.bridge === probe.bridge &&
                  farm.localPilot()
                  ? 'Enrollment confirmed by Bridge. Control still needs your approval.'
                  : 'Waiting for confirmation from the paired duck. Return to Control to check the connection.'
                : probe?.macPilotAvailable
                  ? 'Existing pairings are preserved. Return to Control to check availability.'
                  : 'Existing pairings are preserved. Return to the duck and check the read-only status.',
            )}
          </p>
          <Button variant="primary" disabled={busy} onClick={close}>
            {tr(enrollment ? 'Back to Control' : 'Done')}
          </Button>
        </div>
      )}
      {stage === 'complete' && (
        <p>
          {tr(
            'The original system remains installed. Other offline terminals may keep a card until they reconnect.',
          )}
        </p>
      )}
      {busy && (
        <div role="status" className="callout">
          <LoaderCircle className="spin" />
          {progressText}
        </div>
      )}
      {note && (
        <div role="status" className="callout">
          <Check />
          {tr(note)}
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {tr(error)}
        </p>
      )}
      {!busy && stage !== 'nearby' && stage !== 'name' && stage !== 'updated' && (
        <Button
          variant="link"
          onClick={() => {
            if (stage === 'complete') {
              close()
              return
            }
            void native('end_maintenance').catch((e) => fail(e.message))
            fail('')
            show('')
            advance('nearby')
          }}
        >
          {tr(
            stage === 'complete'
              ? 'Done'
              : enrollment
                ? 'Restart enrollment'
                : 'Reconnect or change address',
          )}
        </Button>
      )}
    </Dialog>
  )
}
