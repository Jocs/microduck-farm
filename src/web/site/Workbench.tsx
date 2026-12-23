import { useTranslation } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import frames from '../../../art/stage.json'
import { ticker } from './copy'
import { observeVisibility } from '../views/visibility'

export function useMotion() {
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)')
    const connection = (navigator as Navigator & { connection?: { saveData: boolean } }).connection
    const apply = () => setPlaying(!preference.matches && !connection?.saveData)
    apply()
    preference.addEventListener('change', apply)
    return () => preference.removeEventListener('change', apply)
  }, [])
  return { playing, toggle: () => setPlaying((previous) => !previous) }
}

export function Workbench({ playing }: { playing: boolean }) {
  const tr = useTranslation()
  const [failed, setFailed] = useState(false)
  const poster = useRef<HTMLImageElement>(null)
  const cutout = useRef<HTMLImageElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if ([poster.current, cutout.current].some((i) => i?.complete && !i.naturalWidth)) setFailed(true)
  }, [])
  useEffect(() => {
    const surface = canvas.current,
      container = stage.current
    if (!playing || failed || !surface || !container) return
    const controller = new AbortController()
    const { signal } = controller
    // Keep both static layers useful while 3D is unavailable, loading, or paused.
    const observer = observeVisibility(surface, (visible) => {
      if (!visible) return
      observer.disconnect()
      Promise.all([poster.current?.decode(), cutout.current?.decode()])
        .then(async () => {
          if (signal.aborted || !surface.isConnected) return
          const { follow } = await import('./stage')
          if (!signal.aborted) await follow(surface, container, signal)
        })
        .catch(() => controller.abort())
    })
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [playing, failed])

  if (failed)
    return (
      <picture className="fallback-bench">
        <img
          className="hero-img"
          src="/media/pip.webp"
          width="680"
          height="780"
          alt={tr('Pip, a miniature biped robot')}
        />
      </picture>
    )
  const { small, wide } = frames
  const settings = (s: typeof wide) => ({
    width: (100 * s.crop) / s.width + '%',
    left: (100 * s.left) / s.width + '%',
  })
  const desktop = settings(wide),
    phone = settings(small)
  return (
    <div className="workbench" ref={stage}>
      <div
        className="set"
        style={
          {
            '--wide-size': desktop.width,
            '--wide-x': desktop.left,
            '--small-size': phone.width,
            '--small-x': phone.left,
          } as React.CSSProperties
        }
      >
        <picture>
          <source media="(max-width: 720px)" srcSet="/media/bench-mobile.webp" />
          <img
            ref={poster}
            onError={() => setFailed(true)}
            className="hero-img"
            fetchPriority="high"
            src="/media/workbench.webp"
            width={wide.width}
            height={wide.height}
            alt={tr(
              'Pip and Echo, two mechanical ducks on a workbench with a keyboard and a purple ball',
            )}
          />
        </picture>
        <div className="performer" aria-hidden="true">
          <canvas ref={canvas} />
          <picture>
            <source media="(max-width: 720px)" srcSet="/media/hero-mobile.webp" />
            <img
              ref={cutout}
              onError={() => setFailed(true)}
              fetchPriority="high"
              src="/media/hero.webp"
              width={wide.crop}
              height={wide.height}
              alt=""
            />
          </picture>
        </div>
      </div>
    </div>
  )
}

export function Ticker({ playing, toggle }: ReturnType<typeof useMotion>) {
  const tr = useTranslation()
  const belt = useRef<HTMLElement>(null)
  const drag = useRef<{ x: number; left: number } | null>(null)
  const holdUntil = useRef(0)
  const hovering = useRef(false)
  useEffect(() => {
    const el = belt.current
    if (!el) return
    const first = el.firstElementChild as HTMLElement
    let frame = 0,
      running = false,
      last = 0,
      fraction = 0,
      width = 0
    const measure = () => {
      width = first.offsetWidth
      if (width && !el.scrollLeft) el.scrollLeft = width
    }
    const normalize = () => {
      if (!width || drag.current) return
      if (el.scrollLeft < width / 2) el.scrollLeft += width
      if (el.scrollLeft > 2 * width) el.scrollLeft -= width
    }
    const advance = (now: number) => {
      if (!running || !playing || document.hidden) return
      frame = requestAnimationFrame(advance)
      const delta = last ? Math.min(now - last, 100) : 0
      last = now
      if (hovering.current || drag.current || el === document.activeElement || now < holdUntil.current)
        return
      fraction += delta * 0.04
      if (fraction >= 1) {
        el.scrollLeft += Math.floor(fraction)
        fraction %= 1
        normalize()
      }
    }
    const sync = () => {
      cancelAnimationFrame(frame)
      last = 0
      if (playing && running && !document.hidden) frame = requestAnimationFrame(advance)
    }
    const io = observeVisibility(el, (visible) => {
      running = visible
      sync()
    })
    const ro = new ResizeObserver(measure)
    ro.observe(first)
    measure()
    el.addEventListener('scroll', normalize, { passive: true })
    document.addEventListener('visibilitychange', sync)
    return () => {
      cancelAnimationFrame(frame)
      io.disconnect()
      ro.disconnect()
      el.removeEventListener('scroll', normalize)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [playing])
  const delay = () => {
    holdUntil.current = performance.now() + 2400
  }
  const end = () => {
    drag.current = null
    delay()
  }
  return (
    <div className="ticker">
      <section
        className="belt"
        ref={belt}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs keyboard focus in WebKit
        tabIndex={0}
        aria-label={tr('Feature highlights, scroll horizontally')}
        onPointerEnter={(e) => {
          hovering.current = e.pointerType === 'mouse'
        }}
        onPointerLeave={() => {
          hovering.current = false
        }}
        onWheel={(e) => {
          if (e.deltaX || e.shiftKey) delay()
        }}
        onPointerDown={(e) => {
          delay()
          if (e.pointerType === 'touch' || e.button !== 0) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft }
        }}
        onPointerMove={(e) => {
          if (drag.current) e.currentTarget.scrollLeft = drag.current.left + drag.current.x - e.clientX
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            e.currentTarget.scrollLeft += (e.key === 'ArrowRight' ? 1 : -1) * 180
          }
        }}
      >
        {[0, 1, 2, 3, 4].map((copy) => (
          <div key={copy} aria-hidden={copy !== 1}>
            {ticker.map((t) => (
              <span key={t}>
                <b aria-hidden="true">★</b> {tr(t)}
              </span>
            ))}
          </div>
        ))}
      </section>
      <button
        type="button"
        onClick={toggle}
        aria-label={tr(playing ? 'Pause hero and ticker' : 'Play hero and ticker')}
      >
        {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </button>
    </div>
  )
}
