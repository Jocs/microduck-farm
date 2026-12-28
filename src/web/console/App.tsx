import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  Cpu,
  FileText,
  Gamepad2,
  HeartPulse,
  House,
  Link,
  Monitor,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  WifiOff,
  X,
  Zap,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import { type Skin, shortId } from '../../core/protocol'
import {
  go,
  incoming,
  isDesktop,
  isIOS,
  isMacWindow,
  isNative,
  route,
  standaloneSimulator,
  url,
} from '../api'
import { Farm, useFarm } from '../farm'
import { LanguagePicker, useLanguage, useTranslation } from '../i18n'
import { Brand, Dialog, Feedback, Portrait, Stop } from '../ui'
import {
  Chorus,
  Controller,
  Faults,
  type Mission,
  Modes,
  type Panel,
  Relax,
  useScore,
} from './Activities'
import { Cockpit, type Switch } from './Cockpit'
import {
  DesktopHeading,
  type DesktopPage,
  DesktopSidebar,
  desktopLink,
  desktopPage,
  FarmOverview,
  type Tab,
  tabs,
} from './Desktop'
import { DevicePair } from './DevicePair'
import { DocsLink } from './DocsLink'
import { controller, Diagnostic, Health, Logs, Readings, voltage } from './Health'
import { IOSNavigation } from './ios/navigation'
import { Devices, PairIn, StorageRetry } from './Pair'
import { pilotLock, stopWarning, supplyReadings } from './supply'
import './console.css'
import './desktop.css'

const Install = lazy(() => import('./Install'))
const IOSWorkspace = lazy(() => import('./ios/Workspace'))
function Empty({ add, install, desktop }: { add: () => void; install: () => void; desktop?: boolean }) {
  const tr = useTranslation()
  return (
    <div className="empty-farm">
      {!desktop && (
        <div className="page-heading">
          <div>
            <span className="eyebrow">
              <Monitor size={16} />
              {tr('This device · 0 ducks')}
            </span>
            <h1>{tr('My farm')}</h1>
          </div>
        </div>
      )}
      <section className="welcome">
        <div>
          <h2>{tr('Meet your first duck.')}</h2>
          <p>{tr('Pair your Mac or iPhone with an eight-digit code on the same local network.')}</p>
          <div className="row">
            <Button variant="primary" onClick={add}>
              <Plus />
              {tr('Add a duck')}
            </Button>
            <Button asChild>
              <a href={url('/app/demo')}>
                <Gamepad2 />
                {tr('Try the demo')}
              </a>
            </Button>
          </div>
          <small>{tr('No account needed. Your list stays on this device.')}</small>
        </div>
        <div className="welcome-art">
          <span className="sun" />
          <Portrait skin="pip" front />
          <span className="badge">{tr('Hello!')}</span>
          <span className="tick">✦</span>
        </div>
      </section>
      <section className="first-start">
        <div className="first-icon">
          <Cpu />
        </div>
        <div>
          <h3>{tr(isNative() ? 'Connect a nearby duck' : 'Setting up your own duck?')}</h3>
          <p>
            {tr(
              'Install Duck Bridge from a desktop or mobile app. Check Wi-Fi, calibration and IMU before connecting.',
            )}
          </p>
        </div>
        <Button variant="link" onClick={install}>
          {tr(isNative() ? 'Connect nearby' : 'Setup guide')}
          <ArrowUpRight />
        </Button>
      </section>
    </div>
  )
}
function Header({ farm, panel, home }: { farm: Farm; panel: Switch; home: () => void }) {
  const tr = useTranslation()
  return (
    <>
      <header className="console-header">
        <Brand small home={isNative() ? '/app' : '/'} />
        <nav aria-label={tr('Console navigation')}>
          <button className="nav-link active" onClick={home}>
            <House />
            {tr('My farm')}
          </button>
          <button className="nav-link" onClick={() => panel('settings')}>
            <Settings />
            {tr('Settings')}
          </button>
        </nav>
        <DocsLink section="" className="docs-link">
          <BookOpen />
          {tr('Docs')}
        </DocsLink>
        {farm.demo ? (
          <a className="exit" href={url('/app')}>
            <X />
            {tr('Exit demo')}
          </a>
        ) : (
          <a className="exit" href={url('/app/demo')}>
            <Gamepad2 />
            {tr('Try demo')}
          </a>
        )}
      </header>
      {farm.demo && (
        <div className="demo-banner">
          <span>
            <Radio />
            {tr('Simulated')} {tr(farm.selected?.level === 'owner' ? '· Native manager' : '· Guest')}
            <i> {tr('· Isolated sandbox')}</i>
          </span>
          <button onClick={() => panel('reset')}>
            <RotateCcw />
            {tr('Reset demo')}
          </button>
        </div>
      )}
    </>
  )
}
function Roster({ farm, open, select }: { farm: Farm; open: Switch; select: (id: string) => void }) {
  const language = useLanguage()
  const tr = useTranslation()
  return (
    <aside className="roster">
      <div className="row between">
        <h2>
          {tr('My farm')} <span>{farm.profiles.length}</span>
        </h2>
        <Button aria-label={tr('Add a duck')} variant="icon" onClick={() => open('add')}>
          <Plus />
        </Button>
      </div>
      <div className="cards">
        {farm.profiles.map((p) => {
          const d = farm.ducks.get(p.id)
          const active = farm.current === p.id
          return (
            <button
              key={p.id}
              data-duck={p.skin}
              aria-pressed={active}
              onClick={() => select(p.id)}
              className={'duck-card ' + (active ? 'active' : '')}
            >
              <div className="card-top">
                <Portrait skin={p.skin} />
                <div>
                  <strong>{p.name}</strong>
                  <code>#{shortId(p.id)}</code>
                </div>
              </div>
              <div className="card-state">
                <i className={'dot ' + (!d?.online ? 'off' : '')} />
                {tr(d?.online ? 'Online' : !d ? 'Connecting' : 'Offline')}
                <span>
                  {d?.online && d.volts != null ? (
                    <>
                      <Zap />
                      {voltage(d.volts)}
                    </>
                  ) : p.lastSeen ? (
                    new Date(p.lastSeen).toLocaleTimeString(language, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              {d?.online && (
                <div className="card-meta">
                  {tr(
                    d.external ||
                      d.mode ||
                      d.action ||
                      (d.choir
                        ? 'Chorus'
                        : d.owner
                          ? d.owner === farm.sessions.get(p.id)
                            ? 'You'
                            : 'Other driver'
                          : 'View only'),
                  )}{' '}
                  ·{' '}
                  {farm.age(p.id) < 1500
                    ? tr('Now')
                    : tr('{seconds}s ago', { seconds: Math.round(farm.age(p.id) / 1000) })}
                </div>
              )}
              {d?.fault && (
                <span className="card-warning">
                  <TriangleAlert />
                  {tr(d.fault)}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <button className="add-dashed" onClick={() => open('add')}>
        <Plus />
        {tr('Add a duck')}
      </button>
      <small>{tr('Lists stay on this device.')}</small>
    </aside>
  )
}
function Add({
  farm,
  initialInvitation,
  close,
  install,
  done,
  demoInvite,
}: {
  farm: Farm
  initialInvitation: string
  close: () => void
  install: () => void
  done: (paired?: boolean) => void
  demoInvite?: () => void
}) {
  const tr = useTranslation()
  const ios = isIOS()
  const apple = !farm.demo && (ios || isMacWindow())
  const direct = farm.demo && route().startsWith('/app/add')
  const invitation = direct ? initialInvitation : ''
  const [path, set] = useState(
    (direct && (ios || invitation)) || (!farm.demo && standaloneSimulator()) ? 'code' : 'pick',
  )
  const [skin, color] = useState<Skin>('pip'),
    [name, rename] = useState('')
  return (
    <Dialog title={tr(farm.demo ? 'Add a simulated duck' : 'Add a duck')} close={close}>
      {path === 'pair' && apple ? (
        <DevicePair farm={farm} done={() => done(true)} back={() => set('pick')} />
      ) : apple ? (
        <>
          <button className="option" onClick={() => set('pair')}>
            <Gamepad2 />
            <span>
              <b>{tr('Pair with a code')}</b>
              <small>{tr('Control this duck independently after pairing.')}</small>
            </span>
            <ChevronRight />
          </button>
          <button className="option" onClick={install}>
            <Cpu />
            <span>
              <b>{tr('Connect nearby')}</b>
              <small>{tr('Local network · SSH')}</small>
            </span>
            <ChevronRight />
          </button>
          {ios ? (
            <Button variant="link" onClick={demoInvite}>
              {tr('Use a demo code')}
            </Button>
          ) : (
            <Button variant="link" asChild>
              <a href={url('/app/add?demo=1')}>{tr('Use a demo code')}</a>
            </Button>
          )}
        </>
      ) : !farm.demo && !standaloneSimulator() ? (
        <p>{tr('Pair your Mac or iPhone with an eight-digit code on the same local network.')}</p>
      ) : path === 'pick' ? (
        <>
          <button className="option" onClick={() => set('create')}>
            <Plus />
            <span>
              <b>{tr('Create a simulated duck')}</b>
              <small>{tr('Give it a name and choose a shell.')}</small>
            </span>
            <ChevronRight />
          </button>
          <button className="option" onClick={() => set('code')}>
            <Link />
            <span>
              <b>{tr('Use a demo code')}</b>
              <small>{tr('Request one duck from another sandbox.')}</small>
            </span>
            <ChevronRight />
          </button>
        </>
      ) : path === 'create' ? (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault()
            await farm.create(skin, name.trim())
            done()
          }}
        >
          <Label>
            {tr('Duck name')}
            <Input
              required
              value={name}
              onChange={(e) => rename(e.target.value)}
              maxLength={28}
              placeholder={tr('e.g. Scout')}
            />
          </Label>
          <div className="shells">
            {(['pip', 'echo', 'dot'] as const).map((v, i) => (
              <button type="button" key={v} aria-pressed={v === skin} onClick={() => color(v)}>
                <Portrait skin={v} />
                {tr(['Cream', 'Mint', 'Lilac'][i])}
              </button>
            ))}
          </div>
          <p>
            {tr(
              skin === 'dot'
                ? 'Lilac ducks start offline. Bring one online from the simulator.'
                : 'Starts in view mode. Other terminals will not see this duck.',
            )}
          </p>
          <Button variant="primary" disabled={!name.trim()}>
            {tr('Add to my farm')}
          </Button>
        </form>
      ) : (
        <PairIn
          farm={farm}
          invitation={invitation}
          back={ios && !direct ? () => set('pick') : close}
          done={done}
        />
      )}
      {!apple && !farm.demo && !standaloneSimulator() && (
        <div className="add-footer">
          <button className="option" onClick={install}>
            <Cpu />
            <span>
              <b>{tr(isNative() ? 'Connect nearby' : 'Install Duck Bridge')}</b>
              <small>
                {tr(isNative() ? 'Local network · SSH' : 'First setup requires a native app.')}
              </small>
            </span>
            <ChevronRight />
          </button>
          <Button asChild variant="link">
            <a href={url('/app/add?demo=1')}>{tr('Use a demo code')}</a>
          </Button>
        </div>
      )}
    </Dialog>
  )
}
function DeviceSettings({ farm, panel, desktop }: { farm: Farm; panel: Switch; desktop: boolean }) {
  const tr = useTranslation()
  const language = useLanguage()
  const p = farm.activeProfile,
    d = farm.duck
  const [name, set] = useState(p.name),
    [saved, mark] = useState(false)
  const policy = tr(
    d?.simulated
      ? 'Simulation only. No real movement.'
      : farm.localPilot()
        ? 'On-site only · authorize each session'
        : 'Hardware · read only',
  )
  return (
    <div className="settings-grid">
      <div className="stack settings-column">
        <form
          className="block stack device-name"
          onSubmit={(e) => {
            e.preventDefault()
            farm.rename(name)
            mark(true)
          }}
        >
          {desktop ? (
            <div className="device-profile">
              <span className={'desktop-avatar skin-' + p.skin}>
                <Portrait skin={p.skin} />
              </span>
              <div>
                <h3>{tr('On this terminal')}</h3>
                <code>#{shortId(p.id)}</code>
              </div>
            </div>
          ) : (
            <h3>
              <Settings />
              {tr('On this terminal')}
            </h3>
          )}
          <Label>
            {tr('Duck name')}
            <Input
              maxLength={28}
              value={name}
              onChange={(e) => {
                set(e.target.value)
                mark(false)
              }}
              required
            />
          </Label>
          <div className="row between">
            {!desktop && <code>#{shortId(p.id)}</code>}
            <Button size="sm" disabled={!name.trim()}>
              {saved ? (
                <>
                  <Check />
                  {tr('Saved')}
                </>
              ) : (
                tr('Save name')
              )}
            </Button>
          </div>
        </form>
        <section className="block stack device-hardware">
          <h3>
            <Cpu />
            {tr('Hardware & policy')}
          </h3>
          {d ? (
            <>
              {desktop ? (
                <Readings
                  entries={[
                    ['Firmware', d.firmware],
                    ['Device app', d.app],
                    ['Bridge', d.bridge],
                    ['Policy', d.model || 'Model unknown'],
                    ['Path', farm.info().route],
                    ['Control', policy],
                  ]}
                />
              ) : (
                <>
                  <p>
                    {d.firmware} · {d.app} {tr('· Bridge')} {d.bridge}
                  </p>
                  <p>
                    {tr(d.model || 'Model unknown')} · {policy}
                  </p>
                </>
              )}
              {desktop && d.availability ? (
                <details className="device-capabilities">
                  <summary>{tr('Device capabilities')}</summary>
                  <Readings entries={Object.entries(d.availability)} />
                </details>
              ) : (
                d.availability &&
                Object.entries(d.availability).map(([k, v]) => (
                  <small key={k}>
                    {tr(k)} · {tr(v)}
                  </small>
                ))
              )}
              {!!d.skills?.length && (
                <small>
                  {tr('Reported skills ·')} {d.skills.map((skill) => tr(skill)).join(', ')}
                </small>
              )}
              <Button size="sm" onClick={() => panel('controller')}>
                <Gamepad2 />
                {tr('Gamepad guide')}
              </Button>
            </>
          ) : (
            <>
              <Readings
                entries={[
                  ['Status', farm.info().state],
                  ['Last seen', p.lastSeen > 0 ? new Date(p.lastSeen).toLocaleString(language) : '—'],
                  [
                    'This terminal',
                    p.level === 'guest'
                      ? 'Guest'
                      : p.level === 'operator'
                        ? 'Paired controller'
                        : 'Manager',
                  ],
                  ['Path', farm.info().route],
                ]}
              />
              {!farm.info().storagePaused && (
                <Button size="sm" onClick={() => farm.retry()}>
                  {tr('Retry connection')}
                </Button>
              )}
            </>
          )}
          {p.level === 'native' && isNative() && (
            <Button size="sm" onClick={() => panel('install')}>
              {tr('Upgrade or manage Bridge')}
            </Button>
          )}
        </section>
      </div>
      <div className="stack settings-column">
        <Devices farm={farm} desktop={desktop} />
        <section className="block stack remove-duck">
          <h3>{tr('Remove from this device')}</h3>
          <p>
            {tr(
              p.level === 'owner' && p.link === 'sandbox'
                ? 'This manager owns the temporary simulation. Removing it also closes its guest sessions.'
                : 'End this terminal’s session. Other terminals and calibration are unaffected.',
            )}
          </p>
          <Button variant="link" className="danger" onClick={() => panel('remove')}>
            <Trash2 />
            {tr('Remove duck')}
          </Button>
        </section>
      </div>
    </div>
  )
}
function Preferences({ farm, close }: { farm: Farm; close: () => void }) {
  const tr = useTranslation()
  return (
    <Dialog title={tr(isIOS() ? 'App settings' : 'Settings')} close={close}>
      <h3>{tr('About this terminal')}</h3>
      <p>
        {tr(isNative() ? 'Native app' : 'Web browser')} ·{' '}
        {tr(farm.demo ? 'Isolated simulator' : 'My farm')} · {farm.profiles.length} {tr('paired here')}
      </p>
      <div className="callout">
        <ShieldCheck />
        {tr(
          'No account or list sync. Pair one duck at a time. Diagnostics stay local unless you share a file.',
        )}
      </div>
      <DocsLink className="option" section="controls">
        <CircleHelp />
        <span>
          <b>{tr('Controls and safety')}</b>
          <small>{tr('Stop, HOME and torque off')}</small>
        </span>
        <ChevronRight />
      </DocsLink>
      <DocsLink className="option" section="privacy">
        <FileText />
        <span>
          <b>{tr('Privacy guide')}</b>
          <small>{tr('Credentials, video and access')}</small>
        </span>
        <ChevronRight />
      </DocsLink>
      <small>{tr('Microduck Farm · 0.1.0 · Protocol 1')}</small>
      <LanguagePicker />
    </Dialog>
  )
}
function fixText(issue: string) {
  if (['Network loss', 'Bridge crash'].includes(issue))
    return 'Stop unconfirmed. Check on site before reconnecting.'
  if (issue === 'GameSir')
    return 'GameSir Nova 2 Lite controls {name}. Disconnect it locally before driving.'
  if (issue === 'Frozen video' || issue === 'Camera busy')
    return 'Camera unavailable. Stop driving until the image is fresh.'
  if (issue === 'Missing ToF') return 'Exploration is unavailable. Check the range sensor.'
  if (issue === 'Packet disorder')
    return 'Old input was rejected. The latest valid input remains authoritative.'
  if (['Original console', 'AI control', 'Unknown owner', 'Maintenance'].includes(issue))
    return 'Release the external controller on site.'
  if (issue.includes('failure')) return 'Open the Gamepad guide and check the input layer.'
  return 'Check health and restore safe conditions before driving.'
}
function Console({
  farm,
  initial,
  initialInvitation,
  initialTab,
  desktop,
  returnPage,
  mission,
  ios,
  switchFarm,
}: {
  farm: Farm
  initial: Panel
  initialInvitation: string
  initialTab: DesktopPage
  desktop: boolean
  returnPage?: DesktopPage
  mission?: Mission
  ios?: IOSNavigation
  switchFarm: (demo: boolean, invite?: boolean) => void
}) {
  const language = useLanguage()
  const tr = useTranslation()
  const [preset, setPreset] = useState(mission)
  const f = useFarm(farm),
    p = f.selected,
    d = f.duck
  const [modal, set] = useState<Panel>(initial)
  const [tab, change] = useState<DesktopPage>(initialTab)
  const [drawer, setDrawer] = useState(false)
  const returnToDrawer = useRef(false)
  const previousDuck = useRef(p?.id)
  const switchMode = (invite = false) => {
    if (ios && !farm.demo && tab !== 'My farm') ios.realTab = tab
    switchFarm(!farm.demo, invite)
  }
  useLayoutEffect(() => {
    if (!ios) return
    ios.retain(farm.demo, farm.profiles)
    const old = previousDuck.current
    previousDuck.current = p?.id
    if (!old || farm.profiles.some((profile) => profile.id === old) || modal === 'reset') return
    // A remote revocation must also dismiss details for the previous duck.
    returnToDrawer.current = false
    set('')
    change(farm.demo ? 'Control' : 'Health')
    setDrawer(!!p)
    history.replaceState(null, '', url(farm.demo ? '/app/demo' : '/app'))
  }, [ios, farm, farm.profiles, p, modal])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [removeId, setRemoveId] = useState('')
  const [removing, setRemoving] = useState(false)
  const removeProfile = modal === 'remove' && f.profiles.find((profile) => profile.id === removeId)
  // A remote revocation may remove the target while confirmation is open.
  useEffect(() => {
    if (modal === 'remove' && !removeProfile) set('')
  }, [modal, removeProfile])
  const selecting = useRef(false)
  const overview = desktop && (tab === 'My farm' || !p)
  const demoHome = desktop && farm.demo ? desktopLink(true, returnPage) : '/app/demo'
  const navigate = (page: DesktopPage) => {
    setDrawer(false)
    change(page)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: each duck and section has its own content.
  useEffect(() => {
    if (desktop) window.scrollTo(0, 0)
  }, [desktop, tab, p?.id])
  const [error, fail] = useState('')
  const [smallList, list] = useState(false)
  useEffect(() => {
    if (isDesktop() || ios) return
    // Match the compact driving layout in desktop-control.css (web) or console.css (Android).
    const minWidth = isNative() ? 600 : 480
    const narrow = matchMedia(
      `(orientation:landscape) and (max-height:540px) and (min-width:${minWidth}px)`,
    )
    const rotate = () => {
      if (narrow.matches) change('Control')
      else if (matchMedia('(max-width: 650px) and (orientation:portrait)').matches) change('Health')
    }
    narrow.addEventListener('change', rotate)
    return () => narrow.removeEventListener('change', rotate)
  }, [ios])
  useScore(farm)
  const open = (m: Panel, target = farm.current) => {
    setDrawer(false)
    if (ios && drawer && (m === 'add' || m === 'settings')) returnToDrawer.current = true
    if (m === 'remove') setRemoveId(target)
    setPreset(undefined)
    fail('')
    set(m)
  }
  const close = () => {
    if (removing) return
    if (
      (modal === 'add' && route().startsWith('/app/add')) ||
      (modal === 'settings' && route() === '/app/settings')
    ) {
      if (farm.demo && farm.profiles.length === 0) {
        if (ios) switchMode()
        else go('/app')
        return
      }
      history.replaceState(null, '', url(farm.demo ? demoHome : '/app'))
    }
    open('')
    if (returnToDrawer.current) {
      returnToDrawer.current = false
      setDrawer(true)
    }
  }
  const finishAdd = (paired = false) => {
    returnToDrawer.current = false
    open('')
    const stayOnFarm = overview && !route().startsWith('/app/add')
    change(paired ? 'Control' : stayOnFarm ? 'My farm' : farm.demo ? 'Control' : 'Health')
    if (stayOnFarm && !paired)
      requestAnimationFrame(() => {
        document.querySelector('.farm-row.selected')?.scrollIntoView({ block: 'nearest' })
      })
    history.replaceState(null, '', url(farm.demo ? demoHome : '/app/ducks/' + farm.current))
  }
  const install = () => (isNative() ? open('install') : go('/docs#install'))
  const select = async (id: string, next?: Tab) => {
    if (selecting.current) return
    selecting.current = true
    list(false)
    setDrawer(false)
    try {
      await farm.select(id)
      if (farm.current !== id) return
      if (desktop) {
        if (next) change(next)
        else if (overview) change('Health')
      } else if (!ios)
        change(matchMedia('(max-width: 650px) and (orientation:portrait)').matches ? 'Health' : 'Control')
      history.replaceState(null, '', url(farm.demo ? demoHome : '/app/ducks/' + id))
    } finally {
      selecting.current = false
    }
  }
  useEffect(() => {
    farm.start()
    return () => farm.close()
  }, [farm])
  useEffect(() => {
    document.title =
      (farm.demo
        ? tr('Simulated console')
        : modal === 'add'
          ? tr('Add a duck')
          : overview
            ? tr('My farm')
            : p?.name || tr('My farm')) + ' · Microduck Farm'
  }, [farm, p?.name, modal, overview, tr])
  const home = () => {
    if (!p) return
    if (matchMedia('(max-width: 900px)').matches) list(!smallList)
    else change('Control')
  }
  const roster = (
    <Roster
      farm={f}
      open={(m) => {
        open(m)
        list(false)
      }}
      select={select}
    />
  )
  const all = farm.profiles.length
  const lockedId = desktop && f.blocked.size === 1 ? f.blocked.values().next().value : f.current
  const lock = lockedId && pilotLock(f, lockedId)
  const notice = f.alert && (
    <div className="banner notice" role="status">
      {tr(f.alert)}
      <Button
        variant="icon"
        aria-label={tr('Dismiss')}
        onClick={() => {
          f.alert = ''
          f.emit()
        }}
      >
        <X />
      </Button>
    </div>
  )
  const warnings = (
    <>
      {f.blocked.size > 0 && (
        <div className="banner error" role="alert" id="stop-warning">
          <TriangleAlert />
          {lock ? (
            <div className="pilot-lock-note">
              <strong>{tr(lock.title)}</strong>
              {lock.trip ? (
                <>
                  <div>{supplyReadings(lock.trip, tr)}</div>
                  {lock.reason === 'Drive input expired. Check the duck before taking control again.' &&
                    tr(lock.reason)}
                  {tr(
                    'Check on site that the duck is stationary. After unlocking, take control again to drive.',
                  )}
                </>
              ) : (
                <>
                  {lock.reason && <span>{tr(lock.reason)} </span>}
                  {tr('Confirming a stop only clears the lock. Take control again to drive.')}
                </>
              )}
            </div>
          ) : (
            tr(stopWarning)
          )}
          {desktop &&
            f.profiles
              .filter((profile) => f.blocked.has(profile.id))
              .map((profile) => (
                <Button key={profile.id} variant="link" onClick={() => select(profile.id, 'Control')}>
                  {profile.name} #{shortId(profile.id)}
                </Button>
              ))}
          {!overview && f.canConfirmStop() && (
            <Button type="button" size="sm" onClick={() => f.confirmStopObservation()}>
              {tr('I have confirmed the duck is stationary on site')}
            </Button>
          )}
        </div>
      )}
      {!overview && p && d?.fault && (
        <div className="banner issue" role="alert">
          <TriangleAlert />
          <div>
            <b>{tr(d.fault)}</b> · {tr(fixText(d.fault), { name: p.name })}
          </div>
          {p.level === 'owner' && (!ios || (f.demo && d.simulated)) && (
            <Button size="sm" onClick={() => void f.send('recover')}>
              <RefreshCw />
              {tr('Recover')}
            </Button>
          )}
        </div>
      )}
    </>
  )
  const workspace = ios ? (
    <Suspense fallback={null}>
      <IOSWorkspace
        farm={f}
        memory={ios}
        tab={tab === 'My farm' ? 'Health' : tab}
        navigate={navigate}
        drawer={drawer}
        setDrawer={setDrawer}
        select={select}
        open={open}
        modal={modal}
        switchMode={switchMode}
      >
        {notice}
        {warnings}
      </IOSWorkspace>
    </Suspense>
  ) : (
    <>
      {!desktop && <Header farm={f} panel={open} home={home} />}
      {!desktop && notice}
      {desktop || p ? (
        <div className={desktop ? 'desktop-workspace' : 'workspace'}>
          {desktop ? (
            <DesktopSidebar
              farm={f}
              page={overview ? 'My farm' : tab}
              navigate={navigate}
              select={select}
              open={open}
              drawer={drawer}
              setDrawer={setDrawer}
              setPickerOpen={setPickerOpen}
              returnPage={returnPage}
            />
          ) : (
            roster
          )}
          <main className={desktop ? 'desktop-main' : 'detail'} inert={drawer}>
            <div className="sticky-head">
              {desktop ? (
                <DesktopHeading
                  farm={f}
                  page={overview ? 'My farm' : tab}
                  open={open}
                  showMenu={() => setDrawer(true)}
                />
              ) : (
                p && (
                  <div className="detail-title">
                    <div className="duck-title">
                      <button
                        className="switch-duck"
                        aria-label={tr('Switch duck')}
                        onClick={() => list(true)}
                      >
                        <ChevronsUpDown />
                      </button>
                      <h1>{p.name}</h1>
                      <code>#{shortId(p.id)}</code>
                      <span className={'status ' + (!d?.online ? 'offline' : '')}>
                        <i className={'dot ' + (!d?.online ? 'off' : '')} />
                        {tr(
                          !d
                            ? 'Connecting'
                            : !d.online
                              ? 'Offline'
                              : d.simulated && !farm.demo
                                ? 'Simulated'
                                : 'Online',
                        )}
                      </span>
                    </div>
                    <div className="status-strip">
                      <span>
                        {tr(d?.online ? d.mode || d.action || d.phase || 'Waiting' : 'Waiting')}
                      </span>
                      <b>{tr(d ? controller(d, farm) : 'View only')}</b>
                      <span className={f.age() > 1000 ? 'old' : ''}>
                        {tr(d?.online ? Math.round(f.age()) + ' ms' : 'No data')}
                      </span>
                    </div>
                    <button className="landscape-menu" onClick={() => list(true)}>
                      {tr('Menu')}
                    </button>
                    <Stop farm={f} />
                  </div>
                )
              )}
              {desktop && notice}
              {warnings}
              {!desktop && (
                <div className="tabs" role="tablist" aria-label={tr('Duck details')}>
                  {tabs.map((t, i) => {
                    const Icon = [Gamepad2, HeartPulse, FileText, Settings][i]
                    return (
                      <button key={t} role="tab" aria-selected={t === tab} onClick={() => change(t)}>
                        <Icon />
                        {tr(t)}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            {!overview && p && tab !== 'Device settings' && f.info(p.id).storagePaused && (
              <StorageRetry key={p.id} retry={() => f.resumeStorage(p.id)} />
            )}
            {overview || !p ? (
              p ? (
                <FarmOverview farm={farm} select={select} remove={(id) => open('remove', id)} />
              ) : farm.demo ? (
                <div className="empty-farm stack">
                  <h2>{tr('No ducks in the demo.')}</h2>
                  <Button variant="primary" onClick={() => open('add')}>
                    <Plus />
                    {tr('Add a simulated duck')}
                  </Button>
                </div>
              ) : (
                <Empty desktop add={() => open('add')} install={install} />
              )
            ) : d || (desktop && tab === 'Device settings') ? (
              <div
                className="tab-content"
                role="tabpanel"
                aria-labelledby={
                  desktop && tab !== 'My farm' ? 'desktop-tab-' + tabs.indexOf(tab) : undefined
                }
              >
                {d && !d.online && !d.fault && !f.info().storagePaused && (
                  <div className="banner issue">
                    <WifiOff /> {p.name} {tr('is offline.')}{' '}
                    {p.lastSeen
                      ? tr('Last seen') + ' ' + new Date(p.lastSeen).toLocaleString(language)
                      : tr('No recent feedback.')}
                    {farm.demo && p.level === 'owner' ? (
                      <Button size="sm" onClick={() => void f.send('recover')}>
                        {tr('Bring online')}
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => f.retry()}>
                        {tr('Retry')}
                      </Button>
                    )}
                  </div>
                )}
                {tab === 'Control' ? (
                  <Cockpit
                    desktop={desktop}
                    navigationOpen={drawer || pickerOpen}
                    key={p.id}
                    farm={f}
                    panel={open}
                    modal={modal}
                    toHealth={() => change('Health')}
                  />
                ) : tab === 'Health' ? (
                  <Health
                    desktop={desktop}
                    key={p.id}
                    farm={f}
                    exportData={() => open('report')}
                    upgrade={open}
                  />
                ) : tab === 'Logs' ? (
                  <Logs desktop={desktop} key={p.id} farm={f} exportData={() => open('report')} />
                ) : (
                  <DeviceSettings key={p.id} farm={f} panel={open} desktop={desktop} />
                )}
                {tab !== 'Control' && <Feedback farm={f} />}
              </div>
            ) : (
              <div className="pending-view block stack">
                <Radio />
                <h2>{tr(f.info().state)}</h2>
                <p>{tr('Waiting for an authenticated connection. Movement is unavailable.')}</p>
                {p.lastSeen > 0 && (
                  <p>
                    {tr('Last seen')} {new Date(p.lastSeen).toLocaleString(language)}
                  </p>
                )}
                {p.level === 'native' && isNative() && (
                  <Button size="sm" onClick={install}>
                    {tr('Upgrade or manage Bridge')}
                  </Button>
                )}
                {tab === 'Device settings' && <Devices key={p.id} farm={farm} />}
                <div className="row">
                  {!f.info().storagePaused && (
                    <Button onClick={() => f.retry()}>{tr('Retry connection')}</Button>
                  )}
                  <Button variant="link" className="danger" onClick={() => open('remove')}>
                    {tr('Remove from this device')}
                  </Button>
                </div>
              </div>
            )}
          </main>
        </div>
      ) : (
        <main>
          <Empty add={() => open('add')} install={install} />
        </main>
      )}
      {smallList && (
        <Dialog title={tr('My farm') + ' · ' + all} close={() => list(false)}>
          <div className="row sheet-links">
            {tabs.map((v) => (
              <Button
                key={v}
                size="sm"
                onClick={() => {
                  change(v)
                  list(false)
                }}
              >
                {tr(v)}
              </Button>
            ))}
            <Button
              size="sm"
              onClick={() => {
                list(false)
                open('settings')
              }}
            >
              {tr('Settings')}
            </Button>
            {farm.demo && (
              <Button asChild size="sm">
                <a href={url('/app')}>{tr('Exit demo')}</a>
              </Button>
            )}
          </div>
          {roster}
        </Dialog>
      )}
    </>
  )
  return (
    <div
      className={
        'console ' +
        (farm.demo ? 'simulation' : 'live') +
        (ios ? ' ios' : desktop ? ' desktop' : tab === 'Control' ? ' in-control' : '') +
        (isMacWindow() ? ' mac' : !isNative() ? ' web-console' : '')
      }
    >
      {workspace}
      {modal === 'settings' && <Preferences farm={f} close={close} />}
      {modal === 'add' && (
        <Add
          farm={f}
          initialInvitation={initialInvitation}
          close={close}
          install={install}
          done={finishAdd}
          demoInvite={() => switchMode(true)}
        />
      )}
      {(modal === 'install' || modal === 'enroll') && isNative() && (
        <Suspense fallback={<p>{tr('Reading local installer…')}</p>}>
          <Install
            key={modal}
            farm={f}
            close={() => {
              close()
              if (modal === 'enroll') change('Control')
            }}
            done={finishAdd}
            enrollment={modal === 'enroll'}
          />
        </Suspense>
      )}
      {modal === 'reset' && (
        <Dialog title={tr('Reset this demo?')} close={close}>
          <p>
            {tr(
              'Stop simulated activities, close sandbox invitations and restore Pip, Echo and Dot. Your real list stays unchanged.',
            )}
          </p>
          <Button
            variant="primary"
            onClick={async () => {
              try {
                await farm.reset()
                change('Control')
                close()
              } catch (e) {
                fail((e as Error).message)
              }
            }}
          >
            {tr('Restore demo')}
          </Button>
          {error && <p role="alert">{tr(error)}</p>}
        </Dialog>
      )}
      {removeProfile && (
        <Dialog title={tr('Remove {name}?', { name: removeProfile.name })} close={close}>
          <code>#{shortId(removeProfile.id)}</code>
          <p>
            {tr(
              removeProfile.level === 'owner' && removeProfile.link === 'sandbox'
                ? 'This manager owns the temporary simulation. Removing it also closes its guest sessions.'
                : 'End this session and clear this duck from your list. This does not uninstall the Bridge.',
            )}
          </p>
          <Button
            variant="destructive"
            disabled={removing}
            onClick={async () => {
              setRemoving(true)
              try {
                await farm.remove(removeProfile.id)
                open('')
                change(desktop ? 'My farm' : ios && !farm.demo ? 'Health' : 'Control')
                if (ios) setDrawer(!!farm.selected)
                history.replaceState(null, '', url(farm.demo ? demoHome : '/app'))
              } catch (e) {
                fail((e as Error).message)
              } finally {
                setRemoving(false)
              }
            }}
          >
            {tr('Confirm removal')}
          </Button>
          {error && <p role="alert">{tr(error)}</p>}
        </Dialog>
      )}
      {d && modal === 'controller' && <Controller farm={f} close={close} />}
      {d && modal === 'chorus' && <Chorus farm={f} close={close} />}
      {d && modal === 'faults' && <Faults farm={f} close={close} />}
      {d && modal === 'modes' && <Modes farm={f} close={close} preset={preset} />}
      {d && modal === 'relax' && <Relax farm={f} close={close} />}
      {d && modal === 'report' && <Diagnostic farm={f} close={close} />}
    </div>
  )
}
function initialState(link?: typeof incoming) {
  const [path, params] = route().split('?')
  const q = new URLSearchParams(params || location.search)
  const add = path === '/app/add'
  const demo = path === '/app/demo' || (add && !!(link?.demo || q.get('demo') === '1'))
  const initialInvitation = add && demo && link?.demo ? link.value : ''
  const farm = new Farm(demo, false, add)
  const selected = path.match(/^\/app\/ducks\/([^/]+)$/)?.[1]
  if (selected) {
    if (farm.profiles.some((p) => p.id === selected)) farm.current = selected
    else farm.alert = 'This duck is not paired here.'
  }
  const panel = q.get('panel')
  const mission =
    demo && !add
      ? (['Explore', 'Football', 'Laser'] as const).find((name) => name.toLowerCase() === panel)
      : undefined
  const initial: Panel = add
    ? 'add'
    : path === '/app/settings'
      ? 'settings'
      : mission
        ? 'modes'
        : demo && ['controller', 'chorus'].includes(panel || '')
          ? (panel as Panel)
          : ''
  // Layout only. Browser sessions retain web routing, storage and read-only hardware access.
  const nativeDesktop = isDesktop()
  const desktop = !isNative() || nativeDesktop
  const portrait =
    !nativeDesktop && !isIOS() && matchMedia('(max-width: 650px) and (orientation:portrait)').matches
  // The web demo can still use its in-memory ducks when browser storage is blocked.
  const showFarm = !farm.selected || (farm.alert && (nativeDesktop || !demo))
  const initialTab: DesktopPage =
    desktop && showFarm
      ? 'My farm'
      : desktop && !demo
        ? (desktopPage(panel) ?? 'Health')
        : (!demo || portrait) && panel !== 'control' && !mission
          ? 'Health'
          : 'Control'
  return {
    farm,
    initial,
    initialInvitation,
    initialTab,
    mission,
    desktop,
    returnPage: desktopPage(q.get('returnTo')),
  }
}

export function App() {
  // Only the initial route owns the link. Switching farms stays in the same WebView.
  const [state, update] = useState(() => initialState(incoming))
  const [ios] = useState(() => (isIOS() ? new IOSNavigation() : undefined))
  function switchFarm(demo: boolean, invite = false) {
    if (!ios) return
    history.replaceState(null, '', url(invite ? '/app/add?demo=1' : demo ? '/app/demo' : '/app'))
    const next = initialState()
    if (!demo) next.initialTab = ios.realTab
    update(next)
  }
  return (
    <Console
      key={state.farm.demo ? 'simulated' : 'paired'}
      {...state}
      ios={ios}
      switchFarm={switchFarm}
    />
  )
}
