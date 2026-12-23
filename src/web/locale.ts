export const languages = {
  en: 'English',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
} as const
export type Language = keyof typeof languages

export function isLanguage(value: string | null): value is Language {
  return !!value && Object.hasOwn(languages, value)
}

export function preferredLanguage(saved: string | null, preferences: readonly string[]): Language {
  if (isLanguage(saved)) return saved
  for (const preference of preferences) {
    const [language, ...tags] = preference.toLowerCase().split(/[-_]/)
    if (language === 'en') return 'en'
    if (language !== 'zh') continue
    if (tags.includes('hans')) return 'zh-Hans'
    return tags.some((tag) => ['hant', 'tw', 'hk', 'mo'].includes(tag)) ? 'zh-Hant' : 'zh-Hans'
  }
  return 'en'
}

export type Translate = (message: string, values?: Record<string, string | number>) => string

export function interpolate(message: string, values?: Record<string, string | number>) {
  if (!values) return message
  return message.replace(/\{(\w+)\}/g, (token, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : token,
  )
}
