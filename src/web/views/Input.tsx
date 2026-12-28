import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Keyboard,
  Move,
  RotateCcw,
  ScanEye,
} from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useRef, useState } from 'react'
import { DEG, horizFov } from '../../core/geometry'
import { type Args, clamp, driveIntervalMs, zero } from '../../core/protocol'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'

type StickName = 'move' | 'look'
type Held = 'call' | 'play_dead' | 'roulade' | 'power_hold'
export function useDrive(farm: Farm, head: boolean, game = false, enabled = true) {
  const tr = useTranslation()
  const surface = useRef<HTMLDivElement>(null)
  const keys = useRef(new Map<string, string>())
  const sticks = useRef({ move: [0, 0], look: [0, 0] })
  const [render, setRender] = useState(0)
  const headMode = useRef(head)
  headMode.current = head
  const timer = useRef(0)
  const reset = useRef(0)
  const current = useRef<Args>(zero())
  const onsite = farm.localPilot()
  const active = enabled && farm.owns && farm.duck?.online && !farm.blocked.size
  const canCall = onsite && active
  const allowed = active && (!onsite || farm.duck?.motionReport?.policyEnabled === true)
  const clear = useCallback(() => {
    reset.current++
    clearInterval(timer.current)
    timer.current = 0
    keys.current.clear()
    sticks.current = { move: [0, 0], look: [0, 0] }
    if (farm.owns && Object.values(current.current).some(Boolean)) void farm.send('drive', zero())
    current.current = zero()
    setRender((v) => v + 1)
  }, [farm])
  const clearForLayout = useCallback(() => {
    // Resizing invalidates live stick positions, but must not interrupt
    // the finite zero-speed hold that lets V377 finish standing back up.
    if (current.current.value !== 'play_dead') clear()
  }, [clear])
  const update = (button?: Held) => {
    const independent = button === 'power_hold' || button === 'call'
    if (independent ? !canCall : !allowed) {
      clear()
      return
    }
    if (current.current.value && current.current.value !== 'head') return
    const held = new Set(keys.current.values())
    const key = (k: string) => (held.has(k) ? 1 : 0)
    const [x, y] = sticks.current.move,
      [h, v] = sticks.current.look
    const yaw = h + key('arrowright') - key('arrowleft'),
      pitch = v + key('arrowup') - key('arrowdown')
    const value: Args = button
      ? button === 'call'
        ? { value: button }
        : { value: button, confirm: true, enable: true }
      : onsite
        ? {
            x: clamp(x + key('d') - key('a')),
            y: clamp(y + key('w') - key('s')),
            turn: clamp(key('e') - key('q') + yaw),
            pitch: headMode.current ? clamp(pitch) : 0,
          }
        : {
            x: x + key('d') - key('a'),
            y: y + key('w') - key('s'),
            turn: !game ? key('e') - key('q') + (headMode.current ? 0 : yaw) : 0,
            yaw: headMode.current ? yaw : 0,
            pitch: headMode.current ? pitch : 0,
          }
    if (onsite && !button && headMode.current && Object.values(value).some(Boolean)) value.value = 'head'
    current.current = value
    setRender((v) => v + 1)
    void farm.send('drive', value)
    if (!Object.values(value).some(Boolean)) {
      clearInterval(timer.current)
      timer.current = 0
    } else if (!timer.current) {
      const started = performance.now()
      let confirmed = 0
      timer.current = window.setInterval(
        () => {
          // V377 play-dead needs zero-speed updates during the handoff to Walk.
          // Neither a held frame nor a delayed timer can start a new button edge.
          if (button === 'play_dead') {
            const active = farm.duck?.pilot?.input === 'play_dead'
            if (confirmed && !active) return clear()
            if (!confirmed && active) confirmed = performance.now()
          }
          if (
            (button === 'play_dead' &&
              (confirmed
                ? performance.now() - confirmed >= 5200
                : performance.now() - started >= 1100)) ||
            (button === 'power_hold' && performance.now() - started >= 2600)
          )
            return clear()
          if (
            farm.owns &&
            farm.duck?.online &&
            !document.hidden &&
            !farm.blocked.size &&
            (!onsite ||
              (farm.localPilot() &&
                (button === 'power_hold'
                  ? farm.duck.motionReport?.policyEnabled === false
                  : farm.duck.motionReport?.homed &&
                    (button === 'call' || farm.duck.motionReport.policyEnabled))))
          )
            void farm.send(
              'drive',
              button && button !== 'call' ? { ...current.current, enable: false } : current.current,
            )
          else clear()
        },
        onsite && !button ? 50 : driveIntervalMs,
      )
    }
  }
  const duck = farm.current
  useEffect(() => {
    clear()
    const hidden = () => {
      if (document.hidden) clear() // Farm handles the page-level stop for all ducks.
    }
    const blur = () => {
      clear()
      void farm.release(duck)
    }
    window.addEventListener('blur', blur)
    window.addEventListener('farm-suspend', clear)
    window.addEventListener('farm-resume', clear)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('blur', blur)
      window.removeEventListener('farm-suspend', clear)
      window.removeEventListener('farm-resume', clear)
      document.removeEventListener('visibilitychange', hidden)
      clear()
    }
  }, [clear, duck, farm])
  useEffect(() => {
    if (current.current.value === 'call' || current.current.value === 'power_hold' ? !canCall : !allowed)
      clear()
  }, [allowed, canCall, clear])
  const keyboard = (e: KeyboardEvent, down: boolean) => {
    if (e.target !== e.currentTarget || !allowed) return
    // A modifier pressed after a driving key can change its reported character.
    // Always release the matching physical key before filtering shortcuts.
    const key = e.key.toLowerCase()
    const physical = e.code || key
    if (!down) {
      if (keys.current.delete(physical)) {
        e.preventDefault()
        update()
      }
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
    if (key === ' ' || key === 'escape') {
      e.preventDefault()
      clear()
      void farm.send('stop')
      return
    }
    if (
      ![
        'arrowup',
        'arrowdown',
        'arrowleft',
        'arrowright',
        ...(game ? [] : ['a', 's', 'd', 'w', 'q', 'e']),
      ].includes(key)
    )
      return
    e.preventDefault()
    keys.current.set(physical, key)
    update()
  }
  const bind = {
    ref: surface,
    tabIndex: 0,
    role: 'group',
    'aria-label': tr(game ? 'Aim with arrow keys' : 'Driving area. Focus to enable keyboard controls.'),
    onKeyDown: (e: KeyboardEvent) => keyboard(e, true),
    onKeyUp: (e: KeyboardEvent) => keyboard(e, false),
    onBlur: (e: React.FocusEvent) => {
      if (e.target === surface.current) clear()
    },
    onPointerDown: (e: PointerEvent) => {
      if (e.target === e.currentTarget) surface.current?.focus({ preventScroll: true })
    },
  }
  const aim = (x: number, y: number) => {
    if (!allowed || !farm.duck) return
    const p = farm.duck.pose
    const k = 2 * Math.tan((horizFov * DEG) / 2)
    void farm.send('aim', {
      yaw: p.yaw + Math.atan(x * k) / DEG,
      pitch: p.pitch - Math.atan((y * k * 9) / 16) / DEG,
    })
  }
  return {
    clear,
    clearForLayout,
    reset,
    bind,
    aim,
    render,
    allowed,
    input: current.current,
    originalDrive: onsite && !head && farm.duck?.pilot?.originalDrive === true,
    held: () => !!timer.current,
    canCall,
    calling: current.current.value === 'call',
    hold: (button: Held) => {
      if (canCall && !timer.current) update(button)
    },
    focus: () => surface.current?.focus({ preventScroll: true }),
    stick: (kind: StickName, x: number, y: number) => {
      sticks.current[kind] = [x, y]
      update()
    },
    coords: (kind: StickName) => sticks.current[kind],
  }
}
export type Drive = ReturnType<typeof useDrive>
export function Joystick({ drive, name, label }: { drive: Drive; name: StickName; label: string }) {
  const tr = useTranslation()
  const pointer = useRef(-1)
  const press = useRef(-1)
  const [x, y] = drive.coords(name)
  useEffect(() => {
    if (!drive.allowed) pointer.current = -1
  }, [drive.allowed])
  const center = (e: PointerEvent) => {
    if (e.pointerId !== pointer.current) return
    pointer.current = -1
    if (press.current === drive.reset.current) drive.stick(name, 0, 0)
  }
  const move = (e: PointerEvent<HTMLFieldSetElement>) => {
    if (e.pointerId !== pointer.current || !drive.allowed || press.current !== drive.reset.current) return
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) {
      center(e)
      return
    }
    const r = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width - 0.5,
      y = (e.clientY - r.top) / r.height - 0.5
    if (drive.originalDrive) {
      // V377 treats each axis independently, with half the pad width as full travel.
      // A captured drag past the ring stays at full travel. Crossing the
      // window boundary or losing capture still requires a fresh press.
      if (
        e.clientX < 0 ||
        e.clientY < 0 ||
        e.clientX >= window.innerWidth ||
        e.clientY >= window.innerHeight
      )
        return center(e)
      const axis = (v: number) => (Math.abs(v) < 0.05 ? 0 : clamp(2 * v))
      drive.stick(name, axis(x), axis(-y))
      return
    }
    if (Math.hypot(x, y) > 0.63) {
      center(e)
      return
    }
    const n = Math.max(0.31, Math.hypot(x, y))
    drive.stick(name, Math.abs(x) < 0.04 ? 0 : x / n, Math.abs(y) < 0.04 ? 0 : -y / n)
  }
  return (
    <div className="stick-unit">
      <fieldset
        className={'stick ' + (!drive.allowed ? 'inactive' : '')}
        data-stick={name}
        aria-label={tr('{label} joystick', { label })}
        onPointerDown={(e) => {
          if (
            !drive.allowed ||
            (drive.input.value && drive.input.value !== 'head') ||
            pointer.current !== -1 ||
            e.button !== 0
          )
            return
          e.preventDefault()
          if (document.activeElement === drive.bind.ref.current) drive.bind.ref.current?.blur()
          pointer.current = e.pointerId
          press.current = drive.reset.current
          e.currentTarget.setPointerCapture(e.pointerId)
          move(e)
        }}
        onPointerMove={move}
        onPointerUp={center}
        onPointerLeave={center}
        onPointerCancel={center}
        onLostPointerCapture={center}
      >
        <i style={{ transform: 'translate(' + x * 78 + '%,' + -y * 78 + '%)' }}>
          {name === 'move' ? <Move /> : <ScanEye />}
        </i>
        <ChevronUp />
        <ChevronRight />
        <ChevronDown />
        <ChevronLeft />
      </fieldset>
      <span>{label}</span>
    </div>
  )
}
export function AimPad({ farm, drive }: { farm: Farm; drive: Drive }) {
  const tr = useTranslation()
  const nudge = (x: number, y: number) => {
    const pose = farm.duck?.pose
    if (!pose) return
    void farm.send('aim', {
      yaw: clamp(pose.yaw + 5 * x, -72, 72),
      pitch: clamp(pose.pitch + 4 * y, -44, 34),
    })
  }
  return (
    <div className="aim-pad">
      {(
        [
          ['left', ChevronLeft, -1, 0],
          ['up', ChevronUp, 0, 1],
          ['down', ChevronDown, 0, -1],
          ['right', ChevronRight, 1, 0],
        ] as const
      ).map(([name, Icon, x, y]) => (
        <button
          key={name}
          disabled={!drive.allowed}
          onClick={() => nudge(x, y)}
          aria-label={tr('Look ' + name)}
        >
          <Icon />
        </button>
      ))}
      <button
        disabled={!drive.allowed}
        title={tr('Center the head')}
        aria-label={tr('Center head')}
        onClick={() => {
          drive.clear()
          void farm.send('center')
        }}
      >
        <RotateCcw />
      </button>
    </div>
  )
}
export function KeyboardHint({ drive }: { drive: Drive }) {
  const tr = useTranslation()
  return (
    <button className="keyboard" onClick={drive.focus}>
      <Keyboard size={17} /> {tr('Focus to drive')} <kbd>WASD</kbd> <kbd>Q E</kbd> <kbd>↑↓←→</kbd>
    </button>
  )
}
