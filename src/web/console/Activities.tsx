import {
  AudioLines,
  Bluetooth,
  Check,
  ChevronRight,
  Gamepad2,
  Goal,
  Hand,
  Music2,
  OctagonX,
  Orbit,
  Radio,
  RefreshCw,
  ScanFace,
  Search,
  Target,
  TriangleAlert,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { blocker, choirBlock, padSteps } from '../../core/device'
import { type Failure, failures, type Mode, modes, shortId } from '../../core/protocol'
import { noteAt, tempo } from '../../core/score'
import { isIOS } from '../api'
import { DocsLink } from './DocsLink'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import { Dialog, Feedback, Portrait } from '../ui'
import { Pose } from '../views/Media'
import { Pitch, Spot, spot } from './Football'

export type Panel =
  | 'controller'
  | 'chorus'
  | 'faults'
  | 'modes'
  | 'relax'
  | 'report'
  | 'actions'
  | 'take'
  | 'settings'
  | 'add'
  | 'reset'
  | 'remove'
  | 'help'
  | 'install'
  | 'enroll'
  | ''
export type Props = { farm: Farm; close: () => void }
let audio: AudioContext | undefined
const playing = new Set<GainNode>()
function silence() {
  for (const level of playing) level.disconnect()
  playing.clear()
}
function tone(key: number, part = 1) {
  if (audio?.state !== 'running' || !key) return
  const wave = audio.createOscillator(),
    level = audio.createGain(),
    now = audio.currentTime
  wave.type = part === 2 ? 'triangle' : 'sine'
  wave.frequency.setValueAtTime(440 * 2 ** ((key - 69) / 12), now)
  wave.frequency.exponentialRampToValueAtTime(440 * 2 ** ((key - 68.82) / 12), now + 0.13)
  level.gain.setValueAtTime(0.0001, now)
  level.gain.exponentialRampToValueAtTime(0.075, now + 0.015)
  level.gain.exponentialRampToValueAtTime(0.0001, now + 0.31)
  wave.connect(level)
  level.connect(audio.destination)
  playing.add(level)
  wave.onended = () => {
    level.disconnect()
    playing.delete(level)
  }
  wave.start()
  wave.stop(now + 0.34)
}
function audioContext() {
  if (!audio || audio.state === 'closed') audio = new AudioContext()
  return audio
}

// Opening a cold output device can block the UI for longer than a control
// lease. Prepare it before claiming the simulator, without enabling playback.
export async function prepareChirp(farm: Farm) {
  if (!farm.demo || farm.owns || (audio && audio.state !== 'closed')) return
  try {
    await audioContext().suspend()
  } catch {
    // Audio is optional. Only report failures after an explicit sound request.
  }
}

export function sound(farm: Farm, on: boolean) {
  if (!farm.demo) return
  farm.audioIssue = ''
  if (!on) {
    silence()
    farm.allowAudio = false
    return
  }
  const failed = () => {
    farm.audioIssue = 'Audio unavailable. Check playback permissions and try again.'
    farm.allowAudio = false
  }
  try {
    const ready = audioContext().resume()
    farm.allowAudio = true
    void ready.catch(failed)
  } catch {
    failed()
  }
}
export function useScore(farm: Farm) {
  const played = useRef(new Map<string, string>())
  useEffect(() => {
    const play = () => {
      if (!farm.allowAudio || !farm.demo || audio?.state !== 'running') return
      for (const d of farm.ducks.values()) {
        const id = d.id,
          c = d.choir
        if (c && c.count > 1 && d.phase.startsWith('Singing')) {
          const key = c.group + '-' + c.beat
          if (played.current.get(id) !== key) {
            played.current.set(id, key)
            tone(noteAt(c.part, c.beat), c.part)
          }
        }
        if (d.action === 'Chirp' && played.current.get(id) !== String(d.actionAt)) {
          played.current.set(id, String(d.actionAt))
          tone(79)
          setTimeout(() => {
            if (farm.allowAudio && farm.ducks.get(id)?.action === 'Chirp') tone(84)
          }, 128)
        }
      }
    }
    const unsubscribe = farm.subscribe(play)
    return () => {
      unsubscribe()
      silence()
    }
  }, [farm])
}
const modesInfo = {
  Explore: [Orbit, 'Turn at obstacles using fresh ToF readings. A stick temporarily takes over.'],
  Laser: [Target, 'Drag a red point across the floor. Watch the head turn before the feet follow.'],
  Person: [ScanFace, 'Start with head tracking only. Walking needs its own confirmation.'],
  Football: [
    Goal,
    'Set the ball on a clear pitch. Watch your duck find it, line up and kick on its own.',
  ],
} as const
const artwork = { Explore: 'explore', Laser: 'laser', Football: 'football' } as const
export type Mission = keyof typeof artwork
export function Modes({ farm, close, preset }: Props & { preset?: Mission }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const [mode, select] = useState<Mode>(preset || 'Explore')
  const [position, place] = useState(2)
  const [confirm, check] = useState(false)
  const [busy, setBusy] = useState(false)
  const canClaim = farm.demo && !d.owner && !farm.blocked.size
  const issue = !d.simulated
    ? 'Unverified firmware commands. Hardware movement is locked.'
    : !farm.owns && !canClaim
      ? 'Take control before starting.'
      : d.mode
        ? 'End the current activity first.'
        : !d.walk && mode !== 'Person'
          ? 'Enable walking first.'
          : mode === 'Explore' && !d.tof
            ? 'ToF feedback required.'
            : blocker(d)
  const title = mode === 'Football' ? 'Auto soccer' : mode === 'Laser' ? 'Laser chase' : mode
  const start = async () => {
    if (busy || !confirm || issue) return
    setBusy(true)
    try {
      if (!farm.owns) {
        void prepareChirp(farm)
        await farm.send('claim', { confirm: true })
        return
      }
      const location = mode === 'Football' ? spot(position) : {}
      const result = await farm.send('mode', { value: mode, confirm, ...location })
      if (result.stage === 'executed') close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={tr(preset ? title : 'Activities')} close={close}>
      {preset ? (
        <div className="mission-preview">
          <img alt="" width="800" height="720" src={'/media/' + artwork[preset] + '-art.webp'} />
          <div>
            <strong>
              {farm.selected?.name} {tr('· Simulated')}
            </strong>
            <p>{tr(modesInfo[preset][1])}</p>
          </div>
        </div>
      ) : (
        <>
          <p>
            {tr('Choose one behavior for {name}. Stop it before switching.', {
              name: farm.selected?.name || '',
            })}
          </p>
          <div className="modes">
            {modes
              .filter((m) => m !== 'Football' || (farm.demo && d.simulated))
              .map((m) => {
                const [Icon, desc] = modesInfo[m]
                return (
                  <button
                    key={m}
                    aria-pressed={mode === m}
                    onClick={() => {
                      select(m)
                      check(false)
                    }}
                  >
                    <Icon />
                    <span>
                      <strong>{tr(m === 'Football' ? 'Auto soccer' : m)}</strong>
                      <small>{tr(desc)}</small>
                    </span>
                  </button>
                )
              })}
          </div>
        </>
      )}
      {mode === 'Football' && <Spot index={position} select={place} />}
      {issue ? (
        <div className="callout">
          <TriangleAlert />
          {tr(issue)}
        </div>
      ) : (
        <label className="checkbox">
          <input type="checkbox" checked={confirm} onChange={(e) => check(e.target.checked)} />
          {tr('The simulated area is clear, level and supervised.')}
        </label>
      )}
      <button className="button primary" disabled={busy || !!issue || !confirm} onClick={start}>
        {farm.owns
          ? tr('Start {mode}', { mode: tr(mode === 'Football' ? 'auto soccer' : mode) })
          : tr('Take control of {name}', { name: farm.selected?.name || '' })}
        <ChevronRight />
      </button>
      <Feedback farm={farm} />
    </Dialog>
  )
}

export function Playing({ farm }: { farm: Farm }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const [confirm, check] = useState(false)
  const t = d.mode === 'Laser' ? d.laser : d.person
  const update = (x: number, y: number) => void farm.send('target', { x, y })
  const place = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    update(((e.clientX - r.left) / r.width) * 13 - 6.5, 13.5 - ((e.clientY - r.top) / r.height) * 17)
  }
  return (
    <section className="playing">
      <div className="row between">
        <b role="status">
          {tr(d.mode === 'Football' ? 'Auto soccer' : d.mode)} · {tr(d.phase)}
        </b>
        <button
          className="button small"
          disabled={!farm.owns}
          onClick={() => void farm.send('mode', { value: 'Exit' })}
        >
          {tr('End activity')}
        </button>
      </div>
      {d.mode === 'Football' ? (
        <Pitch farm={farm} />
      ) : d.mode === 'Explore' ? (
        <div className="row">
          <p>
            {tr('ToF ·')} {tr(d.tof ? Math.min(...d.tof) + ' mm' : 'Unknown')}
            {tr('. Move a stick to take over briefly.')}
          </p>
          {d.paused && (
            <button className="button small" onClick={() => void farm.send('mode', { value: 'Resume' })}>
              {tr('Resume')}
            </button>
          )}
        </div>
      ) : (
        <div className="tracker">
          <button
            type="button"
            className="floor-map"
            aria-label={tr('Move tracking target with arrow keys or press Enter to center it')}
            onClick={(e) => {
              if (e.detail === 0) update(0, 5)
            }}
            onKeyDown={(e) => {
              if (!e.key.startsWith('Arrow')) return
              e.preventDefault()
              update(
                t.x + Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'),
                t.z + Number(e.key === 'ArrowUp') - Number(e.key === 'ArrowDown'),
              )
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              place(e)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) place(e)
            }}
          >
            <span
              className="self"
              style={{
                left: ((d.pose.x + 6.5) / 13) * 100 + '%',
                top: ((13.5 - d.pose.z) / 17) * 100 + '%',
                transform: 'rotate(' + d.pose.heading + 'deg)',
              }}
            >
              ▲
            </span>
            {d.found && (
              <span
                className={'target ' + (d.mode === 'Laser' ? 'red' : '')}
                style={{ left: ((t.x + 6.5) / 13) * 100 + '%', top: ((13.5 - t.z) / 17) * 100 + '%' }}
              >
                {d.mode === 'Person' ? <ScanFace /> : null}
              </span>
            )}
          </button>
          <div className="stack">
            <p>
              {tr('Drag the {target} on the map or use arrow keys.', {
                target: tr(d.mode === 'Laser' ? 'red dot' : 'person'),
              })}
            </p>
            <div className="row">
              <button
                className="button small"
                onClick={() => void farm.send('target', { enable: !d.found })}
              >
                {tr(d.found ? 'Lose target' : 'Restore target')}
              </button>
              {d.mode === 'Person' && (
                <button
                  className="button small"
                  disabled={!d.found || !d.walk || (!d.follow && d.phase !== 'Head only')}
                  onClick={() => (d.follow ? void farm.send('follow', { enable: false }) : check(true))}
                >
                  {tr(d.follow ? 'Head only' : 'Follow on foot')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {confirm && (
        <Dialog title={tr('Allow walking?')} close={() => check(false)}>
          <p>
            {tr(
              'Keep both feet and the ground in view. If the target is lost, walking stops. Confirm the same person before following again.',
            )}
          </p>
          <button
            className="button primary"
            onClick={() => {
              void farm.send('follow', { enable: true, confirm: true })
              check(false)
            }}
          >
            {tr('Confirm following')}
          </button>
        </Dialog>
      )}
    </section>
  )
}
export function Faults({ farm, close }: Props) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const [value, select] = useState<Failure>(d.fault || 'Network loss')
  if (!farm.demo || farm.selected?.level !== 'owner') return null
  return (
    <Dialog title={tr('Simulator lab')} close={close}>
      <div className="sandbox-note">
        {tr('Sandbox only ·')} {farm.selected.name} #{shortId(d.id)}
      </div>
      <p>
        {tr(
          'Observe safeguards in a simulated device. Recovery returns to viewing. Real equipment is never affected.',
        )}
      </p>
      <label className="field">
        {tr('Fault scenario')}
        <select value={value} onChange={(e) => select(e.target.value as Failure)}>
          {failures.map((v) => (
            <option key={v} value={v}>
              {tr(v)}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <button
          className="button primary"
          onClick={async () => {
            await farm.send('fault', { value })
            close()
          }}
        >
          {tr('Inject fault')}
        </button>
        <button
          className="button"
          onClick={async () => {
            await farm.send('restart')
            close()
          }}
        >
          <RefreshCw />
          {tr('Restart Bridge')}
        </button>
      </div>
      {d.fault && (
        <button
          className="button"
          onClick={async () => {
            await farm.send('recover')
            close()
          }}
        >
          {tr('Recover')} {tr(d.fault)}
        </button>
      )}
      <small>
        {tr(
          'For a real process termination, use the isolated integration suite. This panel simulates its effect.',
        )}
      </small>
    </Dialog>
  )
}
export function Relax({ farm, close }: Props) {
  const tr = useTranslation()
  const [held, support] = useState(false)
  return (
    <Dialog title={tr('Switch torque off?')} close={close}>
      <div className="callout risk">
        <TriangleAlert />
        {tr('Loss of support. Hold the duck securely and stop every activity before disabling torque.')}
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={held} onChange={(e) => support(e.target.checked)} />
        {tr('I am beside')} {farm.selected?.name} {tr('and holding it securely.')}
      </label>
      <button
        disabled={!held || !farm.demo}
        className="button danger-button"
        onClick={async () => {
          if ((await farm.send('relax', { confirm: held })).stage === 'executed') close()
        }}
      >
        {tr('Confirm torque off')}
      </button>
      <Feedback farm={farm} />
    </Dialog>
  )
}
export function Chorus({ farm, close }: Props) {
  const tr = useTranslation()
  const [chosen, select] = useState(() =>
    farm.chorusTargets.length
      ? farm.chorusTargets
      : farm.profiles
          .filter((p) => {
            const duck = farm.ducks.get(p.id)
            return farm.demo && duck?.simulated && !choirBlock(duck, true)
          })
          .map((p) => p.id)
          .slice(0, 2),
  )
  const [held, hold] = useState(false)
  const [busy, lock] = useState(false)
  const [msg, note] = useState('')
  const stopping = farm.stoppingChorus
  const performing = !!farm.chorusTargets.length || stopping
  const previewPrepared = farm.demo && isIOS()
  const MemberName = performing ? 'div' : 'label'
  const stop = useRef<HTMLButtonElement>(null)
  const result = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (!performing) return
    stop.current?.closest('dialog')?.scrollTo(0, 0)
    stop.current?.focus({ preventScroll: true })
  }, [performing])
  useEffect(() => {
    if (msg && !performing) {
      result.current?.closest('dialog')?.scrollTo(0, 0)
      result.current?.focus({ preventScroll: true })
    }
  }, [msg, performing])
  const names = (ids: string[]) =>
    ids
      .map((id) => (farm.profiles.find((p) => p.id === id)?.name || 'Duck') + ' #' + shortId(id))
      .join(', ')
  const ready =
    chosen.length >= 2 &&
    chosen.every((id) => {
      const d = farm.ducks.get(id)
      return !!d && d.simulated && !choirBlock(d)
    })
  async function join() {
    lock(true)
    hold(false)
    note('')
    try {
      const joined = await farm.startChorus(chosen)
      if (joined && joined.length < chosen.length) {
        const missing = chosen.filter((id) => !joined.includes(id))
        note(
          tr('Could not start {names}.', { names: names(missing) }) +
            ' ' +
            tr(
              farm.blocked.size
                ? 'Stop unconfirmed. Check on site.'
                : joined.length
                  ? 'Stop the active members, check readiness and retry.'
                  : 'Check readiness and retry.',
            ),
        )
      }
    } finally {
      lock(false)
    }
  }
  const prepare = async (id: string, torque: boolean) => {
    note('')
    const r = await farm.send(torque ? 'relax' : 'prepare', { confirm: held }, id)
    if (r.stage !== 'executed') note(r.reason)
  }
  const end = async () => {
    const failed = await farm.stopChorus()
    note(
      failed.length
        ? tr('Stop unconfirmed for {names}. Check on site.', { names: names(failed) })
        : 'All participating ducks stopped.',
    )
  }
  const leave = async (id: string, group: string) => {
    const last = farm.choir.length === 1
    const r = await farm.send('leave', { value: group }, id)
    if (r.stage !== 'executed')
      note(tr('Exit unconfirmed for {names}. Check on site.', { names: names([id]) }))
    else if (last) note(tr('{names} left the chorus.', { names: names([id]) }))
    else stop.current?.focus({ preventScroll: true })
  }
  return (
    <Dialog
      title={tr('Chorus')}
      close={close}
      wide
      headerAction={
        performing ? (
          <button
            key="stop"
            ref={stop}
            className="button danger-button chorus-action"
            disabled={stopping}
            onClick={end}
          >
            <OctagonX />
            {tr(stopping ? 'Stopping…' : 'Stop all')}
          </button>
        ) : (
          <button
            key="start"
            className="button primary chorus-action"
            disabled={!held || !ready || busy || !!farm.blocked.size}
            onClick={join}
          >
            <Music2 />
            {tr('Start chorus')}
          </button>
        )
      }
    >
      {msg && (
        <p className="chorus-result" role="status" ref={result} tabIndex={-1}>
          {tr(msg)}
        </p>
      )}
      <div className={'row between' + (performing ? ' chorus-now' : '')}>
        <div className="sandbox-note">
          <Bluetooth /> {tr(farm.demo ? 'Simulated BLE' : 'On-site BLE')} {tr('· nearby only')}
        </div>
        {performing && (
          <div className="row tempo" role="status">
            <AudioLines />
            {stopping
              ? tr('Ending performance')
              : farm.joiningChorus
                ? tr('Waiting for replies')
                : farm.choir.length > 1
                  ? tr('Bench call ·') + ' ' + tempo + ' BPM'
                  : tr('Waiting for partner')}
          </div>
        )}
        <button
          className="button small"
          aria-pressed={farm.allowAudio}
          disabled={!farm.demo}
          onClick={() => sound(farm, !farm.allowAudio)}
        >
          {farm.allowAudio ? (
            <>
              <Volume2 />
              {tr('Sound on')}
            </>
          ) : (
            <>
              <VolumeX />
              {tr('Enable sound')}
            </>
          )}
        </button>
      </div>
      {farm.audioIssue && (
        <p className="error" role="status">
          {tr(farm.audioIssue)}
        </p>
      )}
      {!performing && (
        <>
          <p>
            {tr(
              'Choose two or three paired ducks in the same room. Nearby enabled ducks may also hear the broadcast. Check version, audio bank, Bluetooth and controller access.',
            )}
          </p>
          <label className="checkbox">
            <input type="checkbox" checked={held} onChange={(e) => hold(e.target.checked)} />
            {tr(
              'I’m beside them. They are seated and supported. First preparation requires torque off and may restart the motion service.',
            )}
          </label>
        </>
      )}
      <div className="chorus-grid">
        {farm.profiles.map((p) => {
          const d = farm.ducks.get(p.id),
            checked = chosen.includes(p.id)
          if (!d || (performing && !checked)) return null
          // A cold WebKit shader compile can block the first chorus heartbeat.
          // Start each preview at preparation and reuse its canvas during join.
          const preview = previewPrepared && checked && d.simulated && d.online && d.prepared
          const member = d.choir && farm.inChorus(d.id, d.choir.group)
          const issue = !farm.demo
            ? 'Hardware sync unverified'
            : d.choir
              ? member || stopping
                ? ''
                : 'Another terminal’s chorus'
              : choirBlock(d, true)
          return (
            <div key={p.id} className={'member ' + ((performing ? member : checked) ? 'chosen' : '')}>
              <MemberName className="row member-name">
                {!performing && (
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && (!!issue || chosen.length >= 3)}
                    onChange={(e) =>
                      select(e.target.checked ? [...chosen, p.id] : chosen.filter((i) => i !== p.id))
                    }
                  />
                )}
                <strong>{p.name}</strong>
                <code>#{shortId(d.id)}</code>
              </MemberName>
              {d.choir || preview ? <Pose d={d} compact /> : <Portrait skin={d.skin} />}
              <b>
                {tr(
                  issue ||
                    (d.choir
                      ? d.phase
                      : performing && checked
                        ? farm.joiningChorus
                          ? 'Joining…'
                          : stopping
                            ? 'Stopping…'
                            : 'Out of chorus'
                        : d.prepared
                          ? 'Ready to join'
                          : d.torque
                            ? 'Torque on'
                            : 'Verified · torque off'),
                )}
              </b>
              {d.choir && member ? (
                <button
                  className="button small"
                  disabled={farm.joiningChorus}
                  onClick={() => {
                    if (d.choir) void leave(d.id, d.choir.group)
                  }}
                >
                  {tr('Leave chorus')}
                </button>
              ) : (
                !performing &&
                checked &&
                !d.prepared &&
                !issue && (
                  <button
                    className="button small"
                    disabled={!held}
                    onClick={() => void prepare(p.id, d.torque)}
                  >
                    {tr(d.torque ? 'Torque off' : 'Prepare')} {p.name}
                  </button>
                )
              )}
            </div>
          )
        })}
      </div>
      {!performing && chosen.length < 2 && (
        <p className="error">{tr('Choose at least two compatible ducks nearby.')}</p>
      )}
    </Dialog>
  )
}
function PadDiagram({ fast }: { fast: boolean }) {
  const tr = useTranslation()
  return (
    <svg
      viewBox="0 0 352 180"
      role="img"
      aria-label={tr('A and HOME are marked in yellow. The small capture key is directly below HOME.')}
      className="pad-art"
    >
      <g stroke="#090912" strokeWidth="4" strokeLinejoin="round">
        <path
          d="M56 39Q69 8 117 26H235Q282 9 296 39L323 131Q328 181 284 152L242 115H111L68 153Q26 180 30 131Z"
          fill="#fff9ea"
        />
        <g fill="#444554">
          <circle cx="98" cy="62" r="22" />
          <circle cx="214" cy="101" r="20" />
        </g>
        <path d="M127 78h13v13h14v14h-14v14h-13v-14h-14V91h14Z" fill="#191925" />
        <circle cx="176" cy="53" r="13" fill="#ffd23f" />
        <rect x="164" y="74" width="24" height="9" rx="4" fill={fast ? '#ff2fa8' : '#ffd23f'} />
        <g fill="#171720">
          <circle cx="256" cy="42" r="10" />
          <circle cx="235" cy="63" r="10" />
          <circle cx="277" cy="63" r="10" />
        </g>
        <circle cx="256" cy="84" r="12" fill="#ffd23f" />
        <path d="M176 86v49M176 40V17" fill="none" strokeWidth="2" />
      </g>
      <g textAnchor="middle" fontWeight="900" fontSize="13" fill="#101018">
        <text x="176" y="14">
          HOME
        </text>
        <text x="176" y="151">
          {tr('CAPTURE')}
        </text>
        <text x="256" y="89">
          A
        </text>
      </g>
      <g textAnchor="middle" fontWeight="800" fontSize="11" fill="white">
        <text x="256" y="46">
          Y
        </text>
        <text x="235" y="67">
          X
        </text>
        <text x="277" y="67">
          B
        </text>
      </g>
    </svg>
  )
}
export function Controller({ farm, close }: Props) {
  const tr = useTranslation()
  const d = farm.activeDuck,
    p = farm.activeProfile
  const [held, hold] = useState(false)
  const [forget, setForget] = useState(false)
  const [choice, setChoice] = useState(1)
  const [again, setAgain] = useState(false)
  const [action, set] = useState(false)
  const allowed = farm.demo && p.level === 'owner'
  const pad = d.pad,
    n = padSteps.indexOf(pad),
    busy = !!(d.owner || d.mode || d.choir)
  const padOp = async (value: string) => {
    set(true)
    try {
      await farm.send('pad', { value, confirm: true, start: choice })
    } finally {
      set(false)
    }
  }
  return (
    <Dialog title="GameSir Nova 2 Lite" close={close} wide>
      <div className="row between">
        <strong>
          {p.name} · #{shortId(d.id)}
        </strong>
        <span className="tag">
          {farm.demo ? tr('Simulated') + ' · ' : ''}
          {d.address ? tr('Saved') + ' · …' + d.address : tr('No saved controller')}
        </span>
      </div>
      <div className="pad-guide">
        <PadDiagram fast={pad === 'Slow flash'} />
        <div className="stack">
          <div className="pad-state">
            <i
              className={
                'lamp ' +
                (pad === 'Slow flash'
                  ? 'slow'
                  : pad === 'Fast flash'
                    ? 'fast'
                    : pad === 'Ready'
                      ? 'solid'
                      : '')
              }
            />
            {tr(pad === 'Ready' ? 'Solid yellow · ready' : pad)}
          </div>
          <p>
            {tr(
              'Pair to the duck’s ZERO. Hold A + HOME from power off. Release when yellow flashes. For slow flash, hold HOME + capture for 3 seconds until fast.',
            )}
          </p>
          {pad === 'Ready' && (
            <p>
              {tr(
                'V377 · Start returns HOME, then Start enables walking. Double Y toggles exploration. The first Start while exploring only exits it.',
              )}
            </p>
          )}
        </div>
      </div>
      <ol className="pad-flow">
        {['Found', 'Bluetooth', 'HID input', 'Service ready'].map((v, i) => (
          <li key={v} className={n >= 3 + i && n <= 6 ? 'ok' : ''}>
            {n >= 3 + i && n <= 6 ? <Check /> : <Radio />}
            {tr(v)}
          </li>
        ))}
      </ol>
      {!allowed ? (
        <div className="callout">
          <Gamepad2 />
          {tr(
            'Use the on-site desktop or mobile manager. Hardware repair is locked until the V377 interfaces are verified.',
          )}{' '}
          <DocsLink section="gamepad">{tr('Guide')}</DocsLink>
        </div>
      ) : busy ? (
        <p>{tr('Stop driving and end the chorus before connecting a controller.')}</p>
      ) : pad === 'Ready' ? (
        <button className="button" disabled={action} onClick={() => void padOp('disconnect')}>
          {tr('Disconnect gamepad')}
        </button>
      ) : pad === 'Saved' && !again ? (
        <div className="row">
          <button className="button primary" onClick={() => void padOp('reconnect')}>
            {tr('Reconnect')}
          </button>
          <button className="button" onClick={() => setAgain(true)}>
            {tr('Pair another')}
          </button>
        </div>
      ) : (
        <>
          <label className="checkbox">
            <input type="checkbox" checked={held} onChange={(e) => hold(e.target.checked)} />
            {tr('I’m beside the duck and holding it securely. Pairing requires torque off.')}
          </label>
          {d.torque ? (
            <button
              className="button danger-button"
              disabled={!held || action}
              onClick={() => void farm.send('relax', { confirm: true })}
            >
              <Hand />
              {tr('Confirm torque off')}
            </button>
          ) : (
            <div className="stack">
              <small>{tr('Verified · torque off')}</small>
              {(pad === 'None' || pad === 'Saved') && (
                <div className="row">
                  <button
                    className="button primary"
                    disabled={!held || action}
                    onClick={() => void padOp('Slow flash')}
                  >
                    {tr('Pair new gamepad')}
                  </button>
                  <button
                    className="button"
                    disabled={!held || action}
                    onClick={() => void padOp('Fast flash')}
                  >
                    {tr('Already flashing fast')}
                  </button>
                </div>
              )}
              {pad === 'Slow flash' && (
                <button
                  className="button primary"
                  disabled={!held || action}
                  onClick={() => void padOp('Fast flash')}
                >
                  {tr('Confirm fast flash')}
                </button>
              )}
              {pad === 'Fast flash' && (
                <>
                  <button
                    className="button primary"
                    disabled={!held || action}
                    onClick={() => void padOp('Found')}
                  >
                    <Search />
                    {tr('Scan on ZERO')}
                  </button>
                  {d.fault === 'Scan timeout' && (
                    <button className="text-button" onClick={() => void farm.send('recover')}>
                      {tr('Check lamp and clear scan fault')}
                    </button>
                  )}
                </>
              )}
              {pad === 'Found' && (
                <>
                  <label className="field">
                    {tr('Nearby controllers')}
                    <select value={choice} onChange={(e) => setChoice(Number(e.target.value))}>
                      <option value={1}>GameSir Nova 2 Lite · …2F:41</option>
                      <option value={2}>GameSir Nova 2 Lite · …4B:9A</option>
                    </select>
                  </label>
                  <button
                    className="button primary"
                    disabled={!held || action}
                    onClick={() => void padOp('Bluetooth')}
                  >
                    {tr('Connect selected')}
                  </button>
                </>
              )}
              {pad === 'Bluetooth' && (
                <button
                  className="button primary"
                  disabled={!held || action}
                  onClick={() => void padOp('HID')}
                >
                  {tr('Check physical HID')}
                </button>
              )}
              {pad === 'HID' && (
                <button
                  className="button primary"
                  disabled={!held || action}
                  onClick={() => void padOp('Ready')}
                >
                  {tr('Verify virtual input')}
                </button>
              )}
              {d.address && ['HID failure', 'Virtual input failure'].includes(d.fault) && (
                <button
                  className="button"
                  disabled={!held || action}
                  onClick={() => void padOp('repair')}
                >
                  {tr('Repair')} {tr(d.fault === 'HID failure' ? 'HID' : 'virtual input')}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {d.address &&
        allowed &&
        !busy &&
        (forget ? (
          <div className="callout risk">
            {tr('Forget …')}
            {d.address}
            {tr('? This can interrupt Bluetooth services.')}
            <button
              className="button small danger-button"
              onClick={async () => {
                await padOp('forget')
                setForget(false)
              }}
            >
              {tr('Confirm forget')}
            </button>
          </div>
        ) : (
          <button className="text-button" onClick={() => setForget(true)}>
            {tr('Forget …')}
            {d.address}
          </button>
        ))}
      <Feedback farm={farm} />
      <small>
        {tr(
          'Reconnect by powering the duck first, then press HOME. If video drops, check ZERO uptime before trying 5 GHz Wi-Fi. No real Bluetooth pairing takes place here.',
        )}
      </small>
    </Dialog>
  )
}
