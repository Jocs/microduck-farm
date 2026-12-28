import { useState, type ReactNode } from 'react'
import { isNative, native } from '../api'
import { useTranslation } from '../i18n'

export function DocsLink({
  section,
  className,
  label,
  opened,
  children,
}: {
  section: '' | 'gamepad' | 'controls' | 'privacy'
  className?: string
  label?: string
  opened?: () => void
  children: ReactNode
}) {
  const tr = useTranslation()
  const [failed, setFailed] = useState(false)
  const path = '/docs' + (section ? '#' + section : '')
  const href = isNative() ? 'https://microduckfarm.dev' + path : path
  return (
    <a
      href={href}
      aria-label={label}
      title={label}
      className={className}
      onClick={(e) => {
        if (!isNative()) return
        e.preventDefault()
        setFailed(false)
        void native('open_docs', { section }).then(opened, () => setFailed(true))
      }}
    >
      {children}
      {failed && (
        <span className="docs-error" role="alert">
          {tr('Open in your browser')} · {href}
        </span>
      )}
    </a>
  )
}
