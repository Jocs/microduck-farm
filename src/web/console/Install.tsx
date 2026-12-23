import { useTranslation } from '../i18n'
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
import { Dialog } from '../ui'
import type { Farm } from '../farm'

type Close = () => void
type Stage = 'nearby' | 'trust' | 'inspect' | 'confirm' | 'name' | 'complete'
type Host = { ip: string; user: string; fingerprint: string; trusted: boolean; changed: boolean }
type Found = { name: string; ip: string; id: string }
type Probe = {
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
  target: string
  supported: boolean
}
const actions = {
  install: [
    'Install Bridge',
    'Add two startup services for read-only telemetry and independent monitoring. The Bridge connects to Farm for remote access.',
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
const stages: Record<string, string> = {
  upload: 'Transferring the package',
  checking: 'Checking the archive and executable',
  verified: 'Checksums verified',
  applying: 'Applying on the duck',
  health: 'Reading service health',
  discovery: 'Listening for nearby ducks',
  identity: 'Reading the SSH fingerprint',
  connect: 'Connecting to SSH',
}
export default function Install({ farm, close, done }: { farm: Farm; close: Close; done: Close }) {
  const tr = useTranslation()
  const [stage, step] = useState<Stage>('nearby')
  const [address, edit] = useState('')
  const [host, setHost] = useState<Host>()
  const [nearby, found] = useState<Found[]>()
  const [probe, inspect] = useState<Probe>()
  const [op, choose] = useState<Op>('install')
  const [name, label] = useState('')
  const [confirmed, confirm] = useState(false)
  const [error, fail] = useState('')
  const [changed, replace] = useState(false)
  const [progress, status] = useState('')
  const [note, show] = useState('')
  const [id, bind] = useState('')
  const [guide, ready] = useState(false)
  const [busy, lock] = useState(false)
  const password = useRef<HTMLInputElement>(null)
  const deferred = useRef(false)
  const active = useRef(true)
  const wasHidden = useRef(false)
  const running = useRef(false)
  const title = {
    nearby: 'Connect nearby',
    trust: 'Confirm this duck',
    inspect: 'Installation check',
    confirm: actions[op][0],
    name: 'Name this duck',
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
      const h = await native<Host>('check_host', { address })
      setHost(h)
      advance('trust')
    })
  }
  function login() {
    return run('connect', async () => {
      if (!host || !password.current) return
      const pending = native<Probe>('sign_in', {
        login: {
          address,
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
      const result = await native<{ id: string; status: Probe; message: string }>('maintain', {
        op,
        confirmed,
        progress: progressChannel(),
      })
      if (op === 'bind') {
        bind(result.id)
        label(farm.profiles.find((p) => p.id === result.id)?.name || '')
        advance('name')
      } else if (op === 'uninstall') {
        advance('complete')
        show(result.message)
      } else {
        inspect(result.status)
        show(result.message)
        advance('inspect')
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
  const block =
    probe &&
    (!probe.supported ||
      !probe.privileged ||
      (!!probe.owner && probe.owner !== 'Unknown owner' && probe.owner !== 'Maintenance'))
  return (
    <Dialog
      title={tr(title)}
      close={() => {
        if (!busy) close()
      }}
    >
      {stage === 'nearby' && (
        <div className="stack">
          <div className="eyebrow">
            <Router />
            {tr('Local network · setup')}
          </div>
          <p>
            {tr(
              'Finish flashing, join Wi-Fi and verify servo calibration and IMU readings in the original console. Keep the duck supported and still.',
            )}
          </p>
          <label className="checkbox">
            <input type="checkbox" checked={guide} onChange={(e) => ready(e.target.checked)} />
            {tr('I am next to the duck and have finished these checks.')}
          </label>
          <button
            className="button"
            disabled={busy || !guide}
            onClick={() => void run('discovery', async () => found(await native<Found[]>('discover')))}
          >
            <Radio />
            {tr(nearby ? 'Search again' : 'Find nearby ducks')}
          </button>
          {nearby?.map((d) => (
            <button disabled={busy} className="option" key={d.ip} onClick={() => edit(d.ip)}>
              <Cpu />
              <span>
                <b>{d.name}</b>
                <small>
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
            <label className="field">
              {tr('SSH user and local IP')}
              <input
                value={address}
                required
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => edit(e.target.value)}
                placeholder="radxa@192.168.1.42"
              />
            </label>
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
            <button className="button primary" disabled={!guide || busy || !address.trim()}>
              {tr('Check identity')} <ArrowRight />
            </button>
          </form>
          <button
            className="text-button"
            disabled={busy}
            onClick={() => void native('system_settings').catch((e) => fail(e.message))}
          >
            {tr('Open network permission settings')}
          </button>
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
              <label className="checkbox">
                <input type="checkbox" checked={changed} onChange={(e) => replace(e.target.checked)} />
                {tr('I checked the new host key independently. Replace the saved key.')}
              </label>
            </>
          )}
          {(!host.changed || changed) && (
            <>
              <label className="checkbox">
                <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
                {tr(
                  host.trusted
                    ? 'Recognized host. Continue with this duck.'
                    : 'Trust this verified host on this device.',
                )}
              </label>
              <label className="field">
                {tr('SSH password')}
                <input
                  ref={password}
                  required
                  disabled={!confirmed || busy}
                  type="password"
                  autoComplete="off"
                  maxLength={512}
                />
              </label>
              <small>
                {tr(
                  'Used for this local SSH session only. A temporary read-only probe is transferred, verified and removed. No service is installed yet.',
                )}
              </small>
              <button className="button primary" disabled={!confirmed || busy}>
                <ShieldCheck />
                {tr('Run preflight')}
              </button>
            </>
          )}
        </form>
      )}
      {stage === 'inspect' && probe && (
        <div className="stack">
          <div className="eyebrow">
            <Cpu />
            {tr(
              probe.active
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
              Bridge: probe.bridge || 'Not installed',
              'Motion service': probe.motion ? 'Online' : 'Offline',
              Phase: probe.phase || 'Unknown',
              Input: probe.owner || 'Idle',
              'Install permission': probe.privileged ? 'Available' : 'Denied',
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
              'Version unverified. Read-only access only. No firmware update or changes to calibration, models or the original console.',
            )}
          </p>
          {probe.diagnostic && (
            <p className="error">
              {tr(probe.diagnostic)} {tr('· Check the original console.')}
            </p>
          )}
          {block && (
            <p className="error">
              {tr(
                !probe.supported
                  ? 'Requires Linux ARM64, systemd 247+ and 65 MB free.'
                  : !probe.privileged
                    ? 'Ask the duck administrator for installation permission. The installer needs non-interactive sudo.'
                    : 'Release the active input before maintenance.',
              )}
            </p>
          )}
          <div className="row">
            {(probe.active
              ? [
                  'bind',
                  ...(probe.target !== probe.bridge ? ['upgrade'] : []),
                  'repair',
                  ...(probe.previous ? ['rollback'] : []),
                  'recover',
                  'uninstall',
                ]
              : probe.bridge
                ? ['repair', ...(probe.previous ? ['rollback'] : []), 'uninstall']
                : ['install']
            ).map((v, i) => (
              <button
                className={'button ' + (i === 0 ? 'primary' : v === 'uninstall' ? 'danger-button' : '')}
                key={v}
                disabled={!!block || busy}
                onClick={() => chooseOp(v as Op)}
              >
                {tr(actions[v as Op][0])}
              </button>
            ))}
          </div>
          <button className="text-button" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw />
            {tr('Check again')}
          </button>
        </div>
      )}
      {stage === 'confirm' && (
        <div className="stack">
          <p>{tr(actions[op][1])}</p>
          <p>
            {tr('Keep this app open. The original console, calibration and model files stay in place.')}
          </p>
          <label className="checkbox">
            <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
            {tr('I am on site, the duck is supported and I authorize this operation.')}
          </label>
          <button
            disabled={!confirmed || busy}
            className={'button ' + (op === 'uninstall' ? 'danger-button' : 'primary')}
            onClick={() => void execute()}
          >
            {tr(actions[op][0])}
          </button>
          <button className="text-button" disabled={busy} onClick={() => void refresh()}>
            {tr('Return to preflight')}
          </button>
        </div>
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
          <label className="field">
            {tr('Name on this device')}
            <input
              value={name}
              required
              maxLength={28}
              placeholder={tr('e.g. Pip')}
              onChange={(e) => label(e.target.value)}
            />
          </label>
          <button className="button primary" disabled={!name.trim() || busy}>
            {tr('Open read-only health')}
          </button>
        </form>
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
      {!busy && stage !== 'nearby' && stage !== 'name' && (
        <button
          className="text-button"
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
          {tr(stage === 'complete' ? 'Done' : 'Reconnect or change address')}
        </button>
      )}
    </Dialog>
  )
}
