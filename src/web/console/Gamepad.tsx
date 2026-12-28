import { Button, buttonVariants } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleHelp,
  RotateCcw,
  TriangleAlert,
} from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import { Dialog, Stop } from '../ui'
import { AimPad, type Drive, Joystick, KeyboardHint } from '../views/Input'
import { sound } from './Activities'

type Common = {
  farm: Farm
  drive: Drive
  head: boolean
  changeHead: (head: boolean) => void
}

function preventRepeat(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.repeat) event.preventDefault()
}

// A cancellation, lost capture or key blur is never interpreted as a tap.
function HoldButton({
  className,
  disabled,
  active,
  label,
  press,
  release,
  children,
}: {
  className: string
  disabled: boolean
  active: boolean
  label: string
  press: () => void
  release: () => void
  children: ReactNode
}) {
  const pointer = useRef<number | 'key' | null>(null)
  const end = (id: number | 'key' | null = pointer.current) => {
    if (id === null || pointer.current !== id) return
    pointer.current = null
    release()
  }
  useEffect(() => {
    if (!active) pointer.current = null
  }, [active])
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      aria-pressed={active}
      aria-label={label}
      title={label}
      onPointerDown={(e) => {
        if (e.button !== 0 || pointer.current !== null) return
        e.preventDefault()
        pointer.current = e.pointerId
        e.currentTarget.setPointerCapture(e.pointerId)
        press()
      }}
      onPointerUp={(e) => end(e.pointerId)}
      onPointerCancel={(e) => end(e.pointerId)}
      onLostPointerCapture={(e) => end(e.pointerId)}
      onPointerMove={(e) => {
        if (pointer.current !== e.pointerId) return
        const r = e.currentTarget.getBoundingClientRect()
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom ||
          (e.pointerType === 'mouse' && !(e.buttons & 1))
        )
          end(e.pointerId)
      }}
      onKeyDown={(e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return
        e.preventDefault()
        if (e.repeat || pointer.current !== null) return
        pointer.current = 'key'
        press()
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') end('key')
      }}
      onBlur={() => end()}
    >
      {children}
    </button>
  )
}

function ConfirmAction({
  farm,
  drive,
  close,
  play,
}: {
  farm: Farm
  drive: Drive
  close: () => void
  play: boolean
}) {
  const tr = useTranslation()
  const [supported, check] = useState(false)
  const [sending, send] = useState(false)
  const held = drive.input.value === 'power_hold'
  const d = farm.activeDuck
  const enabled =
    supported &&
    !sending &&
    drive.canCall &&
    d.pilot?.padSkills?.includes(play ? 'play_dead' : 'power_hold')
  function dismiss() {
    drive.clear()
    close()
  }
  return (
    <Dialog title={tr(play ? 'Play dead' : 'Torque or power')} close={dismiss}>
      <div className="callout risk">
        <TriangleAlert />
        {tr(
          play
            ? 'Keep the duck supported throughout the 5-second action. Interruptions or a lost connection can release torque.'
            : 'Loss of support. Hold the duck securely and stop every activity before disabling torque.',
        )}
      </div>
      {!play && (
        <p>
          {tr(
            'Shutdown also turns off ZERO and disconnects Farm. Keep holding the duck until it is safe.',
          )}
        </p>
      )}
      <Label checkbox>
        <Input
          type="checkbox"
          checked={supported}
          disabled={held || sending}
          onChange={(e) => check(e.target.checked)}
        />
        {tr('I am beside')} {farm.selected?.name} {tr('and holding it securely.')}
      </Label>
      {play ? (
        <Button
          type="button"
          variant="destructive"
          disabled={!enabled || !!d.pilot?.input}
          onClick={() => {
            close()
            drive.hold('play_dead')
          }}
        >
          {tr('Confirm play dead')}
        </Button>
      ) : (
        <>
          <Button
            type="button"
            variant="destructive"
            disabled={!enabled || held || !!d.pilot?.input}
            onClick={async () => {
              send(true)
              await farm.send('action', { value: 'torque_off', confirm: true })
              dismiss()
            }}
          >
            {tr('Confirm torque off')}
          </Button>
          <HoldButton
            className={buttonVariants({ variant: 'destructive', className: 'power-hold' })}
            label={tr('Hold 2 seconds to shut down ZERO')}
            disabled={!enabled}
            active={held}
            press={() => drive.hold('power_hold')}
            release={drive.clear}
          >
            {tr('Hold 2 seconds to shut down ZERO')}
          </HoldButton>
        </>
      )}
      <Stop farm={farm} before={dismiss} />
    </Dialog>
  )
}

export function Gamepad({
  farm,
  drive,
  head,
  changeHead,
  action,
  next,
  locked,
  relax,
}: Common & {
  action: string
  next: () => void
  locked: boolean
  relax?: () => void
}) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const sim = d.simulated
  const demo = sim && farm.demo
  const pilot = d.pilot
  const leftKick = demo || (farm.localPilot() && pilot?.leftKick === true)
  const [confirm, setConfirm] = useState<'power' | 'play' | ''>('')
  const [repeat, setRepeat] = useState<'Chirp' | 'Forward roll' | ''>('')
  const holding = sim ? repeat : drive.input.value
  const busy = !!pilot?.input || drive.held() || !!repeat || !!d.action
  const blocked = locked || busy
  const skill = (op: string) =>
    demo
      ? d.walk || (op === 'sit_toggle' && d.sitting)
      : !sim && pilot?.gamepad === true && pilot.padSkills?.includes(op)
  const canCall = sim ? drive.allowed : drive.canCall
  const actionKey = (value: string) => {
    if (blocked || drive.held()) return
    drive.clear()
    if (sim && value === 'Chirp') sound(farm, true)
    void farm.send('action', sim || value === 'Chirp' ? { value } : { value, confirm: true })
  }
  const bumper = (key: 'LB' | 'RB') => {
    const label = key === 'LB' ? 'Kick left' : 'Kick right'
    const op = key === 'LB' ? 'kick_left' : 'kick_right'
    const title = key + ' ' + tr(label)
    return (
      <button
        className={'pilot-key bumper ' + key.toLowerCase()}
        type="button"
        title={title}
        aria-label={title}
        disabled={blocked || !skill(op)}
        onKeyDown={preventRepeat}
        onClick={() => actionKey(sim ? label : op)}
      >
        <kbd>{key}</kbd>
      </button>
    )
  }
  const center = () => {
    setRepeat('')
    drive.clear()
  }
  const canSelect = demo
    ? !d.owner && d.torque && !d.mode && !d.action && !d.choir
    : !blocked && skill('torque_off') && drive.canCall
  useEffect(() => {
    if (!farm.owns || locked) {
      setConfirm('')
      setRepeat('')
    }
  }, [farm.owns, locked])
  useEffect(() => {
    if (!repeat || !sim || !farm.owns || locked) return
    const stop = () => setRepeat('')
    // Repeat only inside the simulator, after each gesture has finished.
    const timer = window.setInterval(
      () => {
        if (
          document.hidden ||
          !farm.owns ||
          farm.current !== d.id ||
          !farm.activeDuck.simulated ||
          farm.blocked.size
        )
          return stop()
        if (!farm.activeDuck.action) void farm.send('action', { value: repeat })
      },
      repeat === 'Chirp' ? 550 : 1050,
    )
    window.addEventListener('blur', stop)
    window.addEventListener('farm-suspend', stop)
    return () => {
      clearInterval(timer)
      window.removeEventListener('blur', stop)
      window.removeEventListener('farm-suspend', stop)
    }
  }, [repeat, sim, locked, farm, farm.owns, d.id])
  const trigger = holding === (sim ? 'Chirp' : 'call')
  const roll = holding === (sim ? 'Forward roll' : 'roulade')
  const left = tr(head && !sim ? 'Head yaw / pitch' : 'Move')
  const right = tr(head ? (sim ? 'Head' : 'Roll / neck') : 'Turn')
  const mode = tr(head ? 'Switch to walking' : 'Switch to head')
  return (
    <>
      <div className="pilot-face">
        <svg className="pad-shell" viewBox="0 0 620 300" preserveAspectRatio="none" aria-hidden="true">
          <title>Microduck</title>
          <path
            className="pad-depth"
            d="M144 39H476Q544 32 569 82C590 121 616 229 609 261Q605 293 565 296C527 300 500 247 461 241Q420 296 370 245H250Q200 296 159 241C120 247 93 300 55 296Q15 293 11 261C4 229 30 121 51 82Q76 32 144 39Z"
          />
          <path
            className="pad-body"
            d="M144 30Q310 43 476 30Q544 24 569 74C590 113 616 221 609 253Q605 285 565 288C527 292 500 239 461 233Q420 288 370 237H250Q200 288 159 233C120 239 93 292 55 288Q15 285 11 253C4 221 30 113 51 74Q76 24 144 30Z"
          />
          <path fill="var(--yellow)" d="M18 216 100 241 82 262 15 242Z" />
          <path fill="var(--cyan)" d="m602 216-82 25 18 21 67-20Z" />
          <path
            className="pad-trim"
            d="M15 211 99 237M15 249 79 268M605 211 521 237M605 249 541 268M149 45Q310 58 471 45"
          />
        </svg>
        <div className="pad-shoulders">
          <HoldButton
            className="pilot-key trigger"
            label={'LT ' + tr('Hold to call')}
            disabled={!canCall || locked || (!trigger && busy)}
            active={trigger}
            press={() => {
              if (sim) {
                actionKey('Chirp')
                setRepeat('Chirp')
              } else drive.hold('call')
            }}
            release={center}
          >
            <kbd>LT</kbd> <span>{tr('Hold to call')}</span>
          </HoldButton>
          {leftKick && bumper('LB')}
          <div className="pad-brand" aria-hidden="true">
            MICRO<span>DUCK</span>
          </div>
          {bumper('RB')}
          <button
            className="pilot-key trigger short"
            type="button"
            title={'RT ' + tr('Short call')}
            aria-label={'RT ' + tr('Short call')}
            onKeyDown={preventRepeat}
            disabled={!canCall || blocked}
            onClick={() => actionKey('Chirp')}
          >
            <kbd>RT</kbd> <span>{tr('Short call')}</span>
          </button>
        </div>
        <div className="pad-center">
          <button
            type="button"
            className="pilot-key select"
            onKeyDown={preventRepeat}
            disabled={!canSelect}
            aria-label={'Select ' + tr(demo ? 'Torque off' : 'Torque or power')}
            title={tr(demo ? 'Torque off' : 'Torque or power')}
            onClick={() => {
              center()
              if (demo) relax?.()
              else setConfirm('power')
            }}
          >
            <kbd>Select</kbd> <small>{tr(demo ? 'Torque off' : 'Torque or power')}</small>
          </button>
          <button
            type="button"
            className="pilot-key start"
            disabled={blocked}
            onKeyDown={preventRepeat}
            onClick={(e) => {
              if (e.detail <= 1) next()
            }}
            aria-label={'Start ' + tr(action)}
            title={tr(action)}
          >
            <kbd>Start</kbd> <small>{tr(action)}</small>
          </button>
        </div>
        <button
          type="button"
          className="pilot-key center"
          disabled={!farm.owns}
          onClick={center}
          title={tr('Center sticks')}
          aria-label={tr('Center sticks')}
        >
          <RotateCcw size={18} />
          <span>{tr('Center sticks')}</span>
        </button>
        <div className="pad-dpad">
          <button
            type="button"
            className="up"
            disabled
            title={tr('Physical gamepad')}
            aria-label={'↑ · ' + tr('Physical gamepad')}
          >
            <ChevronUp />
          </button>
          <button
            type="button"
            className="left"
            onKeyDown={preventRepeat}
            disabled={blocked || !skill('play_dead')}
            title={tr('Play dead')}
            aria-label={'← · ' + tr('Play dead')}
            onClick={() => {
              if (sim) actionKey('Play dead')
              else setConfirm('play')
            }}
          >
            <ChevronLeft />
          </button>
          <button type="button" className="right" disabled aria-label="→">
            <ChevronRight />
          </button>
          <button
            type="button"
            className="down"
            onKeyDown={preventRepeat}
            disabled={blocked || !skill('sit_toggle')}
            title={tr('Sit / stand')}
            aria-label={'↓ · ' + tr('Sit / stand')}
            onClick={() => actionKey(sim ? (d.sitting ? 'Stand' : 'Sit') : 'sit_toggle')}
          >
            <ChevronDown />
          </button>
        </div>
        <div className="pad-buttons">
          <button
            type="button"
            className="up"
            onKeyDown={preventRepeat}
            disabled={!drive.allowed || busy || (!sim && locked)}
            title={mode}
            aria-label={'Y · ' + mode}
            aria-pressed={head}
            onClick={() => {
              center()
              changeHead(!head)
            }}
          >
            Y
          </button>
          <HoldButton
            className="left"
            label={'X · ' + tr('Forward roll')}
            active={roll}
            disabled={locked || (!roll && (busy || !skill('roulade')))}
            press={() => {
              if (sim) {
                actionKey('Forward roll')
                setRepeat('Forward roll')
              } else drive.hold('roulade')
            }}
            release={center}
          >
            X
          </HoldButton>
          <button
            type="button"
            className="right"
            disabled
            title={tr('Physical gamepad')}
            aria-label={'B · ' + tr('Physical gamepad')}
          >
            B
          </button>
          <button
            type="button"
            className="down"
            onKeyDown={preventRepeat}
            disabled={blocked || !skill('ground_pick')}
            title={tr('Ground pick')}
            aria-label={'A · ' + tr('Ground pick')}
            onClick={() => actionKey(sim ? 'Ground pick' : 'ground_pick')}
          >
            A
          </button>
        </div>
        <Joystick drive={drive} name="move" label={left} />
        <Joystick drive={drive} name="look" label={right} />
      </div>
      <div className="pad-legend">
        <span className="pad-next">
          <kbd>Start</kbd>
          {tr(action)}
        </span>
        {leftKick && (
          <span>
            <kbd>LB</kbd>
            {tr('Kick left')}
          </span>
        )}
        <span>
          <kbd>RB</kbd>
          {tr('Kick right')}
        </span>
        <span>
          <kbd>Y</kbd>
          {mode}
        </span>
        <span>
          <kbd>A</kbd>
          {tr('Ground pick')}
        </span>
        <span>
          <kbd>X</kbd>
          {tr('Forward roll')}
        </span>
        <span>
          <kbd>↓</kbd>
          {tr('Sit / stand')}
        </span>
        <span>
          <kbd>←</kbd>
          {tr('Play dead')}
        </span>
      </div>
      {confirm && !sim && farm.owns && (
        <ConfirmAction play={confirm === 'play'} farm={farm} drive={drive} close={() => setConfirm('')} />
      )}
    </>
  )
}

export function PadInfo({
  simulated,
  legacy,
  leftKick,
}: {
  simulated?: boolean
  legacy?: boolean
  leftKick?: boolean
}) {
  const tr = useTranslation()
  return (
    <details className="pad-info">
      <summary>
        <CircleHelp size={15} />
        {tr('Other gamepad buttons')}
      </summary>
      <p>
        {tr(
          simulated || leftKick
            ? 'LT holds a call. RT chirps. LB kicks left and RB kicks right. Hold X for repeated rolls. Release a stick to center it.'
            : 'LT holds a call. RT chirps. RB kicks right. Hold X for repeated rolls. Release a stick to center it.',
        )}
      </p>
      <p>{tr('B, Home, double Y, roller mode and stick clicks are physical-only or unbound in V377.')}</p>
      {!simulated && (
        <p>
          {tr(
            legacy
              ? 'Upgrade Bridge to use action buttons and Select.'
              : 'Actions require HOME, walking and current model feedback. Disable walking before Select. Confirm support before torque release or shutdown.',
          )}
        </p>
      )}
    </details>
  )
}

export function SimulatorPad({ farm, drive, head, changeHead, relax }: Common & { relax: () => void }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const home = !d.home || !d.torque || d.sitting
  return (
    <section className="pilot-pad sim-pad" aria-label={tr('Virtual gamepad')}>
      <Gamepad
        farm={farm}
        drive={drive}
        head={head}
        changeHead={changeHead}
        relax={relax}
        locked={!drive.allowed || !farm.demo || !!d.mode}
        action={home ? 'Return HOME' : d.walk ? 'Disable walking' : 'Enable walking'}
        next={() => {
          drive.clear()
          if (home) void farm.send('action', { value: 'HOME' })
          else void farm.send('walk', { enable: !d.walk })
        }}
      />
      <div className="sim-keys">
        <KeyboardHint drive={drive} />
        {head && <AimPad farm={farm} drive={drive} />}
        <PadInfo simulated />
      </div>
    </section>
  )
}
