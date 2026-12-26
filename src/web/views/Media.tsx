import { useTranslation } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { Box, Camera, CameraOff, Focus, Minus, Plus, RotateCcw } from 'lucide-react'
import { drawFrame } from '../../core/camera'
import { fixtureFrameAge, hasLiveFrame, stampWidth } from '../../core/frame-age'
import { onTarget } from '../../core/geometry'
import type { Duck } from '../../core/protocol'
import type { Farm } from '../farm'
import type { PoseRenderer } from './rig'
import { observeVisibility } from './visibility'
import type { PathInfo } from '../transport'

// A stationary sight line can jitter by a few thousandths of a degree.
export function angleText(value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—'
  return (Math.abs(value) < 0.05 ? 0 : value).toFixed(1)
}

export function useVisible<T extends Element>(margin = '0px') {
  const ref = useRef<T>(null)
  const [visible, show] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    const io = observeVisibility(ref.current, show, margin)
    return () => io.disconnect()
  }, [margin])
  return { ref, visible }
}
export function Pose({
  d,
  focus = 0,
  stale = false,
  compact = false,
}: {
  d: Duck
  focus?: number
  stale?: boolean
  compact?: boolean
}) {
  const tr = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const { ref, visible } = useVisible<HTMLDivElement>('70px')
  const [status, set] = useState('loading')
  const app = useRef<PoseRenderer | null>(null)
  const initialized = useRef(false)
  useEffect(() => {
    if (!visible || !canvas.current || initialized.current) return
    initialized.current = true
    const c = canvas.current,
      offline = () => set('fallback')
    const timer = setTimeout(offline, 12000)
    import('./rig')
      .then((m) => m.build(c, offline))
      .then((renderer) => {
        if (!c.isConnected) {
          renderer.close()
          return
        }
        app.current = renderer
        set('ready')
      })
      .catch(offline)
      .finally(() => clearTimeout(timer))
  }, [visible])
  useEffect(() => () => app.current?.close(), [])
  useEffect(() => {
    if (visible && status === 'ready') app.current?.feed(d, focus)
  }, [d, focus, visible, status])
  const known = d.joints.some((j) => j.actual !== null)
  return (
    <div ref={ref} className={'pose view ' + (compact ? 'mini' : '')} data-renderer={status}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={
          !known
            ? tr('Reference pose · no live feedback')
            : tr('3D joint feedback · yaw {yaw} degrees, pitch {pitch} degrees', {
                yaw: Math.round(d.pose.yaw),
                pitch: Math.round(d.pose.pitch),
              })
        }
      />
      {status !== 'ready' && (
        <img
          className="pose-still"
          src={'/media/' + d.skin + '.webp'}
          width="680"
          height="780"
          alt={tr('Static reference pose')}
        />
      )}
      <span className="view-label">
        <Box size={14} /> {tr(status === 'fallback' ? 'Static pose' : !known ? 'No feedback' : '3D pose')}
      </span>
      {!compact && status === 'ready' && (
        <div className="tools">
          <button aria-label={tr('Zoom in')} onClick={() => app.current?.zoom(0.84)}>
            <Plus />
          </button>
          <button aria-label={tr('Zoom out')} onClick={() => app.current?.zoom(1.18)}>
            <Minus />
          </button>
          <button
            aria-label={tr('Reset 3D view')}
            title={tr('Resets only the camera')}
            onClick={() => app.current?.reset()}
          >
            <RotateCcw />
          </button>
        </div>
      )}
      {!compact && (
        <span className="view-readout">
          {tr(
            known
              ? 'Y ' + angleText(d.pose.yaw) + '°  P ' + angleText(d.pose.pitch) + '°'
              : 'Angles unavailable',
          )}
        </span>
      )}
      {(stale || !d.online) && <div className="stale">{tr('Pose frozen')}</div>}
    </div>
  )
}
function IncomingVideo({ info, fixture }: { info: PathInfo; fixture: boolean }) {
  const tr = useTranslation()
  const video = useRef<HTMLVideoElement>(null)
  const stream = info.stream
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const v = video.current
    if (!v || !stream) return
    let active = true
    setFailed(false)
    v.srcObject = stream
    v.play().catch(() => {
      if (active) setFailed(true)
    })
    let handle = 0
    const canvas = document.createElement('canvas')
    canvas.width = stampWidth
    canvas.height = 1
    const line = fixture ? canvas.getContext('2d', { willReadFrequently: true }) : null
    function frame(_: number, meta: VideoFrameCallbackMetadata) {
      if (!v || !active || info.stream !== stream) return
      const now = performance.now()
      let at = 0
      if (fixture && line && v.videoWidth === 480 && v.videoHeight === 270) {
        try {
          line.drawImage(v, 0, 4, stampWidth, 1, 0, 0, stampWidth, 1)
          const age = fixtureFrameAge(line.getImageData(0, 0, stampWidth, 1).data)
          if (Number.isFinite(age)) at = now - age
        } catch {
          // Canvas access can be denied by a platform. An unreadable time is unsafe.
          at = 0
        }
      } else if (!fixture && meta.captureTime && meta.captureTime > 0 && meta.captureTime <= now) {
        at = meta.captureTime
      }
      info.videoAt = at
      info.frameReceived = now
      handle = v.requestVideoFrameCallback(frame)
    }
    if (v.requestVideoFrameCallback) handle = v.requestVideoFrameCallback(frame)
    return () => {
      active = false
      if (handle) v.cancelVideoFrameCallback(handle)
      info.videoAt = 0
      info.frameReceived = 0
      v.srcObject = null
    }
  }, [stream, info, fixture])
  return (
    <>
      <video autoPlay muted playsInline ref={video} data-clock={fixture || undefined} />
      {failed && <div className="stale">{tr('Playback unavailable')}</div>}
    </>
  )
}
export function CameraView({
  farm,
  d,
  game = false,
  onAim,
}: {
  farm: Farm
  d: Duck
  game?: boolean
  onAim?: (x: number, y: number) => void
}) {
  const tr = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null),
    info = farm.info(),
    open = farm.viewingCamera()
  const { ref, visible } = useVisible<HTMLDivElement>()
  const simulated = d.simulated && farm.demo
  const stale = !d.online || farm.age() > 1000 || d.fault === 'Frozen video' || d.fault === 'Camera busy'
  const isLive = simulated || hasLiveFrame(info.videoAt)
  const hit = game && onTarget(d)
  useEffect(() => {
    if (!simulated || !open || !visible || !canvas.current || stale) return
    const c = canvas.current.getContext('2d')
    if (c) drawFrame(c, d, c.canvas.width, c.canvas.height)
  }, [open, d, simulated, visible, stale])
  return (
    <div
      ref={ref}
      className={'camera view ' + (open && onAim ? 'aimable' : '')}
      data-hit={!!hit}
      onPointerDown={(e) => {
        if (!onAim || !open || stale) return
        const r = e.currentTarget.getBoundingClientRect()
        onAim((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5)
      }}
    >
      {open ? (
        simulated ? (
          <canvas
            ref={canvas}
            width="960"
            height="540"
            aria-label={tr('First-person view from the simulated head camera')}
          />
        ) : (
          <IncomingVideo info={info} fixture={d.simulated} />
        )
      ) : null}
      <div className="view-label">
        <Camera size={14} />{' '}
        {tr(simulated ? 'Pov · simulated' : d.simulated ? 'WebRTC · simulated' : 'Head camera')}
      </div>
      {open && (
        <span className="video-rate">
          {simulated ? Math.min(24, d.fps || 0) : info.frameRate || 0} {tr('fps ·')}{' '}
          {tr(
            isLive
              ? Math.max(0, Math.round(simulated ? d.now - d.frame : performance.now() - info.videoAt)) +
                  ' ms'
              : 'Waiting',
          )}
        </span>
      )}
      {open && (
        <div className={'cross ' + (hit ? 'hit' : '')}>
          <Focus size={47} strokeWidth={1.55} />
          <i />
        </div>
      )}
      {(!open || stale || !isLive) && (
        <div className="stale">
          {stale || !open ? <CameraOff /> : <Camera />}
          {!d.online
            ? tr('Offline')
            : !d.simulated
              ? tr('Camera unavailable · V377 media unverified')
              : stale
                ? tr(d.fault || 'Data expired') + ' · ' + Math.round(d.now - d.frame) + ' ms'
                : !open
                  ? tr('Preview off')
                  : info.videoAt
                    ? tr(hasLiveFrame(info.frameReceived) ? 'Delayed video ·' : 'Frozen frame ·') +
                      ' ' +
                      Math.round(performance.now() - info.videoAt) +
                      ' ms'
                    : info.frameReceived
                      ? tr('Frame age unknown · view only')
                      : tr('Waiting for first frame')}
          {!open && d.online && d.simulated && (
            <button className="button small primary" onClick={() => farm.camera(true)}>
              {tr('Open camera')}
            </button>
          )}
        </div>
      )}
      {hit && open && d.online && !stale && (
        <strong className="target-hit">{tr('Target locked!')}</strong>
      )}
    </div>
  )
}
