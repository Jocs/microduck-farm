import { useMemo, useRef, useState } from 'react'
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
import { diagnostics, jointNames, redact, shortId, type Duck } from '../../core/protocol'
import { blocker } from '../../core/device'
import { isNative, native } from '../api'
import { Dialog } from '../ui'
import { Pose } from '../views/Media'
import type { Farm } from '../farm'

const rangeCells = Array.from({ length: 16 }, (_, i) => 'r' + Math.floor(i / 4) + 'c' + (i % 4))
export const metric = (value?: number | null, unit = '') =>
  value == null || !Number.isFinite(value) ? 'Unknown' : value + unit
const seen = (age: number) =>
  !Number.isFinite(age)
    ? 'Unknown'
    : age < 1000
      ? Math.floor(age) + ' ms'
      : (age / 1000).toFixed(1) + ' s'
const yes = (v: boolean | null) => (v == null ? 'Unknown' : v ? 'Ready' : 'Unavailable')
export const controller = (d: Duck, farm: Farm) =>
  d.external || (!d.online ? 'Unknown' : d.owner ? (farm.owns ? 'You' : 'Other terminal') : 'View only')
export const count = (d: Duck) =>
  d.reportedJoints === null
    ? 'Unknown'
    : (d.reportedJoints ?? d.joints.filter((j) => j.actual !== null).length) + '/15'
export function Summary({ farm, open }: { farm: Farm; open?: () => void }) {
  const d = farm.activeDuck
  const healthy = d.online && farm.age() <= 1000 && d.service
  return (
    <div className="summary">
      <div className="summary-title">
        <h3>
          <HeartPulse />
          Health
        </h3>
        {open && (
          <button className="icon" aria-label="Health details" onClick={open}>
            <ChevronRight />
          </button>
        )}
      </div>
      <dl className="numbers">
        {(
          [
            [Zap, 'Voltage', metric(d.volts, ' V')],
            [Thermometer, 'Peak temp', metric(d.hottest, ' °C')],
            [Activity, 'Joints', count(d)],
            [Wifi, 'Feedback', seen(farm.age())],
          ] as const
        ).map(([Icon, k, v]) => (
          <div key={k}>
            <dt>
              <Icon />
              {k}
            </dt>
            <dd>{healthy || k === 'Feedback' ? v : '—'}</dd>
          </div>
        ))}
      </dl>
      <div className={'ready ' + (healthy && !blocker(d) && d.ready ? 'good' : '')}>
        <i className={'dot ' + (!healthy || !d.ready ? 'off' : '')} />
        {!d.online
          ? 'Bridge offline'
          : !d.simulated
            ? 'Hardware · read only'
            : blocker(d) ||
              (!healthy
                ? 'Check motion service'
                : d.ready
                  ? 'Motion ready'
                  : !d.torque
                    ? 'Torque off'
                    : 'Walking disabled')}
      </div>
    </div>
  )
}
export function Diagnostic({ farm, close }: { farm: Farm; close: () => void }) {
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
    <Dialog title="Diagnostic preview" close={close} wide>
      <p>
        Review the redacted report for {farm.selected?.name}. Network addresses, credentials and video are
        excluded.
      </p>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable JSON requires keyboard scrolling and selection. */}
      <pre className="report" tabIndex={0}>
        {data}
      </pre>
      <div className="row">
        <button className="button primary" onClick={() => void action('download')}>
          <Download />
          Save JSON
        </button>
        <button className="button" onClick={() => void action('copy')}>
          <ClipboardCopy />
          {copied ? 'Copied' : 'Copy'}
        </button>
        {navigator.canShare?.({ files: [new File([data], file, { type: 'application/json' })] }) && (
          <button className="button" onClick={() => void action('share')}>
            <Share2 />
            Share
          </button>
        )}
      </div>
      {saved && <p role="status">Saved {saved} in Documents or Downloads.</p>}
      {error && (
        <p role="alert" className="error">
          {error}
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
  const d = farm.activeDuck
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
            e.text.toLowerCase().includes(q.toLowerCase()),
        )
        .slice()
        .reverse(),
    [frozen, d.logs, level, source, q],
  )
  return (
    <section className="block stack">
      <div className="row between">
        <h3>
          <Activity />
          {farm.selected?.name} events
        </h3>
        <button className="button small" onClick={exportData}>
          <FileJson />
          Export diagnostics
        </button>
      </div>
      <div className="row filters">
        <label className="search">
          <Search size={18} />
          <input
            type="search"
            placeholder="Search events"
            aria-label="Search events"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label="Log level" value={level} onChange={(e) => filter(e.target.value)}>
          {['All levels', 'info', 'warning', 'error'].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select aria-label="Event source" value={source} onChange={(e) => set(e.target.value)}>
          {['All sources', 'device', 'motion', 'sensor', 'camera', 'gamepad', 'bridge', 'network'].map(
            (v) => (
              <option key={v}>{v}</option>
            ),
          )}
        </select>
        <button className="button small" onClick={() => pause(frozen ? undefined : d.logs)}>
          {frozen ? (
            <>
              <Play />
              Resume
            </>
          ) : (
            <>
              <Pause />
              Pause
            </>
          )}
        </button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The event history can exceed the viewport. */}
      <section className="log-box" aria-label="Filtered event log" tabIndex={0}>
        {logs.map((e) => (
          <div key={e.key} className={'log-line ' + e.level}>
            <time>
              {e.time > 1e12
                ? new Date(e.time).toLocaleTimeString([], { hour12: false })
                : '+' + Math.max(0, (e.time - (d.simulated ? d.boot : 0)) / 1000).toFixed(2) + 's'}
            </time>
            <strong>{e.source}</strong>
            <span>{e.level}</span>
            <p>{redact(e.text)}</p>
          </div>
        ))}
        {!logs.length && <p>No matching events.</p>}
      </section>
      <small>
        {logs.length} events · newest first · {frozen ? 'paused' : 'live'} · up to 1,000 local events
      </small>
    </section>
  )
}
function List({ entries }: { entries: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="readings">
      {entries.map(([l, v]) => (
        <div key={l}>
          <dt>{l}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
export function Health({ farm, exportData }: { farm: Farm; exportData: () => void }) {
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
  const known = d.simulated || d.joints.some((j) => j.actual !== null)
  const on = !!d.viewers.length
  return (
    <div className="health stack">
      <div className="health-head block">
        <Summary farm={farm} />
        <div className="stack">
          <h3>
            {stale ? <TriangleAlert /> : <Check />}
            {stale ? 'Stale feedback' : d.simulated ? 'Simulated telemetry' : 'Bridge telemetry'}
          </h3>
          <p>
            Control · {controller(d, farm)}.{' '}
            {d.simulated
              ? 'Values are virtual measurements.'
              : 'Only reported values are shown. Hardware movement stays locked.'}
          </p>
          <button className="button small" onClick={exportData}>
            <FileJson />
            Export diagnostics
          </button>
        </div>
      </div>
      <section className="block stack">
        <div className="row between">
          <h3>
            <Activity />
            15 joints
          </h3>
          <label className="checkbox">
            <input type="checkbox" checked={filtered} onChange={(e) => filter(e.target.checked)} />
            Only issues
          </label>
        </div>
        <div className="joints">
          <div className="joint-pose" ref={view}>
            <Pose d={d} focus={focus} stale={stale} />
            <span>
              {focus
                ? 'Joint ' + focus + ' · ' + jointNames[d.joints.findIndex((j) => j.id === focus)]
                : 'Select a joint to locate it'}
            </span>
          </div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keep horizontal scroll operable by keyboard on narrow screens. */}
          <section className="scroll-table" aria-label="Joint measurements" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {['Joint', 'Angle', 'Target', 'Δ', 'Temp', 'Volts', 'Torque', 'Age'].map((v) => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.joints.map((j, i) => {
                  const delay = age + d.sampled - j.at
                  const status = !d.online
                    ? 'Offline'
                    : j.actual == null
                      ? 'No feedback'
                      : stale || delay > 1000
                        ? 'Stale'
                        : d.fault === 'High temperature' && j.temp != null && j.temp === d.hottest
                          ? 'High'
                          : ''
                  return filtered && !status ? null : (
                    <tr key={j.id} className={focus === j.id ? 'selected' : status ? 'problem' : ''}>
                      <td>
                        <button
                          className="joint"
                          aria-pressed={focus === j.id}
                          onClick={() => locate(j.id)}
                        >
                          {j.id} {jointNames[i]} {status && <small>{status}</small>}
                        </button>
                      </td>
                      <td>{j.actual?.toFixed(1) ?? '—'}°</td>
                      <td>{j.target?.toFixed(1) ?? '—'}°</td>
                      <td>
                        {j.target == null || j.actual == null ? '—' : (j.target - j.actual).toFixed(1)}
                      </td>
                      <td>{j.temp == null ? '—' : j.temp + '°C'}</td>
                      <td>{j.volt ?? '—'}</td>
                      <td>{j.torque == null ? '—' : j.torque ? 'On' : 'Off'}</td>
                      <td>{j.actual == null ? '—' : seen(delay)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {filtered &&
              known &&
              !stale &&
              d.joints.every((j) => j.actual !== null) &&
              d.fault !== 'High temperature' && <p className="empty-log">No joint issues reported.</p>}
          </section>
        </div>
        <small>
          {known
            ? 'Feedback in degrees. Voltage is the median of reporting servos.'
            : 'Individual angles unavailable from the device summary. No target pose substituted.'}
        </small>
      </section>
      <div className="readout-grid">
        <section className="block">
          <h3>
            <Cpu />
            ZERO & services
          </h3>
          <List
            entries={[
              ['Firmware', d.firmware],
              ['Device app', d.app],
              ['Bridge', d.bridge + ' · ' + (d.online ? 'online' : 'offline')],
              ['Motion service', d.service ? 'Online' : 'Unavailable'],
              ['Policy', d.model || 'Unknown'],
              ['Uptime', metric(d.uptime, ' s')],
              ['CPU', metric(d.cpu, '%') + ' · ' + metric(d.cpuTemp, ' °C')],
              ['Control frequency', metric(d.hz, ' Hz')],
            ]}
          />
        </section>
        <section className="block">
          <h3>
            <Radio />
            IMU & range
          </h3>
          <List
            entries={[
              ['Body IMU', yes(d.imu)],
              ['Sample age', d.imu ? seen(age) : 'Unknown'],
              [
                'Pitch / roll',
                d.imu && d.simulated
                  ? d.pose.lean.toFixed(1) + '° / ' + d.pose.roll.toFixed(1) + '°'
                  : 'Unknown',
              ],
              ['Head IMU', yes(d.headImu)],
              [
                'Balance',
                !d.imu || !d.simulated ? 'Unknown' : d.lifted ? 'Lifted' : d.fall ? 'Fallen' : 'Upright',
              ],
              ['ToF', d.tof ? 'Nearest ' + Math.min(...d.tof) + ' mm' : 'Optional · unavailable'],
            ]}
          />
          {d.tof && (
            <div className="tof">
              {d.tof.map((n, i) => (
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
            Camera
          </h3>
          <List
            entries={[
              [
                'Status',
                stale
                  ? 'Disconnected'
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
                'Viewers',
                d.viewers
                  .map((id) => (id === farm.sid ? 'This terminal' : 'Terminal ' + id.slice(-4)))
                  .join(', ') || 'None',
              ],
              [
                'Behavior',
                d.mode === 'Laser' || d.mode === 'Person' || d.mode === 'Football' ? d.mode : 'None',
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
        <section className="block">
          <h3>
            <Wifi />
            Connection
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
