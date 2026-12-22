import { hasLiveFrame } from '../../core/frame-age'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  CameraOff,
  Camera,
  ChevronRight,
  Gamepad2,
  Hand,
  Maximize,
  Minimize,
  Music2,
  Orbit,
  ScanEye,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Unplug,
  Volume2,
} from 'lucide-react'
import { actions, shortId } from '../../core/protocol'
import { blocker } from '../../core/device'
import type { Farm } from '../farm'
import { Dialog, Feedback } from '../ui'
import { AimPad, Joystick, KeyboardHint, useDrive } from '../views/Input'
import { CameraView, Pose } from '../views/Media'
import { type Panel, Playing, sound } from './Activities'
import { Summary } from './Health'

export type Switch = (panel: Panel) => void
export function QuickLinks({ farm, panel }: { farm: Farm; panel: Switch }) {
  return (
    <div className="quick">
      <h3>Tools</h3>
      <button onClick={() => panel('modes')}>
        <Orbit />
        Activities <ChevronRight />
      </button>
      <button onClick={() => panel('controller')}>
        <Gamepad2 />
        Gamepad <ChevronRight />
      </button>
      <button onClick={() => panel('chorus')}>
        <Music2 />
        Chorus <ChevronRight />
      </button>
      {farm.demo && farm.selected?.level === 'owner' && (
        <button onClick={() => panel('faults')}>
          <SlidersHorizontal />
          Simulator lab <ChevronRight />
        </button>
      )}
    </div>
  )
}
export function Actions({ farm, panel }: { farm: Farm; panel: Switch }) {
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
            if (act === 'Chirp') sound(farm, true)
            void farm.send('action', { value: act })
          }}
        >
          {act === 'Chirp' && <Volume2 />}
          {d.action === act ? act + '…' : act}
        </button>
      ))}
      <button
        disabled={!farm.demo || !farm.owns || !d.torque || !!d.action || !!d.mode || !d.home || d.sitting}
        onClick={() => void farm.send('walk', { enable: !d.walk })}
      >
        {d.walk ? 'Hold stance' : 'Enable walking'}
      </button>
      <button
        className="danger"
        disabled={!farm.demo || !!d.owner || !d.torque || !!d.external || !!d.choir}
        onClick={() => panel('relax')}
      >
        <Unplug />
        Torque off
      </button>
      {farm.audioIssue && <span role="status">{farm.audioIssue}</span>}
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
  const d = farm.activeDuck,
    p = farm.activeProfile,
    id = p.id
  const [main, set] = useState('camera')
  const [head, turnHead] = useState(true)
  const [wide, expand] = useState(false)
  const [safe, check] = useState(false)
  const [error, fail] = useState('')
  const auto = !!d.mode && d.mode !== 'Explore'
  const drive = useDrive(farm, head, false, !modal && !auto)
  const focusAfterClaim = useRef(false)
  const drivingSurface = drive.bind.ref
  const watching = farm.viewingCamera()
  const offline = !d.online
  const stale = offline || farm.age() > 1000
  const remoteReady = farm.demo || (farm.viewingCamera() && hasLiveFrame(farm.info().videoAt))
  const issue = !d.simulated
    ? 'Read only · V377 write and stop receipts unverified'
    : blocker(d) || (!remoteReady ? 'Open live video to drive' : '')
  const guest = d.owner && !farm.owns
  useEffect(() => {
    if (farm.demo) farm.camera(true, id)
    return () => {
      farm.camera(false, id)
      void farm.release(id)
    }
  }, [id, farm])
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
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [])
  const open = (next: Panel) => {
    drive.clear()
    panel(next)
  }
  const take = async () => {
    drive.clear()
    fail('')
    const r = await farm.send(guest ? 'request' : 'claim', { confirm: true })
    if (r.stage === 'executed') {
      focusAfterClaim.current = !guest
      panel('')
    } else fail(r.reason)
  }
  const control = (
    <div className="ownership">
      {farm.owns ? (
        <button
          className="button small"
          onClick={() => {
            drive.clear()
            void farm.release()
          }}
        >
          <Hand />
          Release
        </button>
      ) : (
        <button
          className="button primary small"
          title={issue}
          disabled={!!issue || !!farm.blocked.size || !!d.requester || stale}
          onClick={() => {
            check(false)
            open('take')
          }}
        >
          <Gamepad2 />
          {d.requester === farm.sid ? 'Requested' : guest ? 'Request control' : 'Take control'}
        </button>
      )}
    </div>
  )
  const camera = (
    <CameraView farm={farm} d={d} onAim={!auto && head && farm.owns ? drive.aim : undefined} />
  )
  const pose = <Pose d={d} stale={stale} />
  return (
    <div className={'cockpit ' + (wide ? 'expanded' : '') + (farm.owns ? ' piloting' : '')}>
      <div className={d.soccer ? 'machine pitch-active' : 'machine'}>
        <div className="drive-bar">
          <div className="row">
            <span className={'authority ' + (farm.owns ? 'mine' : '')}>
              <i className={'dot ' + (stale ? 'off' : '')} />
              {farm.owns ? 'Driving' : guest ? 'Occupied' : 'View only'}
            </span>
            <span className="limit">
              {farm.owns ? 'Low speed' : d.online ? farm.info().route : 'Offline'}
            </span>
          </div>
          {control}
        </div>
        {d.requester && farm.owns && (
          <div role="alert" className="handoff">
            <b>Terminal #{d.requester.slice(-4)} requests control</b>
            <button
              className="button small primary"
              onClick={() => {
                drive.clear()
                void farm.send('handoff', { value: d.requester })
              }}
            >
              Stop & hand over
            </button>
            <button
              className="text-button"
              onClick={() => void farm.send('decline', { value: d.requester })}
            >
              Decline
            </button>
          </div>
        )}
        <div className="screens" data-main={main} {...drive.bind}>
          <div className="primary-monitor">{main === 'camera' ? camera : pose}</div>
          <div className="secondary-monitor">{main === 'camera' ? pose : camera}</div>
        </div>
        <div className="screen-actions">
          <button title="Swap main view" onClick={() => set(main === 'camera' ? 'pose' : 'camera')}>
            <ArrowLeftRight />
            Swap
          </button>
          <button
            disabled={!d.simulated}
            title={watching ? 'Close camera' : 'Open camera'}
            onClick={() => farm.camera(!watching)}
          >
            {watching ? <CameraOff /> : <Camera />}
            {watching ? 'Close video' : 'Open video'}
          </button>
          <button className="expand" onClick={() => expand(!wide)}>
            {wide ? <Minimize /> : <Maximize />}
            {wide ? 'Exit full view' : 'Full view'}
          </button>
        </div>
        {d.mode && <Playing farm={farm} />}
        {d.choir && (
          <div className="handoff">
            <Music2 />
            {d.phase}
            <button className="button small" onClick={() => panel('chorus')}>
              Chorus controls
            </button>
          </div>
        )}
        {!auto && (
          <div className="input-panel">
            <Joystick drive={drive} name="move" label="Move" />
            <div className="input-middle">
              <fieldset className="switch" aria-label="Right stick">
                <button
                  aria-pressed={!head}
                  onClick={() => {
                    drive.clear()
                    turnHead(false)
                  }}
                >
                  Turn
                </button>
                <button
                  aria-pressed={head}
                  onClick={() => {
                    drive.clear()
                    turnHead(true)
                  }}
                >
                  <ScanEye />
                  Head
                </button>
              </fieldset>
              {head && <AimPad drive={drive} farm={farm} />}
              <KeyboardHint drive={drive} />
            </div>
            <Joystick drive={drive} name="look" label={head ? 'Head' : 'Turn'} />
          </div>
        )}
        {issue && !offline && !d.choir && (
          <p className="device-limit">
            <TriangleAlert size={16} /> {issue}
          </p>
        )}
        {farm.owns && (!d.walk || !d.torque) && (
          <div className="handoff">
            <b>
              {!d.torque
                ? 'Torque off · check support'
                : d.sitting
                  ? 'Stand before enabling walking'
                  : 'Ready to enable walking'}
            </b>
            <button
              className="button small"
              disabled={!!d.action}
              onClick={() => {
                if (!d.home || !d.torque || d.sitting) void farm.send('action', { value: 'HOME' })
                else void farm.send('walk', { enable: true })
              }}
            >
              {!d.home || !d.torque || d.sitting ? 'Return HOME' : 'Enable walking'}
            </button>
          </div>
        )}
        <Feedback farm={farm} />
        <div className="action-row">
          <h3>Actions</h3>
          <Actions farm={farm} panel={open} />
        </div>
      </div>
      <aside className="instruments">
        <Summary farm={farm} open={toHealth} />
        <QuickLinks farm={farm} panel={open} />
      </aside>
      {modal === 'take' && (
        <Dialog
          title={guest ? 'Request a handoff' : 'Take control of ' + p.name + '?'}
          close={() => panel('')}
        >
          <span className="eyebrow">
            <ShieldCheck />
            {p.name} · #{shortId(id)} · {d.simulated ? 'Simulation' : 'Live'}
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
                {v}
              </li>
            ))}
          </ul>
          <p>
            {guest
              ? 'The current driver must approve. Control changes hands only after zero speed.'
              : 'Use low speed. Release the controls to stop moving. Stop ends Farm activities without switching off torque.'}
          </p>
          <label className="checkbox">
            <input type="checkbox" checked={safe} onChange={(e) => check(e.target.checked)} />
            The area is safe and I can see the duck.
          </label>
          <button className="button primary" disabled={!safe || !!issue || stale} onClick={take}>
            {guest ? 'Send request' : 'Confirm control'}
          </button>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </div>
  )
}
