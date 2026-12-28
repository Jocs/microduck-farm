import { Button } from '@/components/ui/Button'
import { ArrowUpCircle, RefreshCw } from 'lucide-react'
import type { MotionReport } from '../../core/protocol'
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

// These labels always reflect the latest valid reading. A selected pad mode
// or a pending Start request must never replace the duck's reported state.
export function motionLabels(report: MotionReport | null) {
  return {
    home: flag(report?.homed, 'Homed', 'Not homed'),
    policy: flag(report?.policyEnabled, 'On', 'Off'),
    mode: report?.input ? inputs[report.input] : 'Unknown',
    behavior: report?.active ? activities[report.active] : 'Unknown',
    input: flag(report?.controlled, 'In use', 'Not detected'),
    gamepad: flag(report?.gamepad, 'Connected', 'Not connected'),
  }
}

type AccessProps = {
  farm: Farm
  upgrade: (panel: 'install' | 'enroll') => void
  actionsOnly?: boolean
}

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
          : 'Install Bridge 0.4.6 with on-site controls enabled for this Mac.',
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
        'Bridge 0.2.0 limits walking and turning to 25%. Upgrade to 0.4.6 for full range and idle release.',
    }
  if (manager && d.bridge === '0.2.1' && d.pilot?.enrolled !== false)
    return {
      action: info.onsiteMac && d.pilot?.enrolled ? 'upgradeDrive' : 'upgrade',
      reason: 'Upgrade Bridge for live joint feedback, 3D pose and head camera.',
    }
  if (
    manager &&
    info.onsiteMac &&
    ['0.4.1', '0.4.2', '0.4.3', '0.4.4', '0.4.5'].includes(d.bridge) &&
    !d.owner &&
    farm.localPilot()
  )
    return {
      action: 'upgradeDrive',
      reason: 'Upgrade to Bridge 0.4.6 to restrict control to the authenticated LAN.',
    }
  if (manager && info.onsiteMac && d.bridge === '0.4.0' && !d.owner && farm.localPilot())
    return { action: 'upgradeDrive', reason: 'Upgrade to Bridge 0.4.6 for Mac and iPhone pairing.' }
  if (manager && info.onsiteMac && d.bridge === '0.3.2' && !d.owner && farm.localPilot())
    return { action: 'upgradeDrive', reason: 'Upgrade to Bridge 0.4.6 for independent iOS control.' }
  if ((d.bridge === '0.3.0' || d.bridge === '0.3.1') && !d.owner && farm.localPilot())
    return {
      action: 'upgradeDrive',
      reason:
        d.bridge === '0.3.0'
          ? 'Upgrade to Bridge 0.4.6 to fix sit/stand and add left kicks.'
          : 'Upgrade to Bridge 0.4.6 to see voltage and servo temperature when protection ends control.',
    }
  if (manager && info.onsiteMac && d.pilot?.enrolled === false)
    return {
      action: 'enroll',
      reason: 'This duck is paired. Enroll this Mac to request on-site control.',
    }
  return { action: '', reason: 'On-site control requires a paired Mac or iPhone on authenticated LAN.' }
}

export function ControlAccess({ farm, upgrade, actionsOnly }: AccessProps) {
  const tr = useTranslation()
  const { action, reason } = controlAccess(farm)
  const d = farm.activeDuck
  if (actionsOnly && !action) return null
  if (farm.localPilot() && (action !== 'upgradeDrive' || farm.owns)) return null
  return (
    <div className="control-access">
      <p>{tr(reason)}</p>
      {action === 'connect' && (
        <Button
          variant="primary"
          size="sm"
          disabled={!d.online || !!d.owner || !!farm.blocked.size}
          onClick={() => farm.retryLocal()}
        >
          <RefreshCw /> {tr('Retry LAN connection')}
        </Button>
      )}
      {(action === 'upgrade' || action === 'enroll' || action === 'upgradeDrive') && (
        <Button
          variant="primary"
          size="sm"
          disabled={action !== 'upgrade' && (!d.online || !!d.owner || !!farm.blocked.size)}
          onClick={() => upgrade(action === 'upgrade' ? 'install' : 'enroll')}
        >
          <ArrowUpCircle /> {tr(action === 'enroll' ? 'Enroll this Mac' : 'Upgrade Bridge')}
        </Button>
      )}
    </div>
  )
}
