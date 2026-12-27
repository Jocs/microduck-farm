import { effectiveSupplyTrip, type SupplyTrip } from '../../core/protocol'
import type { Farm } from '../farm'
import type { Translate } from '../locale'

export const supplyWarning = 'Check servo temperature and voltage on site.'
export const stopWarning = 'Stop unconfirmed. Check on site. Driving locked.'

export function pilotLock(farm: Farm, id: string) {
  const d = farm.ducks.get(id)
  if (!d?.pilot || d.simulated || !farm.blocked.has(id)) return
  const receipt = farm.notices.get(id)
  // A late receipt may belong to an earlier action. Only use a snapshot
  // attached to the Bridge notice that ended this session.
  const notice = !d.owner && !d.pilot.released && d.pilot.notice
  const reason =
    notice ||
    ((receipt?.stage === 'unknown' ||
      (receipt?.stage === 'rejected' && (receipt.op === 'stop' || receipt.op === 'release'))) &&
      receipt.reason) ||
    (!d.online && farm.info(id).failure) ||
    ''
  const trip = notice ? effectiveSupplyTrip(notice, d.pilot.supplyTrip) : undefined
  const legacy = notice === supplyWarning && d.pilot.supplyTrip === undefined
  return {
    title: trip?.inputReleased
      ? 'Farm input released. Driving locked.'
      : legacy
        ? 'Voltage or temperature protection triggered. Driving locked.'
        : stopWarning,
    reason: legacy
      ? 'No readings recorded at the time. Check servo temperature, voltage and standstill on site.'
      : reason,
    trip,
  }
}

// Hide floating-point noise such as 6.800000000000001 without rounding
// an out-of-range sample onto an allowed boundary.
export function supplyVoltage(volts: number) {
  const value = Number(volts.toPrecision(12))
  if ((value === 7 && volts < 7) || (value === 8.5 && volts > 8.5)) return String(volts)
  return Number.isInteger(value) ? value.toFixed(1) : String(value)
}

export function supplyReadings({ volts, hottest }: SupplyTrip, tr: Translate) {
  const voltage =
    volts === null
      ? tr('Voltage reading missing')
      : tr(
          volts < 7
            ? 'Low voltage {value} V (minimum 7.0 V)'
            : volts > 8.5
              ? 'High voltage {value} V (maximum 8.5 V)'
              : 'Voltage {value} V',
          { value: supplyVoltage(volts) },
        )
  const temperature =
    hottest === null
      ? tr('Servo temperature reading missing')
      : tr(
          hottest >= 60
            ? 'High peak servo temperature {value} °C (must be below 60 °C)'
            : 'Peak servo temperature {value} °C',
          { value: hottest },
        )
  return tr('When protection triggered · {voltage} · {temperature}.', { voltage, temperature })
}

export function supplyTripText(trip: SupplyTrip, reason: string, tr: Translate) {
  return (
    supplyReadings(trip, tr) +
    ' ' +
    tr(trip.inputReleased ? 'Farm input released. Verify the duck on site.' : reason)
  )
}
