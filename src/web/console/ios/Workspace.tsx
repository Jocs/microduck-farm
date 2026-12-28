import {
  ChevronDown,
  FileText,
  Gamepad2,
  HeartPulse,
  LockKeyhole,
  LogOut,
  Menu,
  OctagonX,
  Plus,
  Radio,
  RefreshCw,
  Settings,
  Share2,
  WifiOff,
} from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/Button'
import { shortId } from '../../../core/protocol'
import type { Farm } from '../../farm'
import { useLanguage, useTranslation } from '../../i18n'
import { Feedback, Portrait, Stop } from '../../ui'
import type { Panel } from '../Activities'
import { Cockpit, type Switch } from '../Cockpit'
import { type Tab, tabs } from '../Desktop'
import { Health, Logs } from '../Health'
import { StorageRetry } from '../Pair'
import { DeviceSettings } from './DeviceSettings'
import { connection, Drawer } from './Drawer'
import type { IOSNavigation } from './navigation'
import { ReadOnly } from './ReadOnly'
import './ios.css'
import './details.css'
import './controls.css'

function BottomTabs({ tab, choose }: { tab: Tab; choose: (page: Tab) => void }) {
  const tr = useTranslation()
  return (
    <nav className="ios-tabs" aria-label={tr('Console navigation')}>
      <div role="tablist" aria-label={tr('Duck details')}>
        {tabs.map((name, i) => {
          const Icon = [Gamepad2, HeartPulse, FileText, Settings][i]
          return (
            <button
              key={name}
              id={'ios-tab-' + i}
              role="tab"
              aria-controls="ios-page"
              aria-selected={name === tab}
              tabIndex={name === tab ? 0 : -1}
              onClick={() => choose(name)}
              onKeyDown={(e) => {
                const index = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[
                  e.key
                ]
                if (index == null) return
                e.preventDefault()
                const target = (index + tabs.length) % tabs.length
                choose(tabs[target])
                document.getElementById('ios-tab-' + target)?.focus()
              }}
            >
              <Icon size={22} />
              <span>{tr(name)}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}

function Welcome({ demo, open, switchMode }: { demo: boolean; open: Switch; switchMode: () => void }) {
  const tr = useTranslation()
  return (
    <div className="ios-welcome">
      <div>
        <Portrait front skin="pip" />
      </div>
      <h1>{tr(demo ? 'No ducks in the demo.' : 'Add your first duck')}</h1>
      <p>
        {tr(
          demo
            ? 'Create a simulated duck'
            : 'Pair your Mac or iPhone with an eight-digit code on the same local network.',
        )}
      </p>
      <Button variant="primary" onClick={() => open('add')}>
        <Plus />
        {tr(demo ? 'Add simulated duck' : 'Add duck')}
      </Button>
      <Button onClick={switchMode}>
        {demo ? <LogOut /> : <Gamepad2 />}
        {tr(demo ? 'Exit simulation' : 'Try simulation')}
      </Button>
      <small>
        {tr(demo ? 'Isolated simulator' : 'No account needed. Your list stays on this device.')}
      </small>
    </div>
  )
}

function Waiting({ farm, show }: { farm: Farm; show: () => void }) {
  const tr = useTranslation()
  const language = useLanguage()
  const p = farm.activeProfile
  const d = farm.duck
  const info = farm.info()
  const offline = connection(farm, p.id) === 'Offline'
  const canRecover = farm.demo && d?.simulated && p.level === 'owner'
  return (
    <div className="ios-waiting" role="status">
      <div>{offline ? <WifiOff /> : <Radio />}</div>
      <h2>
        {offline && (farm.demo || info.state === 'Duck offline')
          ? tr('{name} is offline.', { name: p.name })
          : tr(info.state)}
      </h2>
      <p>
        {p.lastSeen
          ? tr('Last seen') + ' ' + new Date(p.lastSeen).toLocaleString(language)
          : tr('No recent feedback.')}
      </p>
      {info.failure && info.failure !== info.state && <p>{tr(info.failure)}</p>}
      {!info.storagePaused && !(canRecover && d.fault) && (
        <Button variant="primary" onClick={() => (canRecover ? void farm.send('recover') : farm.retry())}>
          <RefreshCw />
          {tr(canRecover ? 'Bring online' : 'Retry connection')}
        </Button>
      )}
      <Button onClick={show}>{tr('Switch duck')}</Button>
    </div>
  )
}

type Props = {
  farm: Farm
  memory: IOSNavigation
  tab: Tab
  navigate: (tab: Tab) => void
  drawer: boolean
  setDrawer: (val: boolean) => void
  select: (id: string) => void
  modal: Panel
  open: Switch
  switchMode: () => void
  children: ReactNode
}

export default function IOSWorkspace({
  farm,
  memory,
  tab,
  navigate,
  drawer,
  setDrawer,
  select,
  modal,
  open,
  switchMode,
  children,
}: Props) {
  const tr = useTranslation()
  const p = farm.selected
  const d = farm.duck
  const status = connection(farm, farm.current)
  const demo = farm.demo
  const pilot = farm.localPilot()
  const controlling = (demo || pilot) && (farm.owns || !!(farm.sid && d?.requester === farm.sid))
  const singing = demo && !!farm.chorusTargets.length
  const menu = useRef<HTMLButtonElement>(null)
  const scroll = useRef<HTMLElement>(null)
  const page = memory.page(demo, farm.current, tab)
  const waiting = !d?.online
  const hasContent = !p || tab === 'Device settings' || (tab === 'Logs' ? !!d : !waiting)
  const [exiting, exit] = useState(false)
  const show = useCallback(
    (visible: boolean) => {
      if (visible && (farm.demo || farm.localPilot())) {
        void farm.release()
        if (farm.chorusTargets.length) void farm.stopChorus()
      }
      setDrawer(visible)
    },
    [farm, setDrawer],
  )
  const changeMode = async () => {
    if (exiting) return
    if (demo || pilot) {
      exit(true)
      await Promise.all([farm.release(), farm.stopChorus()])
      if (farm.blocked.size) {
        exit(false)
        show(false)
        return
      }
    }
    switchMode()
  }
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el || !hasContent) return
    el.scrollTop = page.scroll
    const remember = () => {
      page.scroll = el.scrollTop
    }
    el.addEventListener('scroll', remember)
    return () => el.removeEventListener('scroll', remember)
  }, [page, hasContent])
  // WKWebView may resize its visual viewport before rotating the app frame.
  // Only the log content can grow to clear the keyboard. Padding the outer
  // flex item would push the tab bar offscreen during that transition.
  useEffect(() => {
    const viewport = window.visualViewport
    const el = scroll.current
    if (tab !== 'Logs' || !viewport || !el) return
    const resize = () => {
      const bottom = viewport.height + viewport.offsetTop
      const hidden = Math.max(0, el.getBoundingClientRect().bottom - bottom)
      el.style.setProperty('--keyboard-overlap', (viewport.scale === 1 ? hidden : 0) + 'px')
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      el.style.removeProperty('--keyboard-overlap')
    }
  }, [tab])
  const cancelConfirmation = useEffectEvent(() => {
    if (modal === 'take') open('')
  })
  useEffect(() => {
    if (!demo && !pilot) return
    if (waiting) return cancelConfirmation()
    const orientation = matchMedia('(orientation: landscape)')
    const release = () => {
      cancelConfirmation()
      void farm.release()
    }
    orientation.addEventListener('change', release)
    window.addEventListener('farm-suspend', cancelConfirmation)
    window.addEventListener('offline', cancelConfirmation)
    return () => {
      orientation.removeEventListener('change', release)
      window.removeEventListener('farm-suspend', cancelConfirmation)
      window.removeEventListener('offline', cancelConfirmation)
    }
  }, [demo, farm, waiting, pilot])
  const choose = (next: Tab) => {
    if (next === tab) scroll.current?.scrollTo({ top: 0 })
    else navigate(next)
  }
  const exportData = () => open('report')
  const title = tr(demo ? 'Simulated farm' : 'My farm')
  const content = () => {
    if (!p) return <Welcome demo={demo} open={open} switchMode={changeMode} />
    if (tab === 'Device settings') return <DeviceSettings farm={farm} open={open} />
    if (tab === 'Logs')
      return d ? (
        <Logs farm={farm} exportData={exportData} memory={page} />
      ) : (
        <p className="ios-empty-log">{tr('No events received on this device.')}</p>
      )
    if (!d?.online) return <Waiting farm={farm} show={() => show(true)} />
    if (tab === 'Health') return <Health farm={farm} upgrade={open} exportData={exportData} />
    if (!(demo && d.simulated) && !pilot) return <ReadOnly farm={farm} open={open} />
    return (
      <Cockpit
        farm={farm}
        navigationOpen={drawer}
        panel={open}
        modal={modal}
        toHealth={() => choose('Health')}
        ios
      />
    )
  }
  return (
    <>
      <div className="ios-frame" inert={drawer} aria-hidden={drawer || undefined}>
        <header className="ios-header">
          <Button
            ref={menu}
            aria-label={tr('Menu')}
            aria-controls="ios-drawer"
            aria-expanded={drawer}
            variant="icon"
            className="ios-menu"
            onClick={() => show(true)}
          >
            <Menu size={22} />
          </Button>
          {p ? (
            <button
              className="ios-selected"
              onClick={() => show(true)}
              aria-expanded={drawer}
              aria-controls="ios-drawer"
            >
              <span>
                {demo && <b>{tr('Simulated')}</b>}
                <strong>{p.name}</strong>
                <ChevronDown size={16} />
              </span>
              <span>
                <code>#{shortId(p.id)}</code>
                <span className={status === 'Online' ? 'connected' : ''}>{tr(status)}</span>
              </span>
              <span className="ios-sr">{tr('Switch duck')}</span>
            </button>
          ) : (
            <strong>{title}</strong>
          )}
          {pilot ? (
            farm.owns || farm.blocked.has(farm.current) ? (
              <Stop farm={farm} />
            ) : (
              <span className="ios-policy">{tr('Paired controller')}</span>
            )
          ) : demo ? (
            singing ? (
              <Button
                variant="stop"
                disabled={farm.stoppingChorus}
                onClick={() => void farm.stopChorus()}
              >
                <OctagonX />
                {tr('Stop all')}
              </Button>
            ) : d?.simulated && (controlling || d.mode || farm.blocked.has(farm.current)) ? (
              <Stop farm={farm} />
            ) : (
              p && (
                <button className="ios-text" disabled={exiting} onClick={changeMode}>
                  <LogOut size={16} />
                  {tr('Exit simulation')}
                </button>
              )
            )
          ) : (
            p && (
              <span className="ios-policy">
                <LockKeyhole size={13} />
                {tr('Read only')}
              </span>
            )
          )}
        </header>
        <main
          ref={scroll}
          className="ios-scroll"
          id="ios-page"
          role={p ? 'tabpanel' : undefined}
          aria-labelledby={p ? 'ios-tab-' + tabs.indexOf(tab) : undefined}
        >
          <div className="ios-body" key={farm.current + tab}>
            {p && (
              <div className="ios-heading">
                <h1>{tr(demo && tab === 'Control' ? 'Simulator' : tab)}</h1>
                {(tab === 'Health' || tab === 'Logs') && d && (
                  <button className="ios-text" onClick={exportData}>
                    <Share2 size={17} />
                    {tr('Export diagnostics')}
                  </button>
                )}
                {demo && tab === 'Control' && d && !waiting && (
                  <button className="ios-text" onClick={() => open('controller')}>
                    <Gamepad2 size={18} />
                    {tr('Gamepad guide')}
                  </button>
                )}
              </div>
            )}
            {children}
            {p && farm.info().storagePaused && <StorageRetry retry={() => farm.resumeStorage(p.id)} />}
            {content()}
            {p && tab !== 'Control' && <Feedback farm={farm} />}
          </div>
        </main>
        {p && <BottomTabs tab={tab} choose={choose} />}
        <span className="ios-sr" role="status">
          {p ? p.name + ' #' + shortId(p.id) + ' · ' + tr(tab) : title}
        </span>
      </div>
      <Drawer
        farm={farm}
        shown={drawer}
        opener={menu}
        show={show}
        open={open}
        switchMode={changeMode}
        select={select}
        canSwipe={!modal && !controlling && !singing}
      />
    </>
  )
}
