import { Button } from '@/components/ui/Button'
import { useTranslation } from './i18n'
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { X, OctagonX, Check, TriangleAlert, LoaderCircle } from 'lucide-react'
import { url } from './api'
import type { Farm } from './farm'
import type { Skin } from '../core/protocol'
export const brand = 'Microduck Farm'
export function Brand({ home = '/', small = false }: { home?: string; small?: boolean }) {
  return (
    <a className={'brand ' + (small ? 'brand-sm' : '')} href={url(home)} aria-label={brand}>
      <img src="/favicon.svg" width="54" height="45" alt="" />
      <span>
        Microduck <em>Farm</em>
      </span>
    </a>
  )
}
export function Portrait({ skin, front = false }: { skin: Skin; front?: boolean }) {
  return (
    <img
      className="portrait"
      src={'/media/' + skin + '.webp'}
      width="680"
      height="780"
      loading={front ? 'eager' : 'lazy'}
      alt=""
      draggable={false}
    />
  )
}
export function Dialog({
  title,
  close,
  children,
  headerAction,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  headerAction?: ReactNode
  wide?: boolean
}) {
  const tr = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const pressedOutside = useRef<number | null>(null)
  function outside(e: PointerEvent<HTMLDialogElement>) {
    if (e.target !== e.currentTarget) return false
    const r = e.currentTarget.getBoundingClientRect()
    return e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom
  }
  useEffect(() => {
    const d = ref.current
    const focused = document.activeElement
    if (d && !d.open) d.showModal()
    return () => {
      d?.close()
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={'sheet ' + (wide ? 'wide' : '')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onPointerDown={(e) => {
        pressedOutside.current = e.isPrimary && e.button === 0 && outside(e) ? e.pointerId : null
      }}
      onPointerCancel={() => {
        pressedOutside.current = null
      }}
      onPointerUp={(e) => {
        const startedOutside = pressedOutside.current === e.pointerId
        pressedOutside.current = null
        if (startedOutside && outside(e)) close()
      }}
    >
      <header>
        <h2>{title}</h2>
        {headerAction}
        <Button variant="icon" aria-label={tr('Close dialog')} onClick={close}>
          <X />
        </Button>
      </header>
      <div className="sheet-body">{children}</div>
    </dialog>
  )
}
export function Stop({ farm, before }: { farm: Farm; before?: () => void }) {
  const tr = useTranslation()
  const readOnly = farm.duck?.simulated === false && !farm.owns
  return (
    <Button
      variant="stop"
      disabled={readOnly}
      title={tr(
        readOnly
          ? 'Use the original console to stop.'
          : farm.duck?.simulated === false
            ? 'Release Farm input. Verify the duck has stopped on site.'
            : 'End Farm activity and request hold. This cannot stop external control.',
      )}
      onClick={() => {
        before?.()
        void farm.send('stop')
      }}
    >
      <OctagonX size={20} />
      {tr(readOnly ? 'Stop unavailable' : 'Stop')}
    </Button>
  )
}
export function Feedback({ farm }: { farm: Farm }) {
  const tr = useTranslation()
  const r = farm.notices.get(farm.current)
  const pending =
    r?.stage === 'requested' ||
    (r?.stage === 'accepted' &&
      !(farm.localPilot() && r.reason === 'Input accepted by the original console.'))
  const warn = r?.stage === 'rejected' || r?.stage === 'unknown'
  const Icon = pending ? LoaderCircle : warn ? TriangleAlert : Check
  return (
    <div className={'receipt ' + (warn ? 'warn' : '')} role="status">
      {r && (
        <>
          <Icon className={pending ? 'spin' : ''} size={16} />
          <b>{tr(r.stage)}</b> {tr(r.reason)}
        </>
      )}
    </div>
  )
}
