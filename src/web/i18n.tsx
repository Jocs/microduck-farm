import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { Check, Languages, ChevronDown } from 'lucide-react'
import { interpolate, languages, preferredLanguage, type Language, type Translate } from './locale'

const preferenceKey = 'farm.language'
function readPreference(): Language {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(preferenceKey)
  } catch {
    // Private browsing may disable storage.
  }
  return preferredLanguage(
    saved,
    navigator.languages?.length ? navigator.languages : [navigator.language],
  )
}

const LanguageContext = createContext<{
  language: Language
  choose: (language: Language) => void
  tr: Translate
}>({ language: 'en', choose: () => {}, tr: interpolate })

export function useTranslation() {
  return useContext(LanguageContext).tr
}
export function useLanguage() {
  return useContext(LanguageContext).language
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  // Hydrate the English prerender before loading a Chinese catalog. Keep the
  // same React tree, including any active simulator or device session.
  const [language, setLanguage] = useState<Language>('en')
  const [chinese, setChinese] = useState<typeof import('./locales/zh')>()
  useEffect(() => {
    const update = () => setLanguage(readPreference())
    update()
    const sync = (event: StorageEvent) => {
      if (event.key === preferenceKey || event.key === null) update()
    }
    window.addEventListener('storage', sync)
    window.addEventListener('languagechange', update)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('languagechange', update)
    }
  }, [])
  useEffect(() => {
    if (language !== 'en' && !chinese) {
      import('./locales/zh').then(setChinese).catch(() => setLanguage('en'))
    }
  }, [language, chinese])
  const value = useMemo(() => {
    const active = chinese ? language : 'en'
    return {
      language: active,
      choose(next: Language) {
        setLanguage(next)
        try {
          localStorage.setItem(preferenceKey, next)
        } catch {
          // Keep the in-memory choice for this page.
        }
      },
      tr: chinese && active !== 'en' ? chinese.translator(active) : interpolate,
    }
  }, [language, chinese])
  useEffect(() => {
    document.documentElement.lang = value.language
  }, [value.language])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

const choices = Object.keys(languages) as Language[]

export function LanguagePicker() {
  const { language, choose, tr } = useContext(LanguageContext)
  const [open, setOpen] = useState(false)
  const picker = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const items = useRef<Array<HTMLButtonElement | null>>([])
  const initial = useRef(0)

  useEffect(() => {
    if (!open) return
    items.current[initial.current]?.focus()
    function outside(event: Event) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  function show(index: number) {
    initial.current = index
    setOpen(true)
  }
  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  function navigate(event: KeyboardEvent, index: number) {
    const last = choices.length - 1
    switch (event.key) {
      case 'ArrowDown':
        items.current[index === last ? 0 : index + 1]?.focus()
        break
      case 'ArrowUp':
        items.current[index === 0 ? last : index - 1]?.focus()
        break
      case 'Home':
        items.current[0]?.focus()
        break
      case 'End':
        items.current[last]?.focus()
        break
      case 'Escape':
        close()
        break
      case 'Tab':
        close()
        return
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <div className="language-picker" ref={picker}>
      <button
        type="button"
        ref={trigger}
        className="language-trigger"
        aria-label={tr('Language') + ' · ' + languages[language]}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : show(choices.indexOf(language)))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            show(event.key === 'ArrowDown' ? 0 : choices.length - 1)
          }
        }}
      >
        <Languages size={19} aria-hidden="true" />
        <span>{languages[language]}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="language-menu" role="menu" aria-label={tr('Language')}>
          {choices.map((code, index) => (
            <button
              key={code}
              type="button"
              role="menuitemradio"
              aria-checked={language === code}
              lang={code}
              tabIndex={-1}
              ref={(item) => {
                items.current[index] = item
              }}
              onKeyDown={(event) => navigate(event, index)}
              onClick={() => {
                choose(code)
                close()
              }}
            >
              {languages[code]}
              {language === code && <Check size={18} strokeWidth={3} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
