import { Input } from '@/components/ui/Input'
import './onsite.css'
import { ClipboardCopy, Clock3, ExternalLink, Gamepad2, Keyboard, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { type Duck, type MotionReport, readMotion } from '../../core/protocol'
import { isIOS, isMacWindow, native } from '../api'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import type { Translate } from '../locale'
import type { Drive } from '../views/Input'
import { Gamepad, PadInfo } from './Gamepad'
import { motionLabels } from './MotionReadback'
import { supplyVoltage, supplyWarning } from './supply'

const inputBlocked = 'Release other inputs and select walking mode in the original console.'

// On a fresh V377 boot the Zero's webpad may have no reported mode yet.
// Never suggest opening another controller while an input may be active.
function needsWebpad(d: Duck, m: MotionReport | null) {
  return (
    d.pilot?.blocked === inputBlocked &&
    !d.pilot.input &&
    !d.pilot.pending &&
    !d.owner &&
    !d.requester &&
    (!d.external || d.external === 'Unknown owner') &&
    m?.input === '' &&
    m.homed != null &&
    m.policyEnabled === false &&
    m.controlled === false &&
    m.gamepad === false &&
    m.active === 'none'
  )
}

export function useWebpadPreparation(farm: Farm, report: MotionReport | null, active: boolean) {
  const { current: id, sid: session, activeDuck: d } = farm
  const info = farm.info()
  const boot = d.boot
  const eligible = !!(
    active &&
    session &&
    ((isMacWindow() && info.consoleUrl) || (isIOS() && info.iosPilot && d.pilot?.ios)) &&
    !farm.blocked.size &&
    needsWebpad(d, report)
  )
  const [failure, fail] = useState<{ session: string; boot: number }>()
  const failed = failure?.session === session && failure.boot === boot
  useEffect(() => {
    if (!eligible || failed) return
    const fallback = () => fail({ session, boot })
    if (info.webpadBoot === boot) {
      fallback()
      return
    }
    // Allow transient unknown reports to clear before contacting the stock listener.
    // Only the next authenticated status can clear the actual take-control block.
    let cancelled = false
    let pending = false
    let timer: number | undefined
    const cancel = () => {
      if (pending) {
        pending = false
        void native('local_cancel_webpad', { id, session }).catch(() => undefined)
      }
    }
    const start = () => {
      if (info.webpadBoot === boot || document.hidden || !document.hasFocus()) return
      clearTimeout(timer)
      timer = window.setTimeout(async () => {
        if (document.hidden || !document.hasFocus() || farm.current !== id || farm.sid !== session) return
        if (info.webpadBoot === boot) return
        info.webpadBoot = boot
        pending = true
        try {
          await native<void>('local_prepare_webpad', { id, session })
          if (!cancelled) timer = window.setTimeout(fallback, 2000)
        } catch {
          if (!cancelled) fallback()
        } finally {
          pending = false
        }
      }, 350)
    }
    start()
    window.addEventListener('focus', start)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', start)
    return () => {
      cancelled = true
      cancel()
      clearTimeout(timer)
      window.removeEventListener('focus', start)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', start)
    }
  }, [eligible, farm, id, session, info, boot, failed])
  return {
    checking: eligible && !failed,
    retry:
      eligible && failed
        ? () => {
            delete info.webpadBoot
            fail(undefined)
          }
        : undefined,
  }
}

// These Bridge builds report one block at a time. Explain the supply warning
// using the same snapshot, without changing the Bridge's control decision.
export function pilotBlockText(d: Duck, m: MotionReport | null, tr: Translate) {
  const block = d.pilot?.blocked
  if (!m) return tr(block || 'Waiting for feedback')
  const reasons: string[] = []
  if (
    block === supplyWarning &&
    [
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
      '0.4.6',
    ].includes(d.bridge)
  ) {
    const { volts, hottest } = d
    if (volts == null || !Number.isFinite(volts)) reasons.push(tr('Voltage reading unavailable.'))
    else if (volts < 7 || volts > 8.5)
      reasons.push(
        tr('Voltage {value}. Farm requires 7.0–8.5 V for control.', {
          value: supplyVoltage(volts) + ' V',
        }),
      )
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
            ? 'Joystick mode unknown. Retry or open the original console. Center the sticks and do not press Start.'
            : block,
        ),
      )
  } else if (block) reasons.push(tr(block))
  if (m.gamepad) reasons.push(tr('Physical gamepad connected. Disconnect it before requesting control.'))
  return reasons.join(' ')
}

function ConsoleAddress({ farm, url, retry }: { farm: Farm; url: string; retry: () => void }) {
  const tr = useTranslation()
  const address = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState('')
  const [opening, setOpening] = useState(false)
  const open = async () => {
    setOpening(true)
    setResult('')
    try {
      await native<void>('local_open_console', { id: farm.current, session: farm.sid })
    } catch {
      setResult('Could not open the original console. Check the connection or copy the address.')
    } finally {
      setOpening(false)
    }
  }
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
      <button type="button" className="pilot-key" onClick={retry} disabled={opening}>
        <RefreshCw size={16} /> {tr('Retry check')}
      </button>
      <button type="button" className="pilot-key" onClick={open} disabled={opening}>
        <ExternalLink size={16} /> {tr('Open original console')}
      </button>
      <div className="pilot-url">
        <Input
          readOnly
          ref={address}
          aria-label={tr('Original web console address')}
          onFocus={(event) => event.currentTarget.select()}
          value={url}
        />
        <button type="button" className="pilot-key" onClick={copy}>
          <ClipboardCopy size={16} /> {tr('Copy address')}
        </button>
      </div>
      <span role="status">{result && tr(result)}</span>
    </div>
  )
}

export function OnsitePad({
  farm,
  drive,
  head,
  changeHead,
  blockText,
  rejectedAction,
  retry,
}: {
  farm: Farm
  drive: Drive
  head: boolean
  changeHead: (v: boolean) => void
  blockText: string
  rejectedAction: string
  retry?: () => void
}) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const pilot = d.pilot
  const m = readMotion(d, farm.age())
  const labels = motionLabels(m)
  const consoleUrl = farm.info().consoleUrl
  const [sending, send] = useState(false)
  const [focused, focus] = useState(false)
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
  const hint =
    drive.input.value === 'play_dead'
      ? 'Keep the duck supported throughout the 5-second action. Interruptions or a lost connection can release torque.'
      : !m
        ? 'Waiting for feedback'
        : !farm.owns
          ? pilot?.quickConfirm
            ? 'Take control to confirm on this Mac. No new password needed.'
            : m.policyEnabled
              ? 'Walking is already enabled. After approval, use the sticks without pressing Start.'
              : isIOS()
                ? 'Confirm on this iOS device.'
                : 'Confirm control on this device.'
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
  return (
    <section className={'pilot-pad' + (head ? ' looking' : '')} aria-label={tr('Virtual gamepad')}>
      <div className="pilot-title">
        <h3>
          <Gamepad2 size={20} />
          {tr('Virtual gamepad')}
        </h3>
        <dl className="pilot-state">
          <div>
            <dt>HOME</dt>
            <dd>{tr(labels.home)}</dd>
          </div>
          <div>
            <dt>{tr('Walking policy')}</dt>
            <dd>{tr(labels.policy)}</dd>
          </div>
          <div>
            <dt>{tr('Joystick mode')}</dt>
            <dd>{tr(labels.mode)}</dd>
          </div>
        </dl>
        {farm.owns ? (
          <span className="pilot-time">
            <Clock3 size={15} /> {pilot?.originalDrive && tr('Idle release in')}{' '}
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
        ) : (
          <span>{tr(isIOS() ? 'On-site · iOS' : 'On-site · Mac')}</span>
        )}
      </div>
      <div
        id="pilot-tips"
        className={'pilot-tips' + (blockText || rejectedAction ? ' blocked' : '')}
        role="status"
      >
        {blockText ||
          (rejectedAction ? (
            <>
              <b>{tr('Last action rejected.')}</b> {tr(rejectedAction)}
            </>
          ) : farm.blocked.has(d.id) ? null : axes ? (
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
      {retry && isIOS() && (
        <button type="button" className="pilot-key" onClick={retry}>
          {tr('Retry')}
        </button>
      )}
      {retry && consoleUrl && (
        <ConsoleAddress key={consoleUrl} farm={farm} url={consoleUrl} retry={retry} />
      )}
      <Gamepad
        farm={farm}
        drive={drive}
        head={head}
        changeHead={changeHead}
        action={wait ? 'Waiting for feedback' : action}
        locked={blocked || wait}
        next={next}
      />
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
      <PadInfo legacy={!pilot?.gamepad} leftKick={pilot?.leftKick} />
    </section>
  )
}
