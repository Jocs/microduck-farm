import {
  Activity,
  Camera,
  Check,
  ChevronRight,
  ClipboardCopy,
  Cpu,
  Download,
  FileJson,
  HeartPulse,
  Pause,
  Play,
  Radio,
  Search,
  Share2,
  Thermometer,
  TriangleAlert,
  Wifi,
  Zap,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { measured, sampleAge, tiltAge } from '../../core/feedback'
import { blocker } from '../../core/device'
import {
  type Duck,
  diagnostics,
  jointById,
  jointName,
  readMotion,
  redact,
  shortId,
} from '../../core/protocol'
import { isNative, native } from '../api'
import type { Farm } from '../farm'
import { useLanguage, useTranslation } from '../i18n'
import { Dialog } from '../ui'
import { angleText, Pose } from '../views/Media'
import { ControlAccess, motionLabels } from './MotionReadback'

const rangeCells = Array.from({ length: 16 }, (_, i) => 'r' + Math.floor(i / 4) + 'c' + (i % 4))
export const metric = (value?: number | null, unit = '') =>
  value == null || !Number.isFinite(value) ? 'Unknown' : value + unit
export const voltage = (value: number | null, unit = ' V') =>
  value != null && Number.isFinite(value) ? value.toFixed(1) + unit : '—'
const seen = (age: number) =>
  !Number.isFinite(age)
    ? 'Unknown'
    : age < 1000
      ? Math.floor(age) + ' ms'
      : (age / 1000).toFixed(1) + ' s'
const yes = (v: boolean | null) => (v == null ? 'Unknown' : v ? 'Ready' : 'Unavailable')
export const controller = (d: Duck, farm: Farm) => {
  if (!d.online || (!d.simulated && d.motionReport !== undefined && !readMotion(d, farm.age(d.id))))
    return 'Unknown'
  return d.external || (d.owner ? (farm.owns ? 'You' : 'Other terminal') : 'View only')
}
const decimal = (value: number | null | undefined, unit = '') =>
  value == null || !Number.isFinite(value) ? '—' : +value.toFixed(1) + unit
const degrees = (value: number | null) => (Number.isFinite(value) ? angleText(value) + '°' : '—')
export function Summary({ farm, age, open }: { farm: Farm; age: number; open?: () => void }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const healthy = d.online && age <= 1000 && d.service
  const signals = d.joints.filter((j) => measured(d, j, age))
  const feedbackAge = signals.length ? Math.max(...signals.map((j) => sampleAge(d, j.at, age))) : Infinity
  const showJoints = healthy || (d.feedback && signals.length > 0)
  const driving = farm.localPilot() && farm.owns && healthy
  return (
    <div className="summary">
      <div className="summary-title">
        <h3>
          <HeartPulse />
          {tr('Health')}
        </h3>
        {open && (
          <button className="icon" aria-label={tr('Health details')} onClick={open}>
            <ChevronRight />
          </button>
        )}
      </div>
      <dl className="numbers">
        {(
          [
            [Zap, 'Servo bus voltage', healthy ? voltage(d.volts) : '—'],
            [Thermometer, 'Peak servo temp', healthy ? decimal(d.hottest, ' °C') : '—'],
            [Activity, 'Control loop', healthy ? decimal(d.hz, ' Hz') : '—'],
            [Cpu, 'ZERO temp', d.online && age <= 1000 ? decimal(d.cpuTemp, ' °C') : '—'],
            [Radio, 'Joint feedback', showJoints ? signals.length + '/15' : '—'],
            [Wifi, 'Joint sample age', showJoints && signals.length ? seen(feedbackAge) : '—'],
          ] as const
        ).map(([Icon, k, v]) => (
          <div key={k}>
            <dt>
              <Icon />
              {tr(k)}
            </dt>
            <dd>{tr(v)}</dd>
          </div>
        ))}
      </dl>
      <div className={'ready ' + (driving || (healthy && !blocker(d) && d.ready) ? 'good' : '')}>
        <i className={'dot ' + (!driving && (!healthy || !d.ready) ? 'off' : '')} />
        {tr(
          !d.online
            ? 'Bridge offline'
            : driving
              ? 'Hardware · authorized'
              : farm.localPilot()
                ? 'Hardware · locked'
                : !d.simulated
                  ? 'Hardware · read only'
                  : blocker(d) ||
                    (!healthy
                      ? 'Check motion service'
                      : d.ready
                        ? 'Motion ready'
                        : !d.torque
                          ? 'Torque off'
                          : 'Walking disabled'),
        )}
      </div>
    </div>
  )
}
export function Diagnostic({ farm, close }: { farm: Farm; close: () => void }) {
  const tr = useTranslation()
  const [data] = useState(() => diagnostics(farm.activeDuck, farm.info(), farm.age()))
  const [saved, savedAs] = useState('')
  const [copied, set] = useState(false)
  const [error, fail] = useState('')
  const file = 'microduck-' + shortId(farm.current) + '.json'
  const action = async (kind: string) => {
    fail('')
    const f = new File([data], file, { type: 'application/json' })
    try {
      if (kind === 'copy') {
        await navigator.clipboard.writeText(data)
        set(true)
      } else if (kind === 'download') {
        if (isNative()) {
          savedAs(await native<string>('export_diagnostics', { data }))
          return
        }
        const a = document.createElement('a')
        a.href = URL.createObjectURL(f)
        a.download = file
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 1200)
      } else await navigator.share({ files: [f] })
    } catch (e) {
      if ((e as Error).name !== 'AbortError')
        fail('This device blocked the action. Select text in the preview to copy it.')
    }
  }
  return (
    <Dialog title={tr('Diagnostic preview')} close={close} wide>
      <p>
        {tr(
          'Review the redacted report for {name}. Network addresses, credentials and video are excluded.',
          { name: farm.selected?.name || '' },
        )}
      </p>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable JSON requires keyboard scrolling and selection. */}
      <pre className="report" tabIndex={0}>
        {data}
      </pre>
      <div className="row">
        <button className="button primary" onClick={() => void action('download')}>
          <Download />
          {tr('Save JSON')}
        </button>
        <button className="button" onClick={() => void action('copy')}>
          <ClipboardCopy />
          {tr(copied ? 'Copied' : 'Copy')}
        </button>
        {navigator.canShare?.({ files: [new File([data], file, { type: 'application/json' })] }) && (
          <button className="button" onClick={() => void action('share')}>
            <Share2 />
            {tr('Share')}
          </button>
        )}
      </div>
      {saved && (
        <p role="status">
          {tr('Saved')} {saved} {tr('in Documents or Downloads.')}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {tr(error)}
        </p>
      )}
    </Dialog>
  )
}
function withEventIds(entries: Duck['logs']) {
  const seen = new Map<string, number>()
  return entries.map((e) => {
    const fingerprint = e.time + '-' + e.source + '-' + e.text
    const count = (seen.get(fingerprint) || 0) + 1
    seen.set(fingerprint, count)
    return { ...e, key: fingerprint + '-' + count }
  })
}
export function Logs({ farm, exportData }: { farm: Farm; exportData: () => void }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const language = useLanguage()
  const [level, filter] = useState('All levels')
  const [source, set] = useState('All sources')
  const [frozen, pause] = useState<Duck['logs']>()
  const [q, search] = useState('')
  const logs = useMemo(
    () =>
      withEventIds(frozen || d.logs)
        .filter(
          (e) =>
            (level === 'All levels' || e.level === level) &&
            (source === 'All sources' || e.source === source) &&
            (e.text.toLowerCase().includes(q.toLowerCase()) ||
              tr(redact(e.text)).toLowerCase().includes(q.toLowerCase())),
        )
        .slice()
        .reverse(),
    [frozen, d.logs, level, source, q, tr],
  )
  return (
    <section className="block stack">
      <div className="row between">
        <h3>
          <Activity />
          {farm.selected?.name} {tr('events')}
        </h3>
        <button className="button small" onClick={exportData}>
          <FileJson />
          {tr('Export diagnostics')}
        </button>
      </div>
      <div className="row filters">
        <label className="search">
          <Search size={18} />
          <input
            type="search"
            placeholder={tr('Search events')}
            aria-label={tr('Search events')}
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label={tr('Log level')} value={level} onChange={(e) => filter(e.target.value)}>
          {['All levels', 'info', 'warning', 'error'].map((v) => (
            <option key={v} value={v}>
              {tr(v)}
            </option>
          ))}
        </select>
        <select aria-label={tr('Event source')} value={source} onChange={(e) => set(e.target.value)}>
          {['All sources', 'device', 'motion', 'sensor', 'camera', 'gamepad', 'bridge', 'network'].map(
            (v) => (
              <option key={v} value={v}>
                {tr(v)}
              </option>
            ),
          )}
        </select>
        <button className="button small" onClick={() => pause(frozen ? undefined : d.logs)}>
          {frozen ? (
            <>
              <Play />
              {tr('Resume')}
            </>
          ) : (
            <>
              <Pause />
              {tr('Pause')}
            </>
          )}
        </button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The event history can exceed the viewport. */}
      <section className="log-box" aria-label={tr('Filtered event log')} tabIndex={0}>
        {logs.map((e) => (
          <div key={e.key} className={'log-line ' + e.level}>
            <time>
              {e.time > 1e12
                ? new Date(e.time).toLocaleTimeString(language, { hour12: false })
                : '+' + Math.max(0, (e.time - (d.simulated ? d.boot : 0)) / 1000).toFixed(2) + 's'}
            </time>
            <strong>{tr(e.source)}</strong>
            <span>{tr(e.level)}</span>
            <p>{tr(redact(e.text))}</p>
          </div>
        ))}
        {!logs.length && <p>{tr('No matching events.')}</p>}
      </section>
      <small>
        {logs.length} {tr('events · newest first ·')} {tr(frozen ? 'paused' : 'live')}{' '}
        {tr('· up to 1,000 local events')}
      </small>
    </section>
  )
}
function List({ entries }: { entries: Array<[string, React.ReactNode]> }) {
  const tr = useTranslation()
  return (
    <dl className="readings">
      {entries.map(([l, v]) => (
        <div key={l}>
          <dt>{tr(l)}</dt>
          <dd>{typeof v === 'string' ? tr(v) : v}</dd>
        </div>
      ))}
    </dl>
  )
}
export function Health({
  farm,
  exportData,
  upgrade,
}: {
  farm: Farm
  exportData: () => void
  upgrade: (panel: 'install' | 'enroll') => void
}) {
  const tr = useTranslation()
  const d = farm.activeDuck,
    info = farm.info()
  const [focus, setFocus] = useState(0)
  const view = useRef<HTMLDivElement>(null)
  const locate = (id: number) => {
    setFocus(focus === id ? 0 : id)
    if (focus !== id && view.current) {
      const rect = view.current.getBoundingClientRect()
      const sticky = document.querySelector('.sticky-head')
      const head = sticky
        ? sticky.getBoundingClientRect().height + (parseFloat(getComputedStyle(sticky).top) || 0)
        : 0
      if (rect.top < head + 8 || rect.bottom > innerHeight - 10) {
        window.scrollBy({
          top: rect.top - head - Math.max(12, (innerHeight - head - rect.height) / 3),
          behavior: 'instant',
        })
      }
    }
  }
  const [filtered, filter] = useState(false)
  const age = farm.age()
  const stale = age > 1000 || !d.online
  const summaryExpired = !d.simulated && stale
  const known = d.joints.some((j) => measured(d, j, age))
  const report = readMotion(d, age)
  const labels = motionLabels(report)
  const showMotion = !d.simulated && !(d.bridge === '0.1.0' && d.motionReport === undefined)
  const motion: [string, string][] = showMotion
    ? [
        ['HOME position', labels.home],
        ['Walking policy', labels.policy],
        ['Autonomous behavior', labels.behavior],
        ['Joystick mode', labels.mode],
        [
          farm.localPilot() ? 'Active input' : 'Console input',
          report?.controlled && farm.owns && d.pilot?.input ? 'Farm' : labels.input,
        ],
        ['Physical gamepad', labels.gamepad],
      ]
    : []
  const tof = !summaryExpired && d.tof?.length && d.tof.every(Number.isFinite) ? d.tof : null
  const imuAge = tiltAge(d, age)
  const volts = d.joints.flatMap((j) =>
    j.volt != null && sampleAge(d, j.at, age) <= 1000 ? [j.volt] : [],
  )
  const hasCurrent = d.joints.some((j) => j.currentMa != null)
  const hasSpeed = d.joints.some((j) => j.rpm != null)
  const rows = d.joints
    .map((j) => {
      const delay = sampleAge(d, j.at, age)
      const expired = delay > 1000 || (stale && !d.feedback)
      const status = !d.online
        ? 'Offline'
        : j.actual == null
          ? 'No feedback'
          : expired
            ? 'Stale'
            : j.temp != null && (j.temp >= 60 || (d.fault === 'High temperature' && j.temp === d.hottest))
              ? 'High'
              : ''
      // Older Bridges expose summary values without individual timestamps.
      const hide = !d.simulated && (d.feedback ? expired : stale)
      return { j, delay, status, hide }
    })
    .filter(({ status }) => !filtered || status)
  const on = !!d.viewers.length
  return (
    <div className="health stack">
      <div className="health-head block">
        <Summary farm={farm} age={age} />
        <div className="stack">
          <h3>
            {stale ? <TriangleAlert /> : <Check />}
            {tr(stale ? 'Stale feedback' : d.simulated ? 'Simulated telemetry' : 'Bridge telemetry')}
          </h3>
          <p>
            {tr('Control ·')} {tr(controller(d, farm))}.{' '}
            {tr(
              d.simulated
                ? 'Values are virtual measurements.'
                : farm.localPilot()
                  ? 'Use the Control tab to authorize one session on this Mac.'
                  : 'Only reported values are shown. Hardware movement stays locked.',
            )}
          </p>
          <button className="button small" onClick={exportData}>
            <FileJson />
            {tr('Export diagnostics')}
          </button>
        </div>
      </div>
      <section className="block stack">
        <div className="row between">
          <h3>
            <Activity />
            {tr('15 joint signals')}
          </h3>
          <label className="checkbox">
            <input type="checkbox" checked={filtered} onChange={(e) => filter(e.target.checked)} />
            {tr('Only issues')}
          </label>
        </div>
        <div className="joints">
          <div className="joint-pose" ref={view}>
            <Pose d={d} focus={focus} summaryAge={age} />
            <span>
              {focus
                ? tr('Joint') + ' ' + focus + ' · ' + tr(jointName(focus))
                : tr('Select a joint to locate it')}
              {jointById[focus]?.axis === null && ' · ' + tr('Fixed in 3D')}
            </span>
          </div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keep horizontal scroll operable by keyboard on narrow screens. */}
          <section className="scroll-table" aria-label={tr('Joint measurements')} tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {[
                    'Joint',
                    'Angle',
                    'Target',
                    'Δ',
                    'Temp',
                    'Volts',
                    'Torque',
                    'Age',
                    ...(hasSpeed ? ['RPM'] : []),
                    ...(hasCurrent ? ['mA'] : []),
                  ].map((v) => (
                    <th key={v}>{tr(v)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ j, delay, status, hide }) => (
                  <tr key={j.id} className={focus === j.id ? 'selected' : status ? 'problem' : ''}>
                    <td>
                      <button
                        className="joint"
                        aria-pressed={focus === j.id}
                        onClick={() => locate(j.id)}
                      >
                        {j.id} {tr(jointName(j.id))} {status && <small>{tr(status)}</small>}
                      </button>
                    </td>
                    <td>{hide ? '—' : degrees(j.actual)}</td>
                    <td>{hide ? '—' : degrees(j.target)}</td>
                    <td>
                      {hide || j.target == null || j.actual == null ? '—' : degrees(j.actual - j.target)}
                    </td>
                    <td>{hide ? '—' : decimal(j.temp, '°C')}</td>
                    <td>{hide ? '—' : voltage(j.volt, '')}</td>
                    <td>{tr(hide || j.torque == null ? '—' : j.torque ? 'On' : 'Off')}</td>
                    <td>{tr(j.actual == null ? '—' : seen(delay))}</td>
                    {hasSpeed && <td>{hide ? '—' : decimal(j.rpm)}</td>}
                    {hasCurrent && <td>{hide ? '—' : decimal(j.currentMa)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered && !rows.length && <p className="empty-log">{tr('No joint issues reported.')}</p>}
          </section>
        </div>
        <small>
          {tr(
            known
              ? 'Δ = measured − target. Bus voltage is the median of reporting servos.'
              : d.feedback !== undefined
                ? 'Waiting for measured joint angles. Check robotd and calibration on the ZERO.'
                : 'Individual angles unavailable from the device summary. No target pose substituted.',
          )}
        </small>
      </section>
      <div className={'readout-grid' + (showMotion ? ' with-motion' : '')}>
        <section className="block zero-services" aria-label={tr('ZERO & services')}>
          <h3>
            <Cpu />
            {tr('ZERO & services')}
          </h3>
          {!d.simulated && <ControlAccess farm={farm} upgrade={upgrade} actionsOnly />}
          <List
            entries={[
              ['Firmware', d.firmware],
              ['Device app', d.app],
              ['Bridge', d.bridge + ' · ' + (d.online ? 'online' : 'offline')],
              ['Motion service', summaryExpired ? 'Unknown' : d.service ? 'Online' : 'Unavailable'],
              ['Policy', summaryExpired ? 'Unknown' : d.model || 'Unknown'],
              ...motion,
              ['Uptime', summaryExpired ? '—' : metric(d.uptime, ' s')],
              ['CPU', stale ? '—' : decimal(d.cpu, '%')],
              ['ZERO temp', stale ? '—' : decimal(d.cpuTemp, ' °C')],
              ['Control loop', stale ? '—' : decimal(d.hz, ' Hz')],
              ['Lowest servo voltage', volts.length ? voltage(Math.min(...volts)) : '—'],
              [
                'Servos online',
                stale || d.reportedJoints === null
                  ? '—'
                  : (d.reportedJoints ?? d.joints.filter((j) => j.actual != null).length) + '/15',
              ],
            ]}
          />
          {showMotion && !report && <small>{tr('No current reading from a supported console.')}</small>}
        </section>
        <section className="block">
          <h3>
            <Radio />
            {tr('IMU & range')}
          </h3>
          <List
            entries={[
              ['Body IMU', stale && imuAge > 1000 ? 'Unknown' : yes(d.imu)],
              ['Sample age', seen(imuAge)],
              [
                'Pitch / roll',
                imuAge <= 1000
                  ? degrees(d.pose.lean) + ' / ' + degrees(d.simulated ? d.pose.roll : -d.pose.roll)
                  : 'Unknown',
              ],
              ['Head IMU', summaryExpired ? 'Unknown' : yes(d.headImu)],
              [
                'Balance',
                stale || !(d.simulated ? d.imu : d.safetyReported)
                  ? 'Unknown'
                  : d.lifted
                    ? 'Lifted'
                    : d.fall
                      ? 'Fallen'
                      : 'Upright',
              ],
              ['ToF', tof ? tr('Nearest') + ' ' + Math.min(...tof) + ' mm' : 'Optional · unavailable'],
            ]}
          />
          {tof && (
            <div className="tof">
              {tof.map((n, i) => (
                <div
                  key={rangeCells[i]}
                  style={{ backgroundColor: 'hsl(163 55% ' + Math.min(93, 63 + n / 65) + '%)' }}
                >
                  {n}
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="block">
          <h3>
            <Camera />
            {tr('Camera')}
          </h3>
          <List
            entries={[
              [
                'Status',
                stale
                  ? 'Disconnected'
                  : d.camera
                    ? (
                        {
                          off: 'Preview off',
                          opening: 'Waiting for first frame',
                          on: 'Streaming',
                          failed: 'Camera unavailable',
                        } as const
                      )[d.camera]
                    : !d.simulated
                      ? 'Source unverified'
                      : d.fault === 'Camera busy'
                        ? 'Busy'
                        : d.fault === 'Frozen video'
                          ? 'Frozen'
                          : on
                            ? 'Streaming'
                            : 'Preview off',
              ],
              [
                d.camera ? 'Source' : 'Viewers',
                d.camera
                  ? 'On demand · mediad'
                  : d.viewers
                      .map((id) =>
                        id === farm.sid ? tr('This terminal') : tr('Terminal') + ' ' + id.slice(-4),
                      )
                      .join(', ') || (d.simulated ? 'None' : 'Unknown'),
              ],
              [
                'Behavior',
                !d.simulated
                  ? labels.behavior
                  : d.mode === 'Laser' || d.mode === 'Person' || d.mode === 'Football'
                    ? d.mode
                    : 'None',
              ],
              [
                'Rate',
                on && farm.viewingCamera() ? metric(farm.demo ? d.fps : info.frameRate, ' fps') : '—',
              ],
              [
                'Frame age',
                on && farm.viewingCamera()
                  ? seen(
                      farm.demo
                        ? d.now - d.frame
                        : info.videoAt
                          ? performance.now() - info.videoAt
                          : Infinity,
                    )
                  : '—',
              ],
            ]}
          />
        </section>
        <section className="block connection-readings">
          <h3>
            <Wifi />
            {tr('Connection')}
          </h3>
          <List
            entries={[
              ['Path', info.route],
              ['Link', info.state],
              ['Round trip', metric(info.delay, ' ms')],
              ['Session', Math.round((Date.now() - info.since) / 1000) + ' s'],
              ['Video', info.bitrate + ' kbps'],
              ['Time on relay', metric(info.relayPercent, ' %')],
              ['Last failure', info.failure || 'None'],
              ['Out of order', d.simulated ? d.missed : 'Unknown'],
              ['Sample age', seen(age)],
            ]}
          />
        </section>
      </div>
    </div>
  )
}
