import { useLanguage, useTranslation } from '../i18n'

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
      <span className="kicker">
        <span className="num">{number}</span> {tr(label)}
      </span>
      <h2>
        {tr(title)}
        {language === 'en' && ' '}
        <span>{tr(accent)}</span>
      </h2>
    </>
  )
}
