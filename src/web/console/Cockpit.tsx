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
import { useEffect, useRef, useState } from 'react'
import { blocker } from '../../core/device'
import { hasLiveFrame } from '../../core/frame-age'
import { actions, readMotion, shortId } from '../../core/protocol'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import { Dialog, Feedback } from '../ui'
import { useDrive } from '../views/Input'
import { CameraView, Pose } from '../views/Media'
import { type Panel, Playing, prepareChirp, sound } from './Activities'
import { SimulatorPad } from './Gamepad'
import { Summary } from './Health'
import { ControlAccess, controlAccess } from './MotionReadback'
import { OnsitePad, pilotBlockText } from './OnsitePad'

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
}: {
  farm: Farm
  panel: Switch
  modal: Panel
  toHealth: () => void
}) {
  const tr = useTranslation()
  const d = farm.activeDuck,
    p = farm.activeProfile,
    id = p.id
  const [main, set] = useState(d.simulated ? 'camera' : 'pose')
  const [head, turnHead] = useState(d.simulated)
  const [authorizing, setAuthorizing] = useState(false)
  const approval = useRef<AbortController | null>(null)
  const [wide, expand] = useState(false)
  const [safe, check] = useState(false)
  const [error, fail] = useState('')
  const auto = !!d.mode && d.mode !== 'Explore'
  const pilot = farm.localPilot()
  const originalDrive = pilot && d.pilot?.originalDrive === true
  const quick = pilot && d.pilot?.quickConfirm === true
  const age = farm.age()
  const report = pilot ? readMotion(d, age) : null
  const releasing = pilot && farm.releasing
  const blockText = releasing ? tr('Waiting for stop') : pilot ? pilotBlockText(d, report, tr) : ''
  const livePad =
    pilot &&
    !releasing &&
    !!report?.homed &&
    report.policyEnabled != null &&
    !d.pilot?.blocked &&
    !d.pilot?.pending
  const drive = useDrive(farm, head, false, (d.simulated || livePad) && !modal && !auto)
  const sessionLabel = releasing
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
  useEffect(() => {
    if (farm.demo) farm.camera(true, id)
    return () => {
      approval.current?.abort()
      farm.camera(false, id)
      void farm.release(id)
    }
  }, [id, farm])
  useEffect(() => {
    if (modal !== 'take') approval.current?.abort()
    if (pilot && !farm.owns) turnHead(false)
    if (pilot && farm.owns && modal && modal !== 'take') void farm.release(id)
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
      if (e.key === 'Escape') expand(false)
      if (e.key === 'Escape' && !e.defaultPrevented && farm.localPilot(id) && farm.owns && !modal) {
        e.preventDefault()
        drive.clear()
        void farm.send('stop', {}, id)
      }
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [farm, id, modal, drive.clear])
  const open = (next: Panel) => {
    drive.clear()
    panel(next)
  }
  const take = async (useQuick = false) => {
    drive.clear()
    fail('')
    if (authorizing) return
    const request = new AbortController()
    approval.current = request
    setAuthorizing(true)
    try {
      const r = pilot
        ? await farm.authorizePilot(request.signal, useQuick)
        : await farm.send(guest ? 'request' : 'claim', { confirm: true })
      if (request.signal.aborted) {
        if (pilot) void farm.release(id)
        return
      }
      if (r.stage === 'executed') {
        focusAfterClaim.current = !guest && !pilot
        panel('')
      } else fail(r.reason)
    } catch (e) {
      if (!request.signal.aborted) fail(e instanceof Error ? e.message : String(e))
    } finally {
      setAuthorizing(false)
    }
  }
  const control = (
    <div className="ownership">
      {farm.owns ? (
        <button
          className="button small"
          disabled={releasing}
          onClick={() => {
            drive.clear()
            void farm.release()
          }}
        >
          <Hand />
          {tr('Release')}
        </button>
      ) : (
        <button
          className="button primary small"
          title={blockText || tr(issue)}
          aria-describedby={blockText ? 'pilot-tips' : undefined}
          disabled={
            !!issue ||
            !!farm.blocked.size ||
            !!d.requester ||
            stale ||
            authorizing ||
            (!d.simulated && !!d.owner)
          }
          onClick={() => {
            check(false)
            open('take')
            if (quick) void take(true)
            if (!guest && d.simulated) void prepareChirp(farm)
          }}
        >
          <Gamepad2 />
          {tr(d.requester === farm.sid ? 'Requested' : guest ? 'Request control' : 'Take control')}
        </button>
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
  return (
    <div className={'cockpit ' + (wide ? 'expanded' : '') + (farm.owns ? ' piloting' : '')}>
      <div className={!d.simulated ? 'machine hardware' : d.soccer ? 'machine pitch-active' : 'machine'}>
        <div className="drive-bar">
          <div className="row">
            <span className={'authority ' + (farm.owns ? 'mine' : '')}>
              <i className={'dot ' + (stale ? 'off' : '')} />
              {tr(sessionLabel)}
            </span>
            <span className="limit">{tr(inputLabel)}</span>
          </div>
          {control}
        </div>
        {d.requester && farm.owns && (
          <div role="alert" className="handoff">
            <b>
              {tr('Terminal #')}
              {d.requester.slice(-4)} {tr('requests control')}
            </b>
            <button
              className="button small primary"
              onClick={() => {
                drive.clear()
                void farm.send('handoff', { value: d.requester })
              }}
            >
              {tr('Stop & hand over')}
            </button>
            <button
              className="text-button"
              onClick={() => void farm.send('decline', { value: d.requester })}
            >
              {tr('Decline')}
            </button>
          </div>
        )}
        {!d.simulated && !farm.owns && <ControlAccess farm={farm} upgrade={open} />}
        <div className="screens" data-main={main} {...(d.simulated ? drive.bind : {})}>
          <div className="primary-monitor">{main === 'camera' ? camera : pose}</div>
          <div className="secondary-monitor">{main === 'camera' ? pose : camera}</div>
        </div>
        <div className="screen-actions">
          <button title={tr('Swap main view')} onClick={() => set(main === 'camera' ? 'pose' : 'camera')}>
            <ArrowLeftRight />
            {tr('Swap')}
          </button>
          {d.simulated || d.camera ? (
            <button
              title={tr(watching ? 'Close camera' : 'Open camera')}
              onClick={() => farm.camera(!watching)}
            >
              {watching ? <CameraOff /> : <Camera />}
              {tr(watching ? 'Close video' : 'Open video')}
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
            onClick={() => expand(!wide)}
          >
            {wide ? <Minimize /> : <Maximize />}
            <span>{tr(wide ? 'Exit full view' : 'Full view')}</span>
          </button>
        </div>
        {pilot && (
          <OnsitePad farm={farm} drive={drive} head={head} changeHead={turnHead} blockText={blockText} />
        )}
        {pilot && <Feedback farm={farm} />}
        {d.mode && <Playing farm={farm} />}
        {d.choir && (
          <div className="handoff">
            <Music2 />
            {tr(d.phase)}
            <button className="button small" onClick={() => panel('chorus')}>
              {tr('Chorus controls')}
            </button>
          </div>
        )}
        {d.simulated && !auto && (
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
            <button
              className="button small"
              disabled={!!d.action}
              onClick={() => {
                if (!d.home || !d.torque || d.sitting) void farm.send('action', { value: 'HOME' })
                else void farm.send('walk', { enable: true })
              }}
            >
              {tr(!d.home || !d.torque || d.sitting ? 'Return HOME' : 'Enable walking')}
            </button>
          </div>
        )}
        {!pilot && <Feedback farm={farm} />}
        {!pilot && (
          <div className="action-row">
            <h3>{tr('Actions')}</h3>
            <Actions farm={farm} panel={open} />
          </div>
        )}
      </div>
      <aside className="instruments">
        <Summary farm={farm} age={age} open={toHealth} />
        <QuickLinks farm={farm} panel={open} />
      </aside>
      {modal === 'take' && (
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
          {quick ? (
            authorizing ? (
              <p role="status">{tr('Waiting for Mac confirmation…')}</p>
            ) : (
              <button
                className="button primary"
                disabled={!!issue || stale}
                onClick={() => void take(true)}
              >
                {tr('Take control')}
              </button>
            )
          ) : (
            <>
              {pilot ? (
                <div className="pilot-consent">
                  {d.pilot?.gamepad && (
                    <p>
                      {tr(
                        'This gamepad supports physical skills, torque release and shutdown. Check clearance and keep the duck supported for Select.',
                      )}
                    </p>
                  )}
                  <p>
                    {tr(
                      originalDrive
                        ? 'Full walking and turning range. WASD and Q/E apply full input. Control ends after 2 minutes idle, on switching ducks, leaving Farm or losing the connection.'
                        : 'Older Bridge limits travel to 25% and each session to 2 minutes. Switching ducks, leaving Farm or disconnecting also ends control.',
                    )}
                  </p>
                  <p>
                    {tr(
                      'Verify once on this Mac. For 5 minutes, confirm each new session on this duck with one click.',
                    )}
                  </p>
                  <p>
                    {tr(
                      'Keep the duck in sight. Check its footing, calibration and clear space. Keep the original console available. Stop releases Farm input only.',
                    )}
                  </p>
                </div>
              ) : (
                <>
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
                </>
              )}
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={safe}
                  disabled={authorizing}
                  onChange={(e) => check(e.target.checked)}
                />
                {tr(
                  pilot
                    ? 'I am on site, have verified this duck and can stop it independently.'
                    : 'The area is safe and I can see the duck.',
                )}
              </label>
              <button
                className="button primary"
                disabled={!safe || !!issue || stale || authorizing}
                onClick={() => void take()}
              >
                {tr(
                  pilot
                    ? authorizing
                      ? 'Waiting for Mac approval…'
                      : 'Authorize on this Mac'
                    : guest
                      ? 'Send request'
                      : 'Confirm control',
                )}
              </button>
            </>
          )}
          {(blockText || error) && (
            <p className="error" role="alert">
              {blockText || tr(error)}
            </p>
          )}
        </Dialog>
      )}
    </div>
  )
}
