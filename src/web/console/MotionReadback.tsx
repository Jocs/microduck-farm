import { Activity, ArrowUpCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import { type MotionReport, readMotion } from '../../core/protocol'
import { isNative } from '../api'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'

const activities = {
  none: 'None',
  explore: 'Explore',
  laser: 'Laser',
  person: 'Person',
  soccer: 'Football',
}
const inputs = {
  drive: 'Drive',
  head: 'Head',
  body: 'Body',
  ai: 'AI control',
  maintenance: 'Maintenance',
  idle: 'Idle',
}
const flag = (v: boolean | null | undefined, yes: string, no: string) =>
  v == null ? 'Unknown' : v ? yes : no
export const reportedBehavior = (report: MotionReport | null) =>
  report?.active ? activities[report.active] : 'Unknown'

type AccessProps = { farm: Farm; upgrade?: (panel: 'install' | 'enroll') => void }

export function controlAccess(farm: Farm) {
  const d = farm.activeDuck
  const info = farm.info()
  const manager =
    isNative() && farm.activeProfile.level === 'native' && farm.activeProfile.link === 'bridge'
  if (manager && info.onsiteMac && !d.online && !d.simulated)
    return {
      action: '',
      reason: 'Offline. Check power and the local network, then choose Retry above.',
    }
  if (manager && (d.bridge === '0.1.0' || (info.onsiteMac && d.bridge === '0.1.1')))
    return {
      action: 'upgrade',
      reason:
        d.bridge === '0.1.0'
          ? 'Update Bridge to see HOME and walking policy on this duck.'
          : 'Install Bridge 0.2.1 with on-site controls enabled for this Mac.',
    }
  if (manager && info.onsiteMac && info.route !== 'Authenticated LAN')
    return {
      action: 'connect',
      reason:
        'This connection is view only. Connect to the duck over authenticated LAN to request control.',
    }
  if (manager && info.onsiteMac && d.bridge === '0.2.0' && d.pilot?.enrolled === true)
    return {
      action: 'upgradeDrive',
      reason:
        'Bridge 0.2.0 limits walking and turning to 25%. Upgrade to 0.2.1 for full range and idle release.',
    }
  if (manager && info.onsiteMac && d.pilot?.enrolled === false)
    return {
      action: 'enroll',
      reason: 'This duck is paired. Enroll this Mac to request on-site control.',
    }
  return { action: '', reason: 'On-site control requires a paired Mac on authenticated LAN.' }
}

export function ControlAccess({ farm, upgrade }: AccessProps) {
  const tr = useTranslation()
  const { action, reason } = controlAccess(farm)
  const d = farm.activeDuck
  if (farm.localPilot() && (action !== 'upgradeDrive' || farm.owns)) return null
  return (
    <div className="control-access">
      <p>{tr(reason)}</p>
      {action === 'connect' && (
        <button
          className="button primary small"
          disabled={!d.online || !!d.owner || !!farm.blocked.size}
          onClick={() => farm.retryLocal()}
        >
          <RefreshCw /> {tr('Retry LAN connection')}
        </button>
      )}
      {upgrade && (action === 'upgrade' || action === 'enroll' || action === 'upgradeDrive') && (
        <button
          className="button primary small"
          disabled={action !== 'upgrade' && (!d.online || !!d.owner || !!farm.blocked.size)}
          onClick={() => upgrade(action === 'upgrade' ? 'install' : 'enroll')}
        >
          <ArrowUpCircle /> {tr(action === 'enroll' ? 'Enroll this Mac' : 'Upgrade Bridge')}
        </button>
      )}
    </div>
  )
}

export function MotionReadback({ farm, upgrade }: AccessProps) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const m = readMotion(d, farm.age())
  const previous = d.bridge === '0.1.0' && d.motionReport === undefined
  const pilot = farm.localPilot()
  const rows = [
    ['HOME position', flag(m?.homed, 'Homed', 'Not homed')],
    ['Walking policy', flag(m?.policyEnabled, 'On', 'Off')],
    ['Autonomous behavior', reportedBehavior(m)],
    ['Joystick mode', m?.input ? inputs[m.input] : 'Unknown'],
    [
      pilot ? 'Active input' : 'Console input',
      m?.controlled && farm.owns && d.pilot?.input
        ? 'Farm'
        : flag(m?.controlled, 'In use', 'Not detected'),
    ],
    ['Physical gamepad', flag(m?.gamepad, 'Connected', 'Not connected')],
  ]
  const title = tr('Original console status')
  return (
    <section className="motion-readback" aria-label={title}>
      <div className="row between">
        <h3>
          <Activity /> {title}
        </h3>
        <span className="motion-version">Bridge {d.bridge}</span>
      </div>
      {upgrade && <ControlAccess farm={farm} upgrade={upgrade} />}
      {!previous && (
        <>
          <dl>
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt>{tr(label)}</dt>
                <dd className={value === 'Unknown' ? 'unknown' : undefined}>{tr(value)}</dd>
              </div>
            ))}
          </dl>
          {!m && <p>{tr('No current reading from a supported console.')}</p>}
        </>
      )}
      <p className="motion-note">
        <TriangleAlert size={16} />
        {tr(
          pilot
            ? 'Stop releases Farm input. Always check the duck on site.'
            : 'Farm is read only. Use the original console to stop. Policy off does not confirm a stop.',
        )}
      </p>
    </section>
  )
}
