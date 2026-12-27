import './onsite.css'
import { CircleHelp, ClipboardCopy, Clock3, Gamepad2, Keyboard, RotateCcw, Volume2 } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { type Duck, type MotionReport, readMotion } from '../../core/protocol'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import type { Translate } from '../locale'
import { type Drive, Joystick } from '../views/Input'
import { voltage } from './Health'

const inputBlocked = 'Release other inputs and select walking mode in the original console.'

// On a fresh V377 boot the Zero's webpad may have no reported mode yet.
// Never suggest opening another controller while an input may be active.
function needsWebpad(d: Duck, m: MotionReport | null) {
  return (
    d.pilot?.blocked === inputBlocked &&
    !d.owner &&
    m?.input === '' &&
    m.controlled === false &&
    m.gamepad === false &&
    m.active === 'none'
  )
}

// 0.2.x reports the first block only. Explain its combined supply warning
// using the same snapshot, without changing the Bridge's control decision.
export function pilotBlockText(d: Duck, m: MotionReport | null, tr: Translate) {
  const block = d.pilot?.blocked
  if (!m) return tr(block || 'Waiting for feedback')
  const reasons: string[] = []
  if (
    block === 'Check servo temperature and voltage on site.' &&
    (d.bridge === '0.2.0' || d.bridge === '0.2.1')
  ) {
    const { volts, hottest } = d
    if (volts == null || !Number.isFinite(volts)) reasons.push(tr('Voltage reading unavailable.'))
    else if (volts < 7 || volts > 8.5)
      reasons.push(tr('Voltage {value}. Farm requires 7.0–8.5 V for control.', { value: voltage(volts) }))
    if (hottest == null || !Number.isFinite(hottest)) reasons.push(tr('Servo temperature unavailable.'))
    else if (hottest >= 60)
      reasons.push(
        tr('Peak servo temperature {value} °C. Farm requires below 60 °C.', { value: hottest }),
      )
    if (!reasons.length) reasons.push(tr(block))
  } else if (block === inputBlocked) {
    if (!m.gamepad)
      reasons.push(
        tr(
          needsWebpad(d, m)
            ? 'Joystick mode unknown. Open the original web console (8091) in a browser. Control is the default tab. Leave the sticks centered and do not press Start.'
            : block,
        ),
      )
  } else if (block) reasons.push(tr(block))
  if (m.gamepad) reasons.push(tr('Physical gamepad connected. Disconnect it before requesting control.'))
  return reasons.join(' ')
}

function ConsoleAddress({ url }: { url: string }) {
  const tr = useTranslation()
  const address = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setResult('Copied')
    } catch {
      address.current?.focus()
      address.current?.select()
      setResult('Press ⌘C to copy the address.')
    }
  }
  return (
    <div className="pilot-address">
      <input
        readOnly
        ref={address}
        aria-label={tr('Original web console address')}
        onFocus={(event) => event.currentTarget.select()}
        value={url}
      />
      <button type="button" className="pilot-key" onClick={copy}>
        <ClipboardCopy size={16} /> {tr('Copy address')}
      </button>
      <span role="status">{result && tr(result)}</span>
    </div>
  )
}

function preventRepeat(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.repeat) event.preventDefault()
}

export function OnsitePad({
  farm,
  drive,
  head,
  changeHead,
  blockText,
}: {
  farm: Farm
  drive: Drive
  head: boolean
  changeHead: (v: boolean) => void
  blockText: string
}) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const pilot = d.pilot
  const m = readMotion(d, farm.age())
  const consoleUrl = needsWebpad(d, m) && !farm.blocked.size && farm.info().consoleUrl
  const [sending, send] = useState(false)
  const [focused, focus] = useState(false)
  const trigger = useRef<number>(-1)
  const blocked = !!pilot?.blocked || !m || !farm.owns || farm.releasing || !!farm.blocked.size
  const wait = !!pilot?.pending || sending
  const busy = !!pilot?.input || drive.held()
  const action =
    !m || m.homed == null || m.policyEnabled == null
      ? 'Waiting for feedback'
      : !m.homed
        ? 'Return HOME'
        : m.policyEnabled
          ? 'Disable walking'
          : 'Enable walking'
  const next = async () => {
    if (blocked || busy || wait || !m || m.homed == null || m.policyEnabled == null) return
    send(true)
    try {
      drive.clear()
      changeHead(false)
      if (!m.homed) await farm.send('action', { value: 'HOME', confirm: true })
      else await farm.send('walk', { enable: !m.policyEnabled, confirm: true })
    } finally {
      send(false)
    }
  }
  const seconds = Math.ceil((pilot?.remainingMs ?? 0) / 1000)
  const hint = !m
    ? 'Waiting for feedback'
    : !farm.owns
      ? pilot?.quickConfirm
        ? 'Take control to confirm on this Mac. No new password needed.'
        : m.policyEnabled
          ? 'Walking is already enabled. After approval, use the sticks without pressing Start.'
          : 'Approve this duck on the paired Mac.'
      : wait
        ? 'Waiting for original console feedback.'
        : !m.homed
          ? 'Press Start to return HOME.'
          : !m.policyEnabled
            ? 'Homed. Calls are ready. Press Start to enable walking.'
            : head
              ? 'Left stick for yaw and pitch. Right stick for roll and neck.'
              : 'Left stick to walk. Right stick to turn. Release to center.'
  // Percentages are requested stick positions, never estimated body speeds.
  const axis = (v: number | undefined, low: string, high: string) =>
    v ? tr(v < 0 ? low : high) + ' ' + Math.round(Math.abs(v) * 100) + '%' : ''
  const moving = drive.allowed && drive.originalDrive && !blocked && !wait && !drive.calling
  const axes =
    moving &&
    [
      axis(drive.input.y, 'Backward', 'Forward'),
      axis(drive.input.x, 'Strafe left', 'Strafe right'),
      axis(drive.input.turn, 'Turn left', 'Turn right'),
    ]
      .filter(Boolean)
      .join(' · ')
  const releaseTrigger = () => {
    if (trigger.current !== -1) {
      trigger.current = -1
      drive.clear()
    }
  }
  useEffect(() => {
    if (!drive.canCall) trigger.current = -1
  }, [drive.canCall])
  return (
    <section className={'pilot-pad' + (head ? ' looking' : '')} aria-label={tr('Virtual gamepad')}>
      <div className="pilot-title">
        <h3>
          <Gamepad2 size={20} />
          {tr('Virtual gamepad')}
        </h3>
        {farm.owns ? (
          <span className="pilot-time">
            <Clock3 size={15} /> {pilot?.originalDrive && tr('Idle release in')}{' '}
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
        ) : (
          <span>{tr('On-site · Mac')}</span>
        )}
      </div>
      <div id="pilot-tips" className={'pilot-tips' + (blockText ? ' blocked' : '')} role="status">
        {blockText ||
          (axes ? (
            <span className="pilot-axes">
              {tr('Stick input')} · {axes}
              <span>
                {tr(
                  pilot?.input === 'drive' && m?.controlled
                    ? 'Console input detected'
                    : 'Waiting for feedback',
                )}
              </span>
            </span>
          ) : (
            tr(hint)
          ))}
      </div>
      {consoleUrl && <ConsoleAddress key={consoleUrl} url={consoleUrl} />}
      <div className="pilot-face">
        <button
          className="pilot-key trigger"
          type="button"
          aria-pressed={drive.calling}
          disabled={!drive.canCall || wait || (busy && !drive.calling && pilot?.input !== 'call')}
          onPointerDown={(e) => {
            if (e.button !== 0 || trigger.current !== -1 || drive.held()) return
            e.preventDefault()
            trigger.current = e.pointerId
            e.currentTarget.setPointerCapture(e.pointerId)
            drive.call()
          }}
          onPointerUp={releaseTrigger}
          onPointerCancel={releaseTrigger}
          onLostPointerCapture={releaseTrigger}
          onPointerMove={(e) => {
            if (trigger.current !== e.pointerId) return
            const r = e.currentTarget.getBoundingClientRect()
            if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
              releaseTrigger()
          }}
          onKeyDown={(e) => {
            if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) {
              e.preventDefault()
              trigger.current = -2
              drive.call()
            }
          }}
          onKeyUp={(e) => {
            if (e.key === ' ' || e.key === 'Enter') releaseTrigger()
          }}
          onBlur={releaseTrigger}
        >
          <kbd>LT</kbd>
          {tr('Hold to call')}
        </button>
        <button
          className="pilot-key trigger short"
          type="button"
          onKeyDown={preventRepeat}
          disabled={!drive.canCall || busy || wait}
          onClick={() => void farm.send('action', { value: 'Chirp' })}
        >
          <kbd>RT</kbd>
          {tr('Short call')}
          <Volume2 size={15} />
        </button>
        <Joystick drive={drive} name="move" label={tr(head ? 'Head yaw / pitch' : 'Move')} />
        <div className="pad-center">
          <button
            className="pilot-key start"
            type="button"
            onKeyDown={preventRepeat}
            disabled={blocked || busy || wait}
            onClick={(e) => {
              // Never let a double-click confirm two different Start actions.
              if (e.detail <= 1) void next()
            }}
          >
            <kbd>Start</kbd>
            {tr(wait ? 'Waiting for feedback' : action)}
          </button>
          <button
            className="pilot-key"
            type="button"
            onKeyDown={preventRepeat}
            aria-pressed={head}
            disabled={!drive.allowed || busy || wait}
            onClick={() => {
              drive.clear()
              changeHead(!head)
            }}
          >
            <kbd>Y</kbd>
            {tr(head ? 'Switch to walking' : 'Switch to head')}
          </button>
          <button className="pilot-key center" type="button" disabled={!farm.owns} onClick={drive.clear}>
            <RotateCcw size={16} />
            {tr('Center sticks')}
          </button>
        </div>
        <Joystick drive={drive} name="look" label={tr(head ? 'Roll / neck' : 'Turn')} />
      </div>
      <div
        {...drive.bind}
        role="application"
        className="pilot-keys"
        aria-disabled={!drive.allowed}
        onFocus={() => focus(true)}
        onBlur={(event) => {
          focus(false)
          drive.bind.onBlur(event)
        }}
      >
        <Keyboard size={18} />
        <b>
          {tr(!drive.allowed ? 'Keyboard locked' : focused ? 'Keyboard active' : 'Click to use keyboard')}
        </b>
        <span>WASD</span>
        <span>{head ? '← ↑ ↓ →' : 'Q / E'}</span>
        <span>Esc · {tr('Stop')}</span>
      </div>
      <details className="pad-info">
        <summary>
          <CircleHelp size={15} />
          {tr('Other gamepad buttons')}
        </summary>
        <p>
          {tr(
            'Pickup (A), roll (X), right kick (RB) and sit (↓) require verified models and bindings. These inputs are locked.',
          )}
        </p>
        <p>
          {tr(
            'Play dead (←), torque release and shutdown (Select) are unavailable here. Use the physical controller for recording, lighting and expressions.',
          )}
        </p>
      </details>
    </section>
  )
}
