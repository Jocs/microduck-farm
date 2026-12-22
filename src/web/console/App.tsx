import { useEffect, useState, lazy, Suspense } from 'react'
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
import { shortId, type Profile, type Skin } from '../../core/protocol'
import { go, incoming, isNative, route, url } from '../api'
import { Farm, useFarm } from '../farm'
import { Brand, Dialog, Feedback, Portrait, Stop } from '../ui'
import {
  type Mission,
  type Panel,
  Chorus,
  Controller,
  Faults,
  Modes,
  Relax,
  useScore,
} from './Activities'
import { Cockpit, type Switch } from './Cockpit'
import { controller, Diagnostic, Health, Logs } from './Health'
import { Devices, PairIn } from './Pair'
import './console.css'
const Install = lazy(() => import('./Install'))
const tabs = ['Control', 'Health', 'Logs', 'Device settings'] as const
type Tab = (typeof tabs)[number]
function Empty({ add, install }: { add: () => void; install: () => void }) {
  return (
    <div className="empty-farm">
      <div className="page-heading">
        <div>
          <span className="eyebrow">
            <Monitor size={16} />
            This device · 0 ducks
          </span>
          <h1>My farm</h1>
        </div>
      </div>
      <section className="welcome">
        <div>
          <h2>Meet your first duck.</h2>
          <p>
            Have an invitation? Add one duck using a private link or an eight-digit code from its manager.
          </p>
          <div className="row">
            <button className="button primary" onClick={add}>
              <Plus />
              Add a duck
            </button>
            <a className="button" href={url('/app/demo')}>
              <Gamepad2 />
              Try the demo
            </a>
          </div>
          <small>No account needed. Your list stays on this device.</small>
        </div>
        <div className="welcome-art">
          <span className="sun" />
          <Portrait skin="pip" front />
          <span className="badge">Hello!</span>
          <span className="tick">✦</span>
        </div>
      </section>
      <section className="first-start">
        <div className="first-icon">
          <Cpu />
        </div>
        <div>
          <h3>{isNative() ? 'Connect a nearby duck' : 'Setting up your own duck?'}</h3>
          <p>
            Install Duck Bridge from a desktop or mobile app. Check Wi-Fi, calibration and IMU before
            connecting.
          </p>
        </div>
        <button className="text-button" onClick={install}>
          {isNative() ? 'Connect nearby' : 'Setup guide'}
          <ArrowUpRight />
        </button>
      </section>
    </div>
  )
}
function Header({ farm, panel, home }: { farm: Farm; panel: Switch; home: () => void }) {
  return (
    <>
      <header className="console-header">
        <Brand small home={isNative() ? '/app' : '/'} />
        <nav aria-label="Console navigation">
          <button className="nav-link active" onClick={home}>
            <House />
            My farm
          </button>
          <button className="nav-link" onClick={() => panel('settings')}>
            <Settings />
            Settings
          </button>
        </nav>
        <a href={url('/docs')} className="docs-link">
          <BookOpen />
          Docs
        </a>
        {farm.demo ? (
          <a className="exit" href={url('/app')}>
            <X />
            Exit demo
          </a>
        ) : (
          <a className="exit" href={url('/app/demo')}>
            <Gamepad2 />
            Try demo
          </a>
        )}
      </header>
      {farm.demo && (
        <div className="demo-banner">
          <span>
            <Radio />
            Simulated {farm.selected?.level === 'owner' ? '· Native manager' : '· Guest'}
            <i> · Isolated sandbox</i>
          </span>
          <button onClick={() => panel('reset')}>
            <RotateCcw />
            Reset demo
          </button>
        </div>
      )}
    </>
  )
}
function Roster({ farm, open, select }: { farm: Farm; open: Switch; select: (id: string) => void }) {
  return (
    <aside className="roster">
      <div className="row between">
        <h2>
          My farm <span>{farm.profiles.length}</span>
        </h2>
        <button aria-label="Add a duck" className="icon" onClick={() => open('add')}>
          <Plus />
        </button>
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
                {d?.online ? 'Online' : !d ? 'Connecting' : 'Offline'}
                <span>
                  {d?.online && d.volts != null ? (
                    <>
                      <Zap />
                      {d.volts.toFixed(2)} V
                    </>
                  ) : p.lastSeen ? (
                    new Date(p.lastSeen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              {d?.online && (
                <div className="card-meta">
                  {d.external ||
                    d.mode ||
                    d.action ||
                    (d.choir
                      ? 'Chorus'
                      : d.owner
                        ? d.owner === farm.sessions.get(p.id)
                          ? 'You'
                          : 'Other driver'
                        : 'View only')}{' '}
                  · {farm.age(p.id) < 1500 ? 'Now' : Math.round(farm.age(p.id) / 1000) + 's ago'}
                </div>
              )}
              {d?.fault && (
                <span className="card-warning">
                  <TriangleAlert />
                  {d.fault}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <button className="add-dashed" onClick={() => open('add')}>
        <Plus />
        Add a duck
      </button>
      <small>Lists stay on this device.</small>
    </aside>
  )
}
function Add({
  farm,
  close,
  install,
  done,
}: {
  farm: Farm
  close: () => void
  install: () => void
  done: () => void
}) {
  const [path, set] = useState(incoming ? 'code' : farm.demo ? 'pick' : 'code')
  const [skin, color] = useState<Skin>('pip'),
    [name, rename] = useState('')
  return (
    <Dialog title={farm.demo ? 'Add a simulated duck' : 'Add a duck'} close={close}>
      {path === 'pick' ? (
        <>
          <button className="option" onClick={() => set('create')}>
            <Plus />
            <span>
              <b>Create a simulated duck</b>
              <small>Give it a name and choose a shell.</small>
            </span>
            <ChevronRight />
          </button>
          <button className="option" onClick={() => set('code')}>
            <Link />
            <span>
              <b>Use a demo code</b>
              <small>Request one duck from another sandbox.</small>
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
          <label className="field">
            Duck name
            <input
              required
              value={name}
              onChange={(e) => rename(e.target.value)}
              maxLength={28}
              placeholder="e.g. Scout"
            />
          </label>
          <div className="shells">
            {(['pip', 'echo', 'dot'] as const).map((v, i) => (
              <button type="button" key={v} aria-pressed={v === skin} onClick={() => color(v)}>
                <Portrait skin={v} />
                {['Cream', 'Mint', 'Lilac'][i]}
              </button>
            ))}
          </div>
          <p>
            {skin === 'dot'
              ? 'Lilac ducks start offline. Bring one online from the simulator.'
              : 'Starts in view mode. Other terminals will not see this duck.'}
          </p>
          <button className="button primary" disabled={!name.trim()}>
            Add to my farm
          </button>
        </form>
      ) : (
        <PairIn farm={farm} back={close} done={done} />
      )}
      {!farm.demo && (
        <div className="add-footer">
          <button className="option" onClick={install}>
            <Cpu />
            <span>
              <b>{isNative() ? 'Connect nearby' : 'Install Duck Bridge'}</b>
              <small>{isNative() ? 'Local network · SSH' : 'First setup requires a native app.'}</small>
            </span>
            <ChevronRight />
          </button>
          <a className="text-button" href={url('/app/add?demo=1')}>
            Use a demo code
          </a>
        </div>
      )}
    </Dialog>
  )
}
function DeviceSettings({ farm, panel }: { farm: Farm; panel: Switch }) {
  const p = farm.activeProfile,
    d = farm.activeDuck
  const [name, set] = useState(p.name),
    [saved, mark] = useState(false)
  return (
    <div className="settings-grid">
      <div className="stack">
        <form
          className="block stack"
          onSubmit={(e) => {
            e.preventDefault()
            farm.rename(name)
            mark(true)
          }}
        >
          <h3>
            <Settings />
            On this terminal
          </h3>
          <label className="field">
            Duck name
            <input
              maxLength={28}
              value={name}
              onChange={(e) => {
                set(e.target.value)
                mark(false)
              }}
              required
            />
          </label>
          <div className="row between">
            <code>#{shortId(p.id)}</code>
            <button className="button small" disabled={!name.trim()}>
              {saved ? (
                <>
                  <Check />
                  Saved
                </>
              ) : (
                'Save name'
              )}
            </button>
          </div>
        </form>
        <section className="block stack">
          <h3>
            <Cpu />
            Hardware & policy
          </h3>
          <p>
            {d.firmware} · {d.app} · Bridge {d.bridge}
          </p>
          <p>
            {d.model || 'Model unknown'} ·{' '}
            {d.simulated
              ? 'Simulation only. No real movement.'
              : 'Real motion disabled. Awaiting V377 control, feedback and watchdog verification.'}
          </p>
          {d.availability &&
            Object.entries(d.availability).map(([k, v]) => (
              <small key={k}>
                {k} · {v}
              </small>
            ))}
          {!!d.skills?.length && <small>Reported skills · {d.skills.join(', ')}</small>}
          <button className="button small" onClick={() => panel('controller')}>
            <Gamepad2 />
            Gamepad guide
          </button>
          {p.level === 'native' && isNative() && (
            <button className="button small" onClick={() => panel('install')}>
              Repair or uninstall Bridge
            </button>
          )}
        </section>
      </div>
      <div className="stack">
        <Devices farm={farm} />
        <section className="block stack">
          <h3>Remove from this device</h3>
          <p>
            {p.level === 'owner' && p.link === 'sandbox'
              ? 'This manager owns the temporary simulation. Removing it also closes its guest sessions.'
              : 'End this terminal’s session. Other terminals and calibration are unaffected.'}
          </p>
          <button className="text-button danger" onClick={() => panel('remove')}>
            <Trash2 />
            Remove duck
          </button>
        </section>
      </div>
    </div>
  )
}
function Preferences({ farm, close }: { farm: Farm; close: () => void }) {
  return (
    <Dialog title="Settings" close={close}>
      <h3>About this terminal</h3>
      <p>
        {isNative() ? 'Native app' : 'Web browser'} · {farm.demo ? 'Isolated simulator' : 'My farm'} ·{' '}
        {farm.profiles.length} paired here
      </p>
      <div className="callout">
        <ShieldCheck />
        No account or list sync. Pair one duck at a time. Diagnostics stay local unless you share a file.
      </div>
      <a className="option" href={url('/docs#controls')}>
        <CircleHelp />
        <span>
          <b>Controls and safety</b>
          <small>Stop, HOME and torque off</small>
        </span>
        <ChevronRight />
      </a>
      <a className="option" href={url('/docs#privacy')}>
        <FileText />
        <span>
          <b>Privacy guide</b>
          <small>Credentials, video and access</small>
        </span>
        <ChevronRight />
      </a>
      <small>MicroDuck Farm · 0.1.0 · Protocol 1</small>
    </Dialog>
  )
}
function fixText(p: Profile, issue: string) {
  if (['Network loss', 'Bridge crash'].includes(issue))
    return 'Stop unconfirmed. Check on site before reconnecting.'
  if (issue === 'GameSir')
    return 'GameSir Nova 2 Lite controls ' + p.name + '. Disconnect it locally before driving.'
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
  initialTab,
  mission,
}: {
  farm: Farm
  initial: Panel
  initialTab: Tab
  mission?: Mission
}) {
  const [preset, setPreset] = useState(mission)
  const f = useFarm(farm),
    p = f.selected,
    d = f.duck
  const [modal, set] = useState<Panel>(initial)
  const [tab, change] = useState<Tab>(initialTab)
  const [error, fail] = useState('')
  const [smallList, list] = useState(false)
  useEffect(() => {
    const narrow = matchMedia('(orientation:landscape) and (max-height:540px) and (min-width:600px)')
    const rotate = () => {
      if (narrow.matches) change('Control')
      else if (matchMedia('(max-width: 650px) and (orientation:portrait)').matches) change('Health')
    }
    narrow.addEventListener('change', rotate)
    return () => narrow.removeEventListener('change', rotate)
  }, [])
  useScore(farm)
  const open: Switch = (m) => {
    setPreset(undefined)
    fail('')
    set(m)
  }
  const close = () => {
    if (
      (modal === 'add' && route().startsWith('/app/add')) ||
      (modal === 'settings' && route() === '/app/settings')
    ) {
      if (farm.demo && farm.profiles.length === 0) {
        go('/app')
        return
      }
      history.replaceState(null, '', url(farm.demo ? '/app/demo' : '/app'))
    }
    open('')
  }
  const finishAdd = () => {
    open('')
    change(farm.demo ? 'Control' : 'Health')
    history.replaceState(null, '', url(farm.demo ? '/app/demo' : '/app/ducks/' + farm.current))
  }
  const install = () => (isNative() ? open('install') : go('/docs#install'))
  const select = async (id: string) => {
    list(false)
    await farm.select(id)
    change(matchMedia('(max-width: 650px) and (orientation:portrait)').matches ? 'Health' : 'Control')
    history.replaceState(null, '', url(farm.demo ? '/app/demo' : '/app/ducks/' + id))
  }
  useEffect(() => {
    farm.start()
    return () => farm.close()
  }, [farm])
  useEffect(() => {
    document.title =
      (farm.demo ? 'Simulated console' : modal === 'add' ? 'Add a duck' : p?.name || 'My farm') +
      ' · MicroDuck Farm'
  }, [farm, p?.name, modal])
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
  return (
    <div
      className={
        'console ' + (farm.demo ? 'simulation' : 'live') + ' ' + (tab === 'Control' ? 'in-control' : '')
      }
    >
      <Header farm={f} panel={open} home={home} />
      {f.alert && (
        <div className="banner notice" role="status">
          {f.alert}
          <button
            className="icon"
            aria-label="Dismiss"
            onClick={() => {
              f.alert = ''
              f.emit()
            }}
          >
            <X />
          </button>
        </div>
      )}
      {p ? (
        <div className="workspace">
          {roster}
          <main className="detail">
            <div className="sticky-head">
              <div className="detail-title">
                <div className="duck-title">
                  <button className="switch-duck" aria-label="Switch duck" onClick={() => list(true)}>
                    <ChevronsUpDown />
                  </button>
                  <h1>{p.name}</h1>
                  <code>#{shortId(p.id)}</code>
                  <span className={'status ' + (!d?.online ? 'offline' : '')}>
                    <i className={'dot ' + (!d?.online ? 'off' : '')} />
                    {!d
                      ? 'Connecting'
                      : !d.online
                        ? 'Offline'
                        : d.simulated && !farm.demo
                          ? 'Simulated'
                          : 'Online'}
                  </span>
                </div>
                <div className="status-strip">
                  <span>{d?.mode || d?.action || d?.phase || 'Waiting'}</span>
                  <b>{d ? controller(d, farm) : 'View only'}</b>
                  <span className={f.age() > 1000 ? 'old' : ''}>
                    {d ? Math.round(f.age()) + ' ms' : 'No data'}
                  </span>
                </div>
                <button className="landscape-menu" onClick={() => list(true)}>
                  Menu
                </button>
                <Stop farm={f} />
              </div>
              {f.blocked.size > 0 && (
                <div className="banner error" role="alert">
                  <TriangleAlert />
                  Stop unconfirmed. Check on site. Driving locked.
                </div>
              )}
              {d?.fault && (
                <div className="banner issue" role="alert">
                  <TriangleAlert />
                  <div>
                    <b>{d.fault}</b> · {fixText(p, d.fault)}
                  </div>
                  {p.level === 'owner' && (
                    <button className="button small" onClick={() => void f.send('recover')}>
                      <RefreshCw />
                      Recover
                    </button>
                  )}
                </div>
              )}
              <div className="tabs" role="tablist" aria-label="Duck details">
                {tabs.map((t, i) => {
                  const Icon = [Gamepad2, HeartPulse, FileText, Settings][i]
                  return (
                    <button key={t} role="tab" aria-selected={t === tab} onClick={() => change(t)}>
                      <Icon />
                      {t}
                    </button>
                  )
                })}
              </div>
            </div>
            {d ? (
              <div className="tab-content" role="tabpanel">
                {!d.online && !d.fault && (
                  <div className="banner issue">
                    <WifiOff /> {p.name} is offline.{' '}
                    {p.lastSeen
                      ? 'Last seen ' + new Date(p.lastSeen).toLocaleString()
                      : 'No recent feedback.'}
                    {farm.demo && p.level === 'owner' ? (
                      <button className="button small" onClick={() => void f.send('recover')}>
                        Bring online
                      </button>
                    ) : (
                      <button className="button small" onClick={() => f.retry()}>
                        Retry
                      </button>
                    )}
                  </div>
                )}
                {tab === 'Control' ? (
                  <Cockpit
                    key={p.id}
                    farm={f}
                    panel={open}
                    modal={modal}
                    toHealth={() => change('Health')}
                  />
                ) : tab === 'Health' ? (
                  <Health key={p.id} farm={f} exportData={() => open('report')} />
                ) : tab === 'Logs' ? (
                  <Logs key={p.id} farm={f} exportData={() => open('report')} />
                ) : (
                  <DeviceSettings key={p.id} farm={f} panel={open} />
                )}
                {tab !== 'Control' && <Feedback farm={f} />}
              </div>
            ) : (
              <div className="pending-view block stack">
                <Radio />
                <h2>{f.info().state}</h2>
                <p>Waiting for an authenticated connection. Movement is unavailable.</p>
                {p.lastSeen > 0 && <p>Last seen {new Date(p.lastSeen).toLocaleString()}</p>}
                {p.level === 'native' && isNative() && (
                  <button className="button small" onClick={install}>
                    Check or repair Bridge
                  </button>
                )}
                {tab === 'Device settings' && <Devices farm={farm} />}
                <div className="row">
                  <button className="button" onClick={() => f.retry()}>
                    Retry connection
                  </button>
                  <button className="text-button danger" onClick={() => open('remove')}>
                    Remove from this device
                  </button>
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
        <Dialog title={'My farm · ' + all} close={() => list(false)}>
          <div className="row sheet-links">
            {tabs.map((v) => (
              <button
                key={v}
                className="button small"
                onClick={() => {
                  change(v)
                  list(false)
                }}
              >
                {v}
              </button>
            ))}
            <button
              className="button small"
              onClick={() => {
                list(false)
                open('settings')
              }}
            >
              Settings
            </button>
            {farm.demo && (
              <a className="button small" href={url('/app')}>
                Exit demo
              </a>
            )}
          </div>
          {roster}
        </Dialog>
      )}
      {modal === 'settings' && <Preferences farm={f} close={close} />}
      {modal === 'add' && <Add farm={f} close={close} install={install} done={finishAdd} />}
      {modal === 'install' && isNative() && (
        <Suspense fallback={<p>Reading local installer…</p>}>
          <Install farm={f} close={close} done={finishAdd} />
        </Suspense>
      )}
      {modal === 'reset' && (
        <Dialog title="Reset this demo?" close={close}>
          <p>
            Stop simulated activities, close sandbox invitations and restore Pip, Echo and Dot. Your real
            list stays unchanged.
          </p>
          <button
            className="button primary"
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
            Restore demo
          </button>
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
      {p && modal === 'remove' && (
        <Dialog title={'Remove ' + p.name + '?'} close={close}>
          <p>End this session and clear this duck from your list. This does not uninstall the Bridge.</p>
          <button
            className="button danger-button"
            onClick={async () => {
              try {
                await farm.remove()
                close()
                change('Control')
                history.replaceState(null, '', url(farm.demo ? '/app/demo' : '/app'))
              } catch (e) {
                fail((e as Error).message)
              }
            }}
          >
            Confirm removal
          </button>
          {error && <p role="alert">{error}</p>}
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
export function App() {
  const [state] = useState(() => {
    const [path, params] = route().split('?')
    const q = new URLSearchParams(params || location.search)
    const add = path === '/app/add'
    const demo = path === '/app/demo' || (add && !!(incoming?.demo || q.get('demo') === '1'))
    const farm = new Farm(demo, false, add)
    const selected = path.match(/^\/app\/ducks\/([^/]+)$/)?.[1]
    if (selected) {
      if (farm.profiles.some((p) => p.id === selected)) farm.current = selected
      else farm.alert = 'This duck is not paired here. Request a fresh invitation.'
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
    const portrait = matchMedia('(max-width: 650px) and (orientation:portrait)').matches
    const initialTab: Tab = (!demo || portrait) && panel !== 'control' && !mission ? 'Health' : 'Control'
    return { farm, initial, initialTab, mission }
  })
  return <Console {...state} />
}
