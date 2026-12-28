import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Gamepad2,
  LogOut,
  Plus,
  Settings2,
  TriangleAlert,
  X,
} from 'lucide-react'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { shortId } from '../../../core/protocol'
import type { Farm } from '../../farm'
import { useTranslation } from '../../i18n'
import { Portrait } from '../../ui'
import type { Switch } from '../Cockpit'
import { DocsLink } from '../DocsLink'
import { completesSwipe } from './navigation'

export function connection(farm: Farm, id: string) {
  const duck = farm.ducks.get(id)
  if (!duck) {
    const info = farm.info(id)
    return info.storagePaused || info.failure ? 'Offline' : 'Connecting'
  }
  return !duck.online ? 'Offline' : farm.age(id) > 1000 ? 'Data expired' : 'Online'
}

type Props = {
  farm: Farm
  shown: boolean
  show: (value: boolean) => void
  opener: RefObject<HTMLButtonElement | null>
  select: (id: string) => void
  open: Switch
  switchMode: () => void
  canSwipe: boolean
}

// In an iPad floating window, the system can cancel pulls in the first
// 32 points. Listen a little farther in without covering the controls.
function canPullFromPage(target: Element, x: number) {
  if (target.closest('.ios-edge')) return true
  const windowed = screen.width > innerWidth || screen.height > innerHeight
  return (
    windowed &&
    x <= 64 &&
    !!target.closest('.ios-scroll') &&
    !target.closest('dialog, .view, .stick, table, input, textarea, select, [contenteditable]')
  )
}

function usePull(
  ref: RefObject<HTMLDivElement | null>,
  shown: boolean,
  show: Props['show'],
  enabled: boolean,
) {
  useLayoutEffect(() => {
    const layer = ref.current
    const panel = layer?.querySelector('aside')
    const host = layer?.parentElement
    if (!layer || !panel || !host || !enabled) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    let drag:
      | {
          id: number
          touch: boolean
          start: number
          x: number
          y: number
          width: number
          travel: number
          active: boolean
        }
      | undefined
    let suppressClick = false
    const reset = () => {
      drag = undefined
      layer.classList.remove('pulling')
      host.style.removeProperty('--pull')
    }
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return
      suppressClick = false
      if (!(e.target instanceof Element)) return
      if (shown ? !layer.contains(e.target) : !canPullFromPage(e.target, e.clientX)) return
      drag = {
        id: e.pointerId,
        touch: e.pointerType === 'touch',
        start: performance.now(),
        x: e.clientX,
        y: e.clientY,
        width: panel.offsetWidth,
        travel: 0,
        active: false,
      }
    }
    const move = (e: PointerEvent) => {
      if (drag?.id !== e.pointerId) return
      const travel = (e.clientX - drag.x) * (shown ? -1 : 1)
      if (!drag.active) {
        const dy = Math.abs(e.clientY - drag.y)
        if (Math.max(Math.abs(travel), dy) < 8) return
        if (travel < dy * 1.5) return reset()
        drag.active = true
        // Keep implicit touch capture. For a trackpad, leave normal clicks
        // alone until the pointer is clearly dragging horizontally.
        if (!drag.touch) layer.setPointerCapture(e.pointerId)
        layer.classList.add('pulling')
      }
      drag.travel = Math.max(0, Math.min(travel, drag.width))
      const progress = drag.travel / drag.width
      if (!reduce.matches) host.style.setProperty('--pull', String(shown ? 1 - progress : progress))
    }
    const finish = () => {
      if (!drag) return
      suppressClick = drag.active
      const complete =
        drag.active && completesSwipe(drag.travel, drag.width, performance.now() - drag.start)
      reset()
      if (complete) show(!shown)
    }
    // WKWebView can end the gesture outside the overlay after dismissing
    // the keyboard. Whichever end event arrives first settles the drawer.
    const up = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) finish()
    }
    const lift = (e: TouchEvent) => {
      if (drag?.touch && !e.touches.length) finish()
    }
    const cancel = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) reset()
    }
    const click = (e: MouseEvent) => {
      if (suppressClick && e.detail) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    host.addEventListener('pointerdown', down, true)
    host.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('touchend', lift, true)
    window.addEventListener('touchcancel', reset, true)
    window.addEventListener('blur', reset)
    host.addEventListener('click', click, true)
    window.addEventListener('resize', reset)
    window.addEventListener('farm-suspend', reset)
    return () => {
      reset()
      host.removeEventListener('pointerdown', down, true)
      host.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('touchend', lift, true)
      window.removeEventListener('touchcancel', reset, true)
      window.removeEventListener('blur', reset)
      host.removeEventListener('click', click, true)
      window.removeEventListener('resize', reset)
      window.removeEventListener('farm-suspend', reset)
    }
  }, [ref, shown, show, enabled])
}

export function Drawer({ farm, shown, show, opener, select, open, switchMode, canSwipe }: Props) {
  const tr = useTranslation()
  const layer = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const last = useRef<HTMLButtonElement>(null)
  const title = tr(farm.demo ? 'Simulated farm' : 'My farm')
  usePull(layer, shown, show, shown || canSwipe)
  useLayoutEffect(() => {
    if (!shown) return
    const previous = opener.current
    close.current?.focus({ preventScroll: true })
    const selected = layer.current?.querySelector('.ios-ducks [aria-pressed=true]')
    selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    function keyboard(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        show(false)
      } else if (e.key === 'Tab') {
        const from = e.shiftKey ? close.current : last.current
        if (document.activeElement !== from) return
        e.preventDefault()
        const to = e.shiftKey ? last.current : close.current
        to?.focus()
      }
    }
    document.addEventListener('keydown', keyboard)
    return () => {
      document.removeEventListener('keydown', keyboard)
      queueMicrotask(() => {
        if (!document.querySelector('dialog[open]')) previous?.focus({ preventScroll: true })
      })
    }
  }, [shown, show, opener])
  const online = farm.profiles.filter((p) => farm.ducks.get(p.id)?.online).length
  return (
    <div ref={layer} className={'ios-overlay' + (shown ? ' visible' : '')}>
      {canSwipe && !shown && <div className="ios-edge" aria-hidden="true" />}
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className="ios-shade"
        onClick={() => show(false)}
      />
      <aside id="ios-drawer" aria-label={title} inert={!shown} aria-hidden={!shown || undefined}>
        <header>
          <img src="/favicon.svg" width="36" height="31" alt="" />
          <div>
            <h2>{title}</h2>
            <small>
              {farm.profiles.length === 1
                ? tr('1 duck · {online} online', { online })
                : tr('{total} ducks · {online} online', { total: farm.profiles.length, online })}
            </small>
          </div>
          <button
            ref={close}
            className="icon"
            aria-label={tr('Close sidebar')}
            onClick={() => show(false)}
          >
            <X />
          </button>
        </header>
        <button className="button primary" onClick={() => open('add')}>
          <Plus />
          {tr(farm.demo ? 'Add simulated duck' : 'Add duck')}
        </button>
        <div className="ios-ducks">
          <h3>{tr('Duck list')}</h3>
          {farm.profiles.map((p) => {
            const current = p.id === farm.current
            const status = connection(farm, p.id)
            const issue = farm.blocked.has(p.id) || farm.ducks.get(p.id)?.fault
            return (
              <button
                key={p.id}
                data-duck={p.skin}
                aria-pressed={current}
                onClick={() => (current ? show(false) : select(p.id))}
              >
                <span className={'ios-avatar skin-' + p.skin}>
                  <Portrait skin={p.skin} />
                </span>
                <span className="ios-duck-data">
                  <strong>{p.name}</strong>
                  <span>
                    <code>#{shortId(p.id)}</code>
                    <span className={status === 'Online' ? 'connected' : ''}>{tr(status)}</span>
                  </span>
                </span>
                {issue && (
                  <TriangleAlert className="ios-alert-icon" size={17} aria-label={tr('Warning')} />
                )}
                {current && (
                  <span className="ios-current">
                    <Check size={16} />
                    {tr('Current')}
                  </span>
                )}
              </button>
            )
          })}
          {!farm.profiles.length && <p>{tr('Add a duck to see it here.')}</p>}
        </div>
        <footer>
          <DocsLink section="" opened={() => show(false)}>
            <BookOpen />
            {tr('Docs')}
            <ArrowUpRight />
          </DocsLink>
          <button onClick={switchMode}>
            {farm.demo ? <LogOut /> : <Gamepad2 />}
            {tr(farm.demo ? 'Exit simulation' : 'Simulation controls')}
            <ChevronRight />
          </button>
          <button ref={last} onClick={() => open('settings')}>
            <Settings2 />
            {tr('App settings')}
            <ChevronRight />
          </button>
          <small>{tr(farm.demo ? 'Isolated simulator' : 'Lists stay on this device.')}</small>
        </footer>
      </aside>
    </div>
  )
}
