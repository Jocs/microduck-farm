import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Languages, ChevronDown } from 'lucide-react'
import {
  interpolate,
  isLanguage,
  languages,
  preferredLanguage,
  type Language,
  type Translate,
} from './locale'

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

export function LanguagePicker() {
  const { language, choose, tr } = useContext(LanguageContext)
  return (
    <label className="language-picker" title={tr('Language')}>
      <Languages size={19} aria-hidden="true" />
      <span aria-hidden="true">{languages[language]}</span>
      <ChevronDown size={14} aria-hidden="true" />
      <select
        aria-label={tr('Language')}
        value={language}
        onChange={(event) => {
          const next = event.currentTarget.value
          if (isLanguage(next)) choose(next)
        }}
      >
        {Object.entries(languages).map(([code, label]) => (
          <option key={code} value={code} lang={code}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}
