import { useLanguage, useTranslation } from '../i18n'

export function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <span className="kicker tw:flex tw:items-center tw:uppercase tw:text-[14px] tw:font-black tw:tracking-[0.13em] tw:gap-[12px] tw:mb-[16px]">
      {children}
    </span>
  )
}

export function Heading({
  number,
  label,
  title,
  accent,
}: {
  number: string
  label: string
  title: string
  accent: string
}) {
  const tr = useTranslation()
  const language = useLanguage()
  return (
    <>
      <Kicker>
        <span className="num">{number}</span> {tr(label)}
      </Kicker>
      <h2>
        {tr(title)}
        {language === 'en' && ' '}
        <span>{tr(accent)}</span>
      </h2>
    </>
  )
}
