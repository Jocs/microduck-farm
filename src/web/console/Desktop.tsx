import { Button } from '@/components/ui/Button'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronsUpDown,
  CirclePlay,
  Ellipsis,
  FileJson,
  FileText,
  Gamepad2,
  HeartPulse,
  House,
  LogOut,
  Menu,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radio,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { measured } from '../../core/feedback'
import { type Profile, shortId } from '../../core/protocol'
import { go, isMacWindow, isNative, url } from '../api'
import type { Farm } from '../farm'
import { useLanguage, useTranslation } from '../i18n'
import { Brand, Portrait, Stop } from '../ui'
import type { Switch } from './Cockpit'
import { DocsLink } from './DocsLink'
import { controller, voltage } from './Health'
import { StorageRetry } from './Pair'
import { pilotLock, stopWarning } from './supply'

export const tabs = ['Control', 'Health', 'Logs', 'Device settings'] as const
export type Tab = (typeof tabs)[number]
export type DesktopPage = Tab | 'My farm'
type Select = (id: string, page?: Tab) => void

const pages = {
  control: 'Control',
  health: 'Health',
  logs: 'Logs',
  device: 'Device settings',
  farm: 'My farm',
} as const
export function desktopPage(key: string | null): DesktopPage | undefined {
  return key && Object.hasOwn(pages, key) ? pages[key as keyof typeof pages] : undefined
}
export function desktopLink(demo: boolean, page?: DesktopPage) {
  const key = Object.keys(pages).find((k) => desktopPage(k) === page)
  const path = demo ? '/app/demo' : '/app'
  return key ? path + (demo ? '?returnTo=' : '?panel=') + key : path
}

const sidebarKey = 'farm.desktop.collapsed'

// An offline reply can arrive before the first authenticated snapshot.
function connection(farm: Farm, id: string) {
  const d = farm.ducks.get(id)
  if (d) return d.online ? 'Online' : 'Offline'
  const info = farm.info(id)
  return info.state === 'Duck offline' || info.failure ? 'Offline' : 'Connecting'
}

function DuckStatus({ farm, id }: { farm: Farm; id: string }) {
  const tr = useTranslation()
  const state = connection(farm, id)
  const simulated = !farm.demo && farm.ducks.get(id)?.simulated
  return (
    <span className={'status ' + state.toLowerCase()}>
      <i className={'dot ' + (state === 'Offline' ? 'off' : '')} />
      {tr(simulated && state === 'Online' ? 'Simulated' : state)}
    </span>
  )
}

function Identity({ profile }: { profile: Profile }) {
  return (
    <>
      <span className={'desktop-avatar skin-' + profile.skin}>
        <Portrait skin={profile.skin} />
      </span>
      <span className="desktop-who">
        <strong title={profile.name}>{profile.name}</strong>
        <code>#{shortId(profile.id)}</code>
      </span>
    </>
  )
}

// Render outside the scrolling sidebar and the table so either menu can open
// against a window edge without clipping the last option.
function Popup({
  label,
  picker,
  trigger,
  children,
}: {
  label: string
  picker?: (open: boolean) => void
  trigger: ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLFieldSetElement>(null)
  useLayoutEffect(() => {
    const anchor = button.current
    const menu = panel.current
    if (!open || !anchor || !menu) return
    const position = () => {
      if (getComputedStyle(anchor).visibility === 'hidden') {
        setOpen(false)
        return
      }
      const r = anchor.getBoundingClientRect()
      const x = picker ? r.left : r.right - menu.offsetWidth
      menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px'
      const y =
        r.bottom + 6 + menu.offsetHeight <= innerHeight - 8 ? r.bottom + 6 : r.top - menu.offsetHeight - 6
      menu.style.top = Math.max(isMacWindow() && x < 86 ? 38 : 8, y) + 'px'
    }
    const dismiss = (e: Event) => {
      if (e.target instanceof Node && !anchor.contains(e.target) && !menu.contains(e.target))
        setOpen(false)
    }
    picker?.(true)
    position()
    const selected =
      menu.querySelector<HTMLButtonElement>('[aria-pressed=true]') ?? menu.querySelector('button')
    selected?.focus({ preventScroll: true })
    selected?.scrollIntoView({ block: 'nearest' })
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      picker?.(false)
    }
  }, [open, picker])
  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  const keys = (e: ReactKeyboardEvent<HTMLFieldSetElement>) => {
    // Escape must still reach the on-site controller's stop handler.
    if (e.key === 'Escape') close()
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const options = [...e.currentTarget.querySelectorAll('button')]
    const current = options.indexOf(e.target as HTMLButtonElement)
    options[(current + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus()
  }
  return (
    <>
      <button
        ref={button}
        className={picker ? 'desktop-switcher' : 'farm-row-more'}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <fieldset
            className={'desktop-popup ' + (picker ? 'desktop-picker' : 'farm-row-menu')}
            aria-label={label}
            ref={panel}
            onKeyDown={keys}
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest('button')) close()
            }}
          >
            {children}
          </fieldset>,
          document.body,
        )}
    </>
  )
}

export function DesktopSidebar({
  farm,
  page,
  navigate,
  select,
  open,
  drawer,
  setDrawer,
  setPickerOpen,
  returnPage,
}: {
  farm: Farm
  page: DesktopPage
  navigate: (page: DesktopPage) => void
  select: Select
  open: Switch
  drawer: boolean
  setDrawer: (show: boolean) => void
  setPickerOpen: (open: boolean) => void
  returnPage?: DesktopPage
}) {
  const tr = useTranslation()
  const p = farm.selected
  const sidebar = useRef<HTMLElement>(null)
  const [collapsed, collapse] = useState(() => {
    try {
      return localStorage.getItem(sidebarKey) === '1'
    } catch {
      return false
    }
  })
  const [compact, compactMode] = useState(() => matchMedia('(max-width: 1199px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width: 1199px)')
    const update = () => {
      compactMode(media.matches)
      setDrawer(false)
    }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [setDrawer])
  useEffect(() => {
    if (!drawer) return
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.desktop-picker')) return
      setDrawer(false)
      requestAnimationFrame(() => {
        const target = matchMedia('(max-width: 839px)').matches ? '.desktop-menu' : '.desktop-toggle'
        document.querySelector<HTMLButtonElement>(target)?.focus({ preventScroll: true })
      })
    }
    sidebar.current?.querySelector<HTMLButtonElement>('.desktop-toggle')?.focus()
    document.addEventListener('keydown', closeOnEscape, true)
    return () => document.removeEventListener('keydown', closeOnEscape, true)
  }, [drawer, setDrawer])
  const folded = compact ? !drawer : collapsed
  const toggle = () => {
    if (compact) return setDrawer(!drawer)
    collapse(!collapsed)
    try {
      localStorage.setItem(sidebarKey, collapsed ? '0' : '1')
    } catch {
      /* Session only. */
    }
  }
  const demoPath = desktopLink(!farm.demo, farm.demo ? returnPage : page)
  return (
    <aside
      className={'desktop-sidebar' + (folded ? ' folded' : '') + (drawer ? ' drawer' : '')}
      ref={sidebar}
    >
      {drawer && (
        <button className="desktop-scrim" aria-label={tr('Dismiss')} onClick={() => setDrawer(false)} />
      )}
      {drawer && farm.owns && <Stop farm={farm} before={() => setDrawer(false)} />}
      <nav className="desktop-rail" aria-label={tr('Console navigation')}>
        <div className="desktop-brand" data-tauri-drag-region={isMacWindow() ? 'deep' : undefined}>
          {isNative() ? (
            <div className="brand brand-sm">
              <img src="/favicon.svg" alt="" width="36" height="30" />
              <span>
                Microduck <em>Farm</em>
              </span>
            </div>
          ) : (
            <Brand small />
          )}
          <button
            className="desktop-toggle"
            aria-expanded={!folded}
            onClick={toggle}
            title={tr(folded ? 'Expand sidebar' : 'Collapse sidebar')}
            aria-label={tr(folded ? 'Expand sidebar' : 'Collapse sidebar')}
          >
            {folded ? <PanelLeftOpen /> : compact ? <X /> : <PanelLeftClose />}
          </button>
        </div>
        {p && (
          <Popup
            picker={setPickerOpen}
            label={tr('Switch duck') + ' · ' + p.name + ' #' + shortId(p.id)}
            trigger={
              <>
                <Identity profile={p} />
                <i className={'dot ' + (!farm.duck?.online ? 'off' : '')} />
                <ChevronsUpDown />
              </>
            }
          >
            <div className="desktop-options">
              {farm.profiles.map((profile) => (
                <button
                  key={profile.id}
                  data-duck={profile.skin}
                  aria-pressed={farm.current === profile.id}
                  onClick={() => select(profile.id)}
                >
                  <Identity profile={profile} />
                  <DuckStatus farm={farm} id={profile.id} />
                  {farm.current === profile.id && <Check />}
                </button>
              ))}
            </div>
            <button onClick={() => open('add')}>
              <Plus />
              {tr('Add a duck')}
            </button>
          </Popup>
        )}
        <button
          className="desktop-link"
          title={tr('My farm')}
          aria-label={folded ? tr('My farm') : undefined}
          aria-current={page === 'My farm' ? 'page' : undefined}
          onClick={() => navigate('My farm')}
        >
          <House />
          <span>{tr('My farm')}</span>
          <small> {farm.profiles.length}</small>
        </button>
        <div
          role="tablist"
          aria-orientation="vertical"
          aria-label={tr('Duck details')}
          className="desktop-tabs"
        >
          {tabs.map((t, index) => {
            const Icon = [Gamepad2, HeartPulse, FileText, SlidersHorizontal][index]
            return (
              <button
                className="desktop-link"
                key={t}
                role="tab"
                id={'desktop-tab-' + index}
                aria-label={tr(t)}
                title={tr(t)}
                disabled={!p}
                aria-selected={page === t}
                onClick={() => navigate(t)}
                onKeyDown={(event) => {
                  const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: tabs.length - 1 }
                  const i = next[event.key as keyof typeof next]
                  if (typeof i !== 'number') return
                  event.preventDefault()
                  // Moving focus alone must not release a control session.
                  const id = 'desktop-tab-' + ((i + tabs.length) % tabs.length)
                  document.getElementById(id)?.focus()
                }}
              >
                <Icon />
                <span>{tr(t)}</span>
              </button>
            )
          })}
        </div>
        <div className="desktop-tools">
          <DocsLink section="" className="desktop-link" label={tr('Docs')}>
            <BookOpen />
            <span>{tr('Docs')}</span>
            <ArrowUpRight />
          </DocsLink>
          <a
            href={url(demoPath)}
            className="desktop-link desktop-demo"
            title={tr(farm.demo ? 'Exit demo' : 'Try demo')}
            aria-label={tr(farm.demo ? 'Exit demo' : 'Try demo')}
            onClick={async (e) => {
              e.preventDefault()
              if (farm.owns) await farm.release()
              if (!farm.blocked.size) go(demoPath)
              else setDrawer(false)
            }}
          >
            {farm.demo ? <LogOut /> : <CirclePlay />}
            <span>{tr(farm.demo ? 'Exit demo' : 'Try demo')}</span>
          </a>
          <button
            className="desktop-link"
            title={tr('App settings')}
            aria-label={tr('App settings')}
            onClick={() => open('settings')}
          >
            <Settings />
            <span>{tr('App settings')}</span>
          </button>
        </div>
      </nav>
    </aside>
  )
}

export function DesktopHeading({
  farm,
  page,
  open,
  showMenu,
}: {
  farm: Farm
  page: DesktopPage
  open: Switch
  showMenu: () => void
}) {
  const tr = useTranslation()
  const p = farm.selected
  const d = farm.duck
  const age = farm.age()
  const stale = d?.online && age > 1000
  const activity = d?.online ? d.mode || d.action || d.phase : ''
  return (
    <>
      <div className="desktop-title" data-tauri-drag-region={isMacWindow() ? 'deep' : undefined}>
        <Button variant="icon" className="desktop-menu" aria-label={tr('Menu')} onClick={showMenu}>
          <Menu />
        </Button>
        <h1>{tr(page)}</h1>
        {page === 'My farm' || !p ? (
          <>
            <small>
              {tr(farm.demo ? 'Simulated' : 'Paired here')} · {farm.profiles.length}
            </small>
            {!!p && (
              <Button variant="yellow" size="sm" onClick={() => open('add')}>
                <Plus />
                {tr('Add a duck')}
              </Button>
            )}
          </>
        ) : (
          <>
            <div className="desktop-identity">
              <strong title={p.name}>{p.name}</strong>
              <code data-tauri-drag-region={isMacWindow() ? 'false' : undefined}>#{shortId(p.id)}</code>
              <DuckStatus farm={farm} id={p.id} />
            </div>
            <div className="desktop-status status-strip">
              <span>{tr(stale ? 'Stale feedback' : activity || 'Waiting')}</span>
              <b>{tr(stale ? 'Unknown' : d ? controller(d, farm) : 'View only')}</b>
              <span className={stale ? 'old' : ''}>
                {d?.online && Number.isFinite(age) ? Math.round(age) + ' ms' : tr('No data')}
              </span>
            </div>
            <div className="desktop-actions">
              {page === 'Control' && <div id="desktop-control-actions" />}
              {d && (page === 'Health' || page === 'Logs') && (
                <Button size="sm" onClick={() => open('report')}>
                  <FileJson />
                  {tr('Export diagnostics')}
                </Button>
              )}
              {d && (page === 'Control' || farm.owns) && <Stop farm={farm} />}
            </div>
          </>
        )}
      </div>
      {farm.demo && (
        <div className="desktop-sandbox">
          <Radio />
          <strong>
            {tr('Simulated')}{' '}
            {p && page !== 'My farm' && tr(p.level === 'owner' ? '· Native manager' : '· Guest')}
          </strong>
          <span>{tr('· Isolated sandbox')}</span>
          <button onClick={() => open('reset')}>
            <RotateCcw />
            {tr('Reset demo')}
          </button>
        </div>
      )}
    </>
  )
}

function farmIssue(farm: Farm, id: string) {
  const d = farm.ducks.get(id)
  if (farm.blocked.has(id)) return pilotLock(farm, id)?.title ?? stopWarning
  if (farm.info(id).storagePaused) return 'Secure storage paused'
  if (d?.fault) return d.fault
  if (!d?.online) return ''
  const age = farm.age(id)
  if (age > 1000) return 'Stale feedback'
  if (!d.service) return 'Check motion service'
  if (d.fall) return 'Fallen'
  if (d.lifted) return 'Lifted'
  if (d.pilot?.blocked) return d.pilot.blocked
  if (d.camera === 'failed') return 'Camera unavailable'
  if (d.feedback && d.joints.some((j) => !measured(d, j, age))) return 'Missing joint feedback'
  return ''
}

export function FarmOverview({
  farm,
  select,
  remove,
}: {
  farm: Farm
  select: Select
  remove: (id: string) => void
}) {
  const tr = useTranslation()
  const language = useLanguage()
  const rows = farm.profiles.map((p) => ({
    p,
    d: farm.ducks.get(p.id),
    state: connection(farm, p.id),
    issue: farmIssue(farm, p.id),
  }))
  const counts = [
    rows.filter(({ state }) => state === 'Online').length,
    rows.filter(({ state }) => state === 'Connecting').length,
    rows.filter(({ state }) => state === 'Offline').length,
    rows.filter(({ issue }) => issue).length,
  ]
  return (
    <section className="desktop-farm" aria-label={tr('My farm')}>
      <div className="farm-counts">
        {['Online', 'Connecting', 'Offline', 'Needs attention'].map((key, index) => (
          <span key={key} className={index === 3 && counts[3] ? 'danger' : ''}>
            {index === 3 ? (
              <TriangleAlert />
            ) : (
              <i className={['dot', 'dot connecting', 'dot off'][index]} />
            )}
            {tr(key)} <b>{counts[index]}</b>
          </span>
        ))}
      </div>
      <div className="farm-table">
        <div className="farm-fields farm-columns">
          <span>{tr('Duck')}</span>
          <span>{tr('Connection')}</span>
          <span>{tr('Control & health')}</span>
          <span>{tr('Servo bus voltage')}</span>
          <span>{tr('Last update')}</span>
        </div>
        {rows.map(({ p, d, issue }) => {
          const age = farm.age(p.id)
          const fresh = d?.online && age <= 1000
          const mine = farm.current === p.id
          const lastSeen = p.lastSeen
            ? new Date(p.lastSeen).toLocaleString(language, {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })
            : '—'
          return (
            <div
              key={p.id}
              className={'farm-fields farm-row' + (mine ? ' selected' : '')}
              data-farm-id={p.id}
            >
              <button
                className="farm-name"
                onClick={() => select(p.id, 'Health')}
                aria-current={mine ? 'true' : undefined}
              >
                <Identity profile={p} />
                {mine && <Check aria-label={tr('Current duck')} />}
              </button>
              <DuckStatus farm={farm} id={p.id} />
              <div className="farm-condition">
                {fresh && <span>{tr(controller(d, farm))}</span>}
                {issue && <b className="danger">{tr(issue)}</b>}
                {farm.info(p.id).storagePaused && (
                  <StorageRetry compact retry={() => farm.resumeStorage(p.id)} />
                )}
                {!fresh && !issue && '—'}
              </div>
              <span className="farm-voltage">
                <small>{tr('Servo bus voltage')} </small>
                {fresh && d.service ? voltage(d.volts) : '—'}
              </span>
              <span className="farm-last">
                <small>{tr(d?.online ? 'Last update' : 'Last seen')} </small>
                {d?.online
                  ? !Number.isFinite(age)
                    ? '—'
                    : age < 1500
                      ? tr('Now')
                      : tr('{seconds}s ago', { seconds: Math.round(age / 1000) })
                  : lastSeen}
              </span>
              <Popup
                label={tr('More actions for {name}', { name: p.name }) + ' #' + shortId(p.id)}
                trigger={<Ellipsis />}
              >
                <button onClick={() => select(p.id, 'Health')}>
                  <HeartPulse />
                  {tr('View health')}
                </button>
                <button onClick={() => select(p.id, 'Device settings')}>
                  <SlidersHorizontal />
                  {tr('Device settings')}
                </button>
                <button className="danger" onClick={() => remove(p.id)}>
                  <Trash2 />
                  {tr('Remove from this device')}
                </button>
              </Popup>
            </div>
          )
        })}
      </div>
      <small className="farm-local">
        <Monitor />
        {tr('Lists stay on this device.')}
      </small>
    </section>
  )
}
