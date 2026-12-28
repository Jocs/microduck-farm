import { Activity, ChevronRight } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { jointName } from '../../../core/protocol'
import type { Farm } from '../../farm'
import { useTranslation } from '../../i18n'
import { Dialog, Portrait } from '../../ui'
import { DetailRow } from './Detail'

type Reading = { id: number; angle: string; temperature: string; issue: string }
type Props = {
  farm: Farm
  voltage: string
  temperature: string
  updated: string
  signals: number
  readings: Reading[]
  joints: ReactNode
  children: ReactNode
}

export function HealthOverview({
  farm,
  voltage,
  temperature,
  updated,
  signals,
  readings,
  joints,
  children,
}: Props) {
  const tr = useTranslation()
  const [open, show] = useState(false)
  const stale = farm.age() > 1000
  const issue = readings.find((r) => r.issue)
  return (
    <>
      <div className="ios-columns ios-health">
        <div>
          <h3 className="ios-tablet">{tr('Key readings')}</h3>
          <div className="ios-summary">
            <span>
              <Activity size={17} />
              {tr(farm.demo ? 'Simulated telemetry' : 'Bridge telemetry')}
            </span>
            <dl>
              <div>
                <dt>{tr('Servo bus voltage')}</dt>
                <dd>
                  {voltage} <span>V</span>
                </dd>
              </div>
              <div>
                <dt>{tr('Peak servo temp')}</dt>
                <dd>
                  {temperature} <span>°C</span>
                </dd>
              </div>
            </dl>
            <small className={stale ? 'expired' : ''}>
              {tr(stale ? 'Stale feedback' : 'Updated {age} ago', { age: updated })}
            </small>
            <Portrait skin={farm.activeProfile.skin} front />
          </div>
        </div>
        <div>
          <h3>{tr('Device details')}</h3>
          <div className="ios-group">
            <DetailRow
              icon={<Activity />}
              title={tr('Joint signals')}
              alert={!!issue}
              value={signals + ' / 15' + (issue ? ' · ' + tr(issue.issue) : '')}
              onClick={() => show(true)}
            />
            {children}
          </div>
        </div>
      </div>
      <section className="ios-tablet ios-joints">
        <div className="row between">
          <h2>{tr('Joint feedback')}</h2>
          <button className="ios-text" onClick={() => show(true)}>
            {tr('View details')}
            <ChevronRight size={16} />
          </button>
        </div>
        <div>
          {['Right leg', 'Left leg', 'Head & neck'].map((part, i) => (
            <div className="ios-group" key={part}>
              <h3>{tr(part)}</h3>
              {readings.slice(i * 5, i * 5 + 5).map((r) => (
                <div className={'ios-joint' + (r.issue ? ' attention' : '')} key={r.id}>
                  <code>{r.id}</code>
                  <span>{tr(jointName(r.id))}</span>
                  <b>{r.issue && r.angle === '—' ? tr(r.issue) : r.angle}</b>
                  <small>{r.temperature}</small>
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>
      {open && (
        <Dialog title={tr('Joint signals')} close={() => show(false)} wide>
          {joints}
        </Dialog>
      )}
    </>
  )
}
