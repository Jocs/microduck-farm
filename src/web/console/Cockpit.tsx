import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import {
  ArrowLeftRight,
  Camera,
  CameraOff,
  ChevronRight,
  Gamepad2,
  Hand,
  Maximize,
  Minimize,
  Music2,
  Orbit,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Unplug,
  Volume2,
} from 'lucide-react'
import { native } from '../api'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { blocker } from '../../core/readiness'
import { hasLiveFrame } from '../../core/frame-age'
import { actions, readMotion, shortId } from '../../core/protocol'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import { Dialog, Feedback } from '../ui'
import { Joystick, useDrive } from '../views/Input'
import { CameraView, Pose } from '../views/Media'
import { type Panel, Playing, prepareChirp, sound } from './Activities'
import { SimulatorPad } from './Gamepad'
import { Summary } from './Health'
import { ControlAccess, controlAccess } from './MotionReadback'
import { OnsitePad, pilotBlockText, useWebpadPreparation } from './OnsitePad'
import './desktop-control.css'

export type Switch = (panel: Panel) => void
export function QuickLinks({ farm, panel }: { farm: Farm; panel: Switch }) {
  const tr = useTranslation()
  return (
    <div className="quick">
      <h3>{tr('Tools')}</h3>
      <button onClick={() => panel('modes')}>
        <Orbit />
        {tr('Activities')} <ChevronRight />
      </button>
      <button onClick={() => panel('controller')}>
        <Gamepad2 />
        {tr(farm.duck?.simulated === false ? 'Physical gamepad' : 'Gamepad')} <ChevronRight />
      </button>
      <button onClick={() => panel('chorus')}>
        <Music2 />
        {tr('Chorus')} <ChevronRight />
      </button>
      {farm.demo && farm.selected?.level === 'owner' && (
        <button onClick={() => panel('faults')}>
          <SlidersHorizontal />
          {tr('Simulator lab')} <ChevronRight />
        </button>
      )}
    </div>
  )
}
export function Actions({ farm, panel }: { farm: Farm; panel: Switch }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  return (
    <div className="action-buttons">
      {actions.map((act) => (
        <button
          key={act}
          disabled={
            !farm.owns || !!d.action || !!d.mode || (!farm.demo && !['Chirp', 'Nod'].includes(act))
          }
          className={d.action === act ? 'firing' : ''}
          onClick={() => {
            void farm.send('action', { value: act })
            if (act === 'Chirp') sound(farm, true)
          }}
        >
          {act === 'Chirp' && <Volume2 />}
          {d.action === act ? tr(act) + '…' : tr(act)}
        </button>
      ))}
      <button
        disabled={!farm.demo || !farm.owns || !d.torque || !!d.action || !!d.mode || !d.home || d.sitting}
        onClick={() => void farm.send('walk', { enable: !d.walk })}
      >
        {tr(d.walk ? 'Hold stance' : 'Enable walking')}
      </button>
      <button
        className="danger"
        disabled={!farm.demo || !!d.owner || !d.torque || !!d.external || !!d.choir}
        onClick={() => panel('relax')}
      >
        <Unplug />
        {tr('Torque off')}
      </button>
      {farm.audioIssue && <span role="status">{tr(farm.audioIssue)}</span>}
    </div>
  )
}
export function Cockpit({
  farm,
  panel,
  modal,
  toHealth,
  desktop = false,
  ios = false,
  navigationOpen = false,
}: {
  farm: Farm
  panel: Switch
  modal: Panel
  toHealth: () => void
  desktop?: boolean
  ios?: boolean
  navigationOpen?: boolean
}) {
  const tr = useTranslation()
  const d = farm.activeDuck,
    p = farm.activeProfile,
    id = p.id
  const [main, setMain] = useState(d.simulated && !desktop ? 'camera' : 'pose')
  const [head, turnHead] = useState(d.simulated)
  const [authorizing, setAuthorizing] = useState(false)
  const checkingOwner = useRef(false)
  const approval = useRef<AbortController | null>(null)
  const [granted, setGranted] = useState<{ session: string; generation: number }>()
  const [wide, expand] = useState(false)
  const [fullPad, showPad] = useState(false)
  const [safe, check] = useState(false)
  const [error, fail] = useState('')
  const auto = !!d.mode && d.mode !== 'Explore'
  const pilot = farm.localPilot()
  const originalDrive = pilot && d.pilot?.originalDrive === true
  const quick = pilot && d.pilot?.quickConfirm === true
  const age = farm.age()
  const report = pilot ? readMotion(d, age) : null
  const releasing = pilot && farm.releasing
  const stopLocked = !d.simulated && farm.blocked.has(id)
  // The claim receipt and the state transferring ownership arrive independently.
  const awaitingOwner = pilot && !d.owner && granted?.session === farm.sid && granted.generation === d.gen
  const webpad = useWebpadPreparation(farm, report, pilot && !modal && !auto && !navigationOpen)
  const blockText = releasing
    ? tr('Waiting for stop')
    : webpad.checking
      ? tr('Checking joystick mode…')
      : pilot
        ? pilotBlockText(d, report, tr)
        : ''
  const livePad =
    pilot &&
    !releasing &&
    !!report?.homed &&
    report.policyEnabled != null &&
    !d.pilot?.blocked &&
    !d.pilot?.pending
  const drive = useDrive(
    farm,
    head,
    false,
    (d.simulated || livePad) && !modal && !auto && !navigationOpen,
  )
  const cockpit = useRef<HTMLDivElement>(null)
  const [actionsHost, setActionsHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (navigationOpen) drive.clear()
  }, [navigationOpen, drive.clear])
  useLayoutEffect(() => {
    if (!ios) return
    window.addEventListener('resize', drive.clearForLayout)
    return () => window.removeEventListener('resize', drive.clearForLayout)
  }, [ios, drive.clearForLayout])
  useLayoutEffect(() => {
    if (!desktop || !cockpit.current) return
    setActionsHost(document.getElementById('desktop-control-actions'))
    // A captured pointer must not be interpreted against a new joystick centre.
    // Ignore height-only changes within the page, such as a feedback receipt.
    const el = cockpit.current
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === el.clientWidth) return
      width = el.clientWidth
      drive.clearForLayout()
    })
    // Joysticks capture pointers without taking focus. A second touch or
    // keyboard navigation must cancel that input before the sidebar opens.
    const navigating = (event: Event) => {
      if (!(event.target instanceof Element)) return
      if (event.target.closest('.desktop-toggle')) drive.clearForLayout()
      else if (event.target.closest('.desktop-sidebar, .desktop-menu')) drive.clear()
    }
    observer.observe(el)
    window.addEventListener('resize', drive.clearForLayout)
    document.addEventListener('pointerdown', navigating, true)
    document.addEventListener('focusin', navigating)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', drive.clearForLayout)
      document.removeEventListener('pointerdown', navigating, true)
      document.removeEventListener('focusin', navigating)
    }
  }, [desktop, drive.clear, drive.clearForLayout])
  const sessionLabel = stopLocked
    ? 'Driving locked'
    : releasing
      ? 'Waiting for stop'
      : farm.owns
        ? pilot
          ? 'Session authorized'
          : 'Driving'
        : d.owner
          ? 'Occupied'
          : blockText
            ? 'Control unavailable'
            : pilot
              ? 'Awaiting authorization'
              : 'View only'
  const inputLabel = !farm.owns
    ? d.online
      ? farm.info().route
      : 'Offline'
    : !pilot
      ? 'Low speed'
      : !report || d.pilot?.pending
        ? 'Waiting for feedback'
        : !report.homed
          ? 'Not homed'
          : !report.policyEnabled
            ? 'Walking policy disabled'
            : head
              ? 'Head input · 20% limit'
              : originalDrive
                ? 'Drive · full range'
                : 'Drive input · 25% limit'
  const focusAfterClaim = useRef(false)
  const drivingSurface = drive.bind.ref
  const watching = farm.viewingCamera()
  const rotation = farm.cameraRotation
  const rotateLabel = tr('Rotate video 90° clockwise (current angle {angle}°)', { angle: rotation })
  const offline = !d.online
  const stale = offline || age > 1000
  const remoteReady = farm.demo || (farm.viewingCamera() && hasLiveFrame(farm.info().videoAt))
  const issue = pilot
    ? d.pilot?.blocked || (!report ? 'Waiting for feedback' : '')
    : !d.simulated
      ? controlAccess(farm).reason
      : blocker(d) || (!remoteReady ? 'Open live video to drive' : '')
  const guest = d.simulated && d.owner && !farm.owns
  useLayoutEffect(() => {
    if (!pilot || modal || navigationOpen) return
    // The native prompt can briefly take focus. Leaving this control surface
    // or suspending the app must invalidate any approval still in flight.
    const cancel = () => approval.current?.abort()
    const pause = () => {
      if (!checkingOwner.current) cancel()
    }
    const hidden = () => {
      if (document.hidden) cancel()
    }
    window.addEventListener('farm-suspend', pause)
    window.addEventListener('pagehide', cancel)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      cancel()
      window.removeEventListener('farm-suspend', pause)
      window.removeEventListener('pagehide', cancel)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [pilot, modal, navigationOpen])
  useEffect(() => {
    if (farm.demo) farm.camera(true, id)
    return () => {
      approval.current?.abort()
      farm.camera(false, id)
      void farm.release(id)
    }
  }, [id, farm])
  useEffect(() => {
    if (pilot && !farm.owns) turnHead(false)
    if (pilot && farm.owns && modal) void farm.release(id)
  }, [pilot, modal, id, farm, farm.owns])
  useEffect(() => {
    if (!farm.owns) check(false)
    if (focusAfterClaim.current && farm.owns && !modal) {
      focusAfterClaim.current = false
      drivingSurface.current?.focus({ preventScroll: true })
    }
  }, [farm.owns, modal, drivingSurface])
  useEffect(() => {
    function exit(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (desktop && wide) drive.clear()
        expand(false)
      }
      if (e.key === 'Escape' && !e.defaultPrevented && farm.localPilot(id) && farm.owns && !modal) {
        e.preventDefault()
        drive.clear()
        void farm.send('stop', {}, id)
      }
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [farm, id, modal, drive.clear, desktop, wide])
  const open = (next: Panel) => {
    approval.current?.abort()
    drive.clear()
    panel(next)
  }
  const take = async () => {
    if (approval.current || awaitingOwner || (pilot && (modal || navigationOpen))) return
    drive.clear()
    fail('')
    const request = new AbortController()
    const session = farm.sid
    approval.current = request
    setAuthorizing(true)
    try {
      if (pilot && ios) {
        checkingOwner.current = true
        try {
          await native('phone_verify', { id, session })
        } finally {
          checkingOwner.current = false
        }
        if (request.signal.aborted || farm.current !== id || farm.sid !== session) return
      }
      const r = pilot
        ? await farm.authorizePilot(request.signal, quick)
        : await farm.send(guest ? 'request' : 'claim', { confirm: true })
      if (request.signal.aborted) {
        if (pilot) void farm.release(id)
        return
      }
      if (r.stage !== 'executed') fail(r.reason)
      else if (pilot) setGranted({ session, generation: d.gen })
      else {
        focusAfterClaim.current = !guest
        panel('')
      }
    } catch (e) {
      if (!request.signal.aborted) fail(e instanceof Error ? e.message : String(e))
    } finally {
      checkingOwner.current = false
      approval.current = null
      setAuthorizing(false)
    }
  }
  const approvalText =
    pilot && !farm.owns && !stopLocked
      ? authorizing
        ? tr(
            ios
              ? 'Confirm on this iOS device.'
              : quick
                ? 'Waiting for Mac confirmation…'
                : 'Waiting for Mac approval…',
          )
        : awaitingOwner
          ? tr('Waiting for feedback')
          : tr(error)
      : ''
  const control = (
    <div className="ownership">
      {farm.owns ? (
        <Button
          size="sm"
          disabled={releasing}
          onClick={() => {
            drive.clear()
            void farm.release()
          }}
        >
          <Hand />
          {tr('Release')}
        </Button>
      ) : (
        <Button
          variant="primary"
          size="sm"
          title={blockText || approvalText || tr(issue)}
          aria-describedby={stopLocked ? 'stop-warning' : pilot ? 'pilot-tips' : undefined}
          disabled={
            !!issue ||
            !!farm.blocked.size ||
            !!d.requester ||
            stale ||
            authorizing ||
            awaitingOwner ||
            (!d.simulated && !!d.owner)
          }
          onClick={() => {
            if (pilot) return void take()
            check(false)
            fail('')
            open('take')
            if (!guest && d.simulated) void prepareChirp(farm)
          }}
        >
          <Gamepad2 />
          {tr(d.requester === farm.sid ? 'Requested' : guest ? 'Request control' : 'Take control')}
        </Button>
      )}
    </div>
  )
  const camera = (
    <CameraView
      farm={farm}
      d={d}
      onAim={d.simulated && !auto && head && farm.owns ? drive.aim : undefined}
    />
  )
  const pose = <Pose d={d} summaryAge={age} />
  const dual = !desktop || watching
  const primary = dual ? main : 'pose'
  const swap = () => setMain(main === 'camera' ? 'pose' : 'camera')
  // Keep the desktop video element in place while toggling picture-in-picture.
  // Moving it in the DOM can pause playback in a native webview.
  const cameraFirst = !desktop && primary === 'camera'
  const monitorView = (name: 'camera' | 'pose') => {
    const preview = name !== primary
    return (
      <div className={preview ? 'secondary-monitor' : 'primary-monitor'} hidden={preview && !dual}>
        {name === 'camera' ? camera : pose}
        {desktop && preview && dual && (
          <button className="swap-preview" title={tr('Swap main view')} onClick={swap}>
            <ArrowLeftRight size={18} />
          </button>
        )}
      </div>
    )
  }
  const driveBar = (
    <div className="drive-bar">
      <div className="row">
        {desktop && d.simulated && !auto && (
          <h3>
            <Gamepad2 />
            {tr('Virtual gamepad')}
          </h3>
        )}
        <span className={'authority ' + (farm.owns && !stopLocked ? 'mine' : '')}>
          <i className={'dot ' + (stale || stopLocked ? 'off' : '')} />
          {tr(sessionLabel)}
        </span>
        <span className="limit">{tr(inputLabel)}</span>
      </div>
      {desktop && actionsHost ? createPortal(control, actionsHost) : control}
    </div>
  )
  const monitor = (
    <>
      <div className="screens" data-main={primary} {...(d.simulated ? drive.bind : {})}>
        {monitorView(cameraFirst ? 'camera' : 'pose')}
        {!ios && monitorView(cameraFirst ? 'pose' : 'camera')}
      </div>
      <div className="screen-actions">
        {dual && (
          <button title={tr('Swap main view')} onClick={swap}>
            <ArrowLeftRight />
            {tr('Swap')}
          </button>
        )}
        {d.simulated || d.camera ? (
          <button
            title={tr(watching ? 'Close camera' : 'Open camera')}
            onClick={() => {
              if ((desktop || ios) && !watching) setMain('camera')
              farm.camera(!watching)
            }}
          >
            {watching ? <CameraOff /> : <Camera />}
            {tr(watching ? 'Close video' : desktop ? 'Open camera' : 'Open video')}
          </button>
        ) : (
          <span>{tr('For live video, check the original console.')}</span>
        )}
        {watching && !d.simulated && d.camera && (
          <button
            className="rotate-video"
            title={rotateLabel}
            aria-label={rotateLabel}
            onClick={() => farm.rotateVideo()}
          >
            <RotateCw />
            <span>{tr('Rotate')}</span>
            {rotation}°
          </button>
        )}
        <button
          className="expand"
          aria-label={tr(wide ? 'Exit full view' : 'Full view')}
          onClick={() => {
            if (desktop || ios) drive.clearForLayout()
            expand(!wide)
          }}
        >
          {wide ? <Minimize /> : <Maximize />}
          <span>{tr(wide ? 'Exit full view' : 'Full view')}</span>
        </button>
      </div>
    </>
  )
  const receipt = farm.notices.get(id)
  // A declined action does not by itself revoke control. Show the latest
  // rejection by the buttons, without replacing live input or safety advice.
  const rejectedAction =
    pilot &&
    farm.owns &&
    !stopLocked &&
    !blockText &&
    !d.pilot?.pending &&
    !d.pilot?.input &&
    !drive.held() &&
    receipt?.op === 'action' &&
    receipt.stage === 'rejected'
      ? receipt.reason
      : ''
  const inputs = (
    <>
      {pilot && (
        <OnsitePad
          farm={farm}
          drive={drive}
          head={head}
          changeHead={turnHead}
          blockText={blockText || approvalText}
          rejectedAction={rejectedAction}
          retry={webpad.retry}
        />
      )}
      {pilot && !stopLocked && !rejectedAction && !approvalText && <Feedback farm={farm} />}
      {d.mode && <Playing farm={farm} />}
      {d.choir && (
        <div className="handoff">
          <Music2 />
          {tr(d.phase)}
          <Button size="sm" onClick={() => panel('chorus')}>
            {tr('Chorus controls')}
          </Button>
        </div>
      )}
      {ios && d.simulated && !auto && !fullPad && (
        <div className="ios-sticks">
          <Joystick drive={drive} name="move" label={tr('Move')} />
          <div className="switch">
            {[true, false].map((look) => (
              <button
                key={String(look)}
                aria-pressed={head === look}
                onClick={() => {
                  drive.clear()
                  turnHead(look)
                }}
              >
                {tr(look ? 'Head' : 'Turn')}
              </button>
            ))}
          </div>
          <Joystick drive={drive} name="look" label={tr(head ? 'Head' : 'Turn')} />
        </div>
      )}
      {d.simulated && !auto && (!ios || fullPad) && (
        <SimulatorPad
          farm={farm}
          drive={drive}
          head={head}
          changeHead={turnHead}
          relax={() => open('relax')}
        />
      )}
      {d.simulated && issue && !offline && !d.choir && (
        <p className="device-limit">
          <TriangleAlert size={16} /> {tr(issue)}
        </p>
      )}
      {d.simulated && farm.owns && (!d.walk || !d.torque) && (
        <div className="handoff">
          <b>
            {tr(
              !d.torque
                ? 'Torque off · check support'
                : d.sitting
                  ? 'Stand before enabling walking'
                  : 'Ready to enable walking',
            )}
          </b>
          <Button
            size="sm"
            disabled={!!d.action}
            onClick={() => {
              if (!d.home || !d.torque || d.sitting) void farm.send('action', { value: 'HOME' })
              else void farm.send('walk', { enable: true })
            }}
          >
            {tr(!d.home || !d.torque || d.sitting ? 'Return HOME' : 'Enable walking')}
          </Button>
        </div>
      )}
      {!pilot && !stopLocked && <Feedback farm={farm} />}
    </>
  )
  return (
    <div ref={cockpit} className={'cockpit ' + (wide ? 'expanded' : '') + (farm.owns ? ' piloting' : '')}>
      <div
        className={!d.simulated ? 'machine hardware' : d.soccer ? 'machine pitch-active' : 'machine'}
        inert={navigationOpen}
      >
        {!desktop && !ios && driveBar}
        {d.requester && farm.owns && (
          <div role="alert" className="handoff">
            <b>
              {tr('Terminal #')}
              {d.requester.slice(-4)} {tr('requests control')}
            </b>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                drive.clear()
                void farm.send('handoff', { value: d.requester })
              }}
            >
              {tr('Stop & hand over')}
            </Button>
            <Button variant="link" onClick={() => void farm.send('decline', { value: d.requester })}>
              {tr('Decline')}
            </Button>
          </div>
        )}
        {!ios && !d.simulated && !farm.owns && <ControlAccess farm={farm} upgrade={open} />}
        {ios ? (
          <>
            <div className="ios-monitor">{monitor}</div>
            <div className="ios-inputs">
              {inputs}
              {driveBar}
            </div>
          </>
        ) : desktop ? (
          <>
            <div className="monitor-pane">{monitor}</div>
            <div className="input-pane">
              {driveBar}
              {inputs}
              <QuickLinks farm={farm} panel={open} />
            </div>
          </>
        ) : (
          <>
            {monitor}
            {inputs}
          </>
        )}
        {!pilot && (!desktop || d.simulated) && (
          <div className="action-row">
            {ios && !auto && (
              <button
                className="ios-text"
                aria-pressed={fullPad}
                onClick={() => {
                  drive.clear()
                  showPad(!fullPad)
                }}
              >
                <Gamepad2 />
                {tr(fullPad ? 'Compact joysticks' : 'Full gamepad')}
              </button>
            )}
            <h3>{tr('Actions')}</h3>
            <Actions farm={farm} panel={open} />
          </div>
        )}
      </div>
      <aside className="instruments">
        {!ios && <Summary farm={farm} age={age} open={toHealth} />}
        {!desktop && !pilot && <QuickLinks farm={farm} panel={open} />}
      </aside>
      {!pilot && modal === 'take' && (
        <Dialog
          title={guest ? tr('Request a handoff') : tr('Take control of {name}?', { name: p.name })}
          close={() => {
            approval.current?.abort()
            panel('')
          }}
        >
          <span className="eyebrow">
            <ShieldCheck />
            {p.name} · #{shortId(id)} · {tr(d.simulated ? 'Simulation' : 'Live')}
          </span>
          <ul className="checklist">
            {[
              'Motion service and model',
              'Calibration and IMU',
              '15 joint signals',
              'Inputs centered',
            ].map((v) => (
              <li key={v}>
                <ShieldCheck />
                {tr(v)}
              </li>
            ))}
          </ul>
          <p>
            {tr(
              guest
                ? 'The current driver must approve. Control changes hands only after zero speed.'
                : 'Use low speed. Release the controls to stop moving. Stop ends Farm activities without switching off torque.',
            )}
          </p>
          <Label checkbox>
            <Input
              type="checkbox"
              checked={safe}
              disabled={authorizing}
              onChange={(e) => check(e.target.checked)}
            />
            {tr('The area is safe and I can see the duck.')}
          </Label>
          <Button
            variant="primary"
            disabled={!safe || !!issue || stale || authorizing}
            onClick={() => void take()}
          >
            {tr(guest ? 'Send request' : 'Confirm control')}
          </Button>
          {error && (
            <p className="error" role="alert">
              {tr(error)}
            </p>
          )}
        </Dialog>
      )}
    </div>
  )
}
