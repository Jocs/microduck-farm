import { Button } from '@/components/ui/Button'
import { Box, Camera, CameraOff, Focus, Minus, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { measured, tiltAge } from '../../core/feedback'
import { drawFrame } from '../../core/camera'
import { fixtureFrameAge, hasLiveFrame, stampWidth } from '../../core/frame-age'
import { onTarget } from '../../core/geometry'
import type { Duck } from '../../core/protocol'
import type { Farm } from '../farm'
import { useTranslation } from '../i18n'
import type { PathInfo } from '../transport'
import type { PoseRenderer } from './rig'
import { observeVisibility } from './visibility'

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
  summaryAge,
  compact = false,
}: {
  d: Duck
  focus?: number
  summaryAge?: number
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
  // Use the same estimated device time for the renderer and its labels.
  // Simulated poses advance with the simulator tick, including while paused.
  const age = d.simulated ? undefined : summaryAge
  useEffect(() => {
    if (visible && status === 'ready') app.current?.feed(d, focus, age)
  }, [d, focus, age, visible, status])
  const signals = d.joints.filter((j) => measured(d, j, age))
  const known = !!signals.length
  const source = d.id + ':' + d.boot
  const [lastLive, remember] = useState('')
  useEffect(() => {
    if (known) remember(source)
  }, [known, source])
  const expired = summaryAge !== undefined && summaryAge > 1000
  const frozen = !d.online || (expired && (d.simulated || !known)) || (!known && lastLive === source)
  const sight =
    d.simulated ||
    (tiltAge(d, age) <= 1000 && [30, 31, 32].every((id) => signals.some((j) => j.id === id)))
  return (
    <div ref={ref} className={'pose view ' + (compact ? 'mini' : '')} data-renderer={status}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={
          !known
            ? tr('Reference pose · no live feedback')
            : !sight
              ? tr('3D joint feedback')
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
        <Box size={14} />{' '}
        {tr(status === 'fallback' ? 'Static pose' : !known ? '3D reference' : '3D pose')}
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
            known && sight
              ? 'Y ' + angleText(d.pose.yaw) + '°  P ' + angleText(d.pose.pitch) + '°'
              : known
                ? 'Head orientation unavailable'
                : 'Angles unavailable',
          )}
        </span>
      )}
      {frozen && <div className="stale">{tr('Pose frozen')}</div>}
    </div>
  )
}
function IncomingVideo({
  info,
  fixture,
  rotation,
}: {
  info: PathInfo
  fixture: boolean
  rotation: number
}) {
  const tr = useTranslation()
  const video = useRef<HTMLVideoElement>(null)
  const stream = info.stream
  const [failed, setFailed] = useState(false)
  const sideways = rotation % 180 !== 0
  useEffect(() => {
    const v = video.current
    if (!sideways || !v?.parentElement) return
    // Swap the available axes even on older WebViews without container units.
    const observer = new ResizeObserver(([entry]) => {
      v.style.width = entry.contentRect.height + 'px'
      v.style.height = entry.contentRect.width + 'px'
    })
    observer.observe(v.parentElement)
    return () => {
      observer.disconnect()
      v.style.width = ''
      v.style.height = ''
    }
  }, [sideways])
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
    function frame() {
      if (!v || !active || info.stream !== stream) return
      const now = performance.now()
      let at = 0
      if (fixture && line && v.videoWidth === 480 && v.videoHeight === 270) {
        try {
          line.drawImage(v, 0, 4, stampWidth, 1, 0, 0, stampWidth, 1)
          const age = fixtureFrameAge(line.getImageData(0, 0, stampWidth, 1).data)
          if (Number.isFinite(age) && now - age >= info.videoResumedAt) at = now - age
        } catch {
          // Canvas access can be denied by a platform. An unreadable time is unsafe.
          at = 0
        }
      }
      // The Bridge re-packetizes the encoded feed. Its WebRTC captureTime
      // describes the relay clock and cannot certify the sensor timestamp.
      info.videoAt = at
      info.frameReceived = now
      handle = v.requestVideoFrameCallback(frame)
    }
    const progress = () => {
      if (!fixture && active && info.stream === stream && !v.paused)
        info.frameReceived = performance.now()
    }
    if (v.requestVideoFrameCallback) handle = v.requestVideoFrameCallback(frame)
    else v.addEventListener('timeupdate', progress)
    return () => {
      v.removeEventListener('timeupdate', progress)
      active = false
      if (handle) v.cancelVideoFrameCallback(handle)
      info.videoAt = 0
      info.frameReceived = 0
      v.srcObject = null
    }
  }, [stream, info, fixture])
  return (
    <>
      <video
        autoPlay
        muted
        playsInline
        ref={video}
        data-clock={fixture || undefined}
        className={sideways ? 'sideways' : undefined}
        style={
          rotation
            ? { transform: (sideways ? 'translate(-50%, -50%) ' : '') + `rotate(${rotation}deg)` }
            : undefined
        }
      />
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
  const failed = !!d.camera && (d.camera === 'failed' || !!info.cameraError)
  const preview = !!d.camera && hasLiveFrame(info.frameReceived)
  const isLive = simulated || hasLiveFrame(info.videoAt)
  const showing = open && !stale && !failed && (isLive || preview)
  const hit = game && onTarget(d)
  function status() {
    if (!d.online) return tr('Offline')
    if (!d.simulated && !d.camera) return tr('No video source from Bridge')
    if (!open) return tr('Preview off')
    if (failed) return tr(info.cameraError || 'Camera unavailable')
    if (stale) {
      const age = d.camera ? farm.age() : d.now - d.frame
      return tr(d.fault || 'Data expired') + (Number.isFinite(age) ? ' · ' + Math.round(age) + ' ms' : '')
    }
    const timestamp = d.camera ? info.frameReceived : info.videoAt
    if (!timestamp)
      return tr(info.frameReceived ? 'Frame age unknown · view only' : 'Waiting for first frame')
    return (
      tr(hasLiveFrame(info.frameReceived) ? 'Delayed video ·' : 'Frozen frame ·') +
      ' ' +
      Math.round(performance.now() - timestamp) +
      ' ms'
    )
  }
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
          <IncomingVideo info={info} fixture={d.simulated} rotation={farm.cameraRotation} />
        )
      ) : null}
      <div className="view-label">
        <Camera size={14} />{' '}
        {tr(simulated ? 'Pov · simulated' : d.simulated ? 'WebRTC · simulated' : 'Head camera')}
      </div>
      {open && !failed && (
        <span className="video-rate">
          {simulated ? Math.min(24, d.fps || 0) : info.frameRate || 0} {tr('fps ·')}{' '}
          {tr(
            isLive
              ? Math.max(0, Math.round(simulated ? d.now - d.frame : performance.now() - info.videoAt)) +
                  ' ms'
              : preview
                ? 'Frame age unknown · view only'
                : 'Waiting',
          )}
        </span>
      )}
      {showing && (
        <div className={'cross ' + (hit ? 'hit' : '')}>
          <Focus size={47} strokeWidth={1.55} />
          <i />
        </div>
      )}
      {!showing && (
        <div className="stale">
          {stale || !open || failed ? <CameraOff /> : <Camera />}
          <span>{status()}</span>
          {(!open || failed) && d.online && (d.simulated || d.camera) && (
            <Button variant="primary" size="sm" onClick={() => farm.camera(true)}>
              {tr(open ? 'Retry camera' : 'Open camera')}
            </Button>
          )}
        </div>
      )}
      {hit && open && d.online && !stale && (
        <strong className="target-hit">{tr('Target locked!')}</strong>
      )}
    </div>
  )
}
