import { useTranslation } from '../i18n'
import { useEffect, useState } from 'react'
import { ArrowUpRight, Gamepad2, RefreshCw, ScanEye, WifiOff } from 'lucide-react'
import { Farm, useFarm } from '../farm'
import { onTarget } from '../../core/geometry'
import { Portrait, Stop } from '../ui'
import { AimPad, useDrive } from '../views/Input'
import { CameraView, Pose, useVisible } from '../views/Media'

function Bench({ farm, visible }: { farm: Farm; visible: boolean }) {
  const tr = useTranslation()
  const { selected, duck: d } = useFarm(farm)
  const drive = useDrive(farm, true, true)
  const [solved, setSolved] = useState(false)
  const id = farm.current
  useEffect(() => {
    if (visible) farm.camera(true, id)
    else {
      farm.camera(false, id)
      void farm.release(id)
    }
    return () => farm.camera(false, id)
  }, [farm, visible, id])
  useEffect(() => {
    if (d && farm.owns && onTarget(d)) setSolved(true)
  }, [farm, d])
  if (!selected) return null
  const start = async () => {
    const r = await farm.send('claim', { confirm: true })
    if (r.stage === 'executed') drive.focus()
  }
  return (
    <div className="game-shell">
      <div className="casting" role="toolbar" aria-label={tr('Choose a simulated duck')}>
        {farm.profiles.map((p) => (
          <button
            key={p.id}
            aria-pressed={id === p.id}
            onClick={() => {
              if (p.id !== id) setSolved(false)
              drive.clear()
              void farm.select(p.id)
            }}
            className={'duck-choice skin-' + p.skin}
          >
            <Portrait skin={p.skin} />
            <span>
              {p.name}
              <small>
                <i className={'dot ' + (p.skin === 'dot' ? 'off' : '')} />
                {tr(p.skin === 'dot' ? 'Offline' : 'Online')}
              </small>
            </span>
          </button>
        ))}
      </div>
      {d ? (
        <div className="game-panel" data-skin={selected.skin}>
          <div className="game-caption">
            <span>
              <i className="dot" /> {tr('Simulated')}
            </span>
            <b>
              {selected.name} / {tr(farm.owns ? 'You have control' : d.online ? 'View only' : 'Offline')}
            </b>
            {farm.owns ? (
              <Stop farm={farm} before={drive.clear} />
            ) : (
              <button className="button primary small" disabled={!d.online} onClick={start}>
                <Gamepad2 />
                {tr('Take control')}
              </button>
            )}
          </div>
          <div className="game-views" {...drive.bind}>
            <CameraView d={d} farm={farm} game onAim={drive.aim} />
            <Pose d={d} />
          </div>
          <div className="game-tools">
            <p aria-live="polite">
              {!d.online ? (
                <>
                  <WifiOff />
                  {tr('Dot is resting. Pick Pip or Echo.')}
                </>
              ) : !farm.owns ? (
                <>
                  <Gamepad2 />
                  {tr('Take control to move the camera.')}
                </>
              ) : solved ? (
                <>
                  <ScanEye />
                  {tr('Nice aim! You found the ball.')}
                </>
              ) : (
                tr('Tap the ball or use the arrows to center it.')
              )}
            </p>
            <AimPad drive={drive} farm={farm} />
            <button
              className="text-button"
              disabled={!farm.owns}
              onClick={() => {
                drive.clear()
                setSolved(false)
                void farm.send('retry')
              }}
            >
              <RefreshCw />
              {tr('Retry')}
            </button>
          </div>
        </div>
      ) : (
        <div className="bench-loading">{tr('Connecting to the simulator…')}</div>
      )}
    </div>
  )
}
export function Demo() {
  const tr = useTranslation()
  const { ref, visible } = useVisible<HTMLDivElement>('150px')
  const [farm, set] = useState<Farm>()
  useEffect(() => {
    if (visible && !farm) {
      const f = new Farm(true, true)
      f.start()
      set(f)
    }
  }, [visible, farm])
  useEffect(() => () => farm?.close(), [farm])
  return (
    <section id="demo" className="section demo paper" ref={ref}>
      <div className="wrap">
        <div className="demo-title">
          <div>
            <span className="kicker">
              <span className="num">01</span> {tr('Live demo')}
            </span>
            <h2>
              {tr('Pick a duck.')} <span>{tr('Find the ball.')}</span>
            </h2>
          </div>
          <a href="/app/demo" className="inline-link">
            {tr('Full demo console')} <ArrowUpRight />
          </a>
        </div>
        {farm ? (
          <Bench farm={farm} visible={visible} />
        ) : (
          <div className="bench-loading">{tr('Simulated · No robot required')}</div>
        )}
      </div>
    </section>
  )
}
