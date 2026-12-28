import { Button } from '@/components/ui/Button'
import { useTranslation } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, Gamepad2, RefreshCw, ScanEye, WifiOff } from 'lucide-react'
import { Heading } from './Heading'
import { Farm, useFarm } from '../farm'
import { onTarget } from '../../core/geometry'
import { Portrait, Stop } from '../ui'
import { AimPad, useDrive } from '../views/Input'
import { CameraView, Pose, useVisible } from '../views/Media'

function Bench({ farm }: { farm: Farm }) {
  const { ref, visible } = useVisible<HTMLDivElement>()
  const tr = useTranslation()
  const { selected, duck: d } = useFarm(farm)
  const drive = useDrive(farm, true, true)
  const [solved, setSolved] = useState(false)
  const nextTurn = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (solved) nextTurn.current?.scrollIntoView({ block: 'nearest' })
  }, [solved])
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
  const other = farm.profiles.find((p) => p.skin === (selected.skin === 'pip' ? 'echo' : 'pip'))
  const select = (next: string) => {
    if (next !== id) setSolved(false)
    drive.clear()
    void farm.select(next)
  }
  const start = async () => {
    const r = await farm.send('claim', { confirm: true })
    if (r.stage === 'executed') drive.focus()
  }
  return (
    <div className="game-shell" ref={ref}>
      <div className="casting" role="toolbar" aria-label={tr('Choose a simulated duck')}>
        {farm.profiles.map((p) => (
          <button
            key={p.id}
            aria-pressed={id === p.id}
            onClick={() => select(p.id)}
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
              <Button variant="primary" size="sm" disabled={!d.online} onClick={start}>
                <Gamepad2 />
                {tr('Take control')}
              </Button>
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
                  {tr('Dot is offline for this simulation. Pick Pip or Echo.')}
                </>
              ) : !farm.owns ? (
                <>
                  <Gamepad2 />
                  {tr('Take control to move the camera.')}
                </>
              ) : solved ? (
                <>
                  <ScanEye />
                  {tr('You found it! Can a friend find it from Pip’s view?')}
                </>
              ) : (
                tr('Tap the ball or use the arrows to center it.')
              )}
            </p>
            <AimPad drive={drive} farm={farm} />
            <Button
              variant="link"
              disabled={!farm.owns}
              onClick={() => {
                drive.clear()
                setSolved(false)
                void farm.send('retry')
              }}
            >
              <RefreshCw />
              {tr('Retry')}
            </Button>
          </div>
          {solved && farm.owns && other && (
            <div className="next-turn" ref={nextTurn}>
              <Button asChild variant="yellow" size="sm">
                <a href="#share">
                  {tr('See how to take turns')} <ArrowRight />
                </a>
              </Button>
              <Button variant="link" onClick={() => select(other.id)}>
                {tr('Try {name}', { name: other.name })}
              </Button>
            </div>
          )}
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
            <Heading
              number="01"
              label="Browser simulation"
              title="Pick a duck."
              accent="Find the ball."
            />
            <p className="intro">
              {tr(
                'Take control of Pip and turn its head until the purple ball is in the crosshairs. Switch to Echo for a different view.',
              )}
            </p>
          </div>
          <Button asChild variant="inline">
            <a href="/app/demo">
              {tr('Full demo console')} <ArrowUpRight />
            </a>
          </Button>
        </div>
        {farm ? (
          <Bench farm={farm} />
        ) : (
          <div className="bench-loading">{tr('Simulated · No robot required')}</div>
        )}
      </div>
    </section>
  )
}
