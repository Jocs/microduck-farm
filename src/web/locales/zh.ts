import { interpolate, type Language, type Translate } from '../locale'
import { messages } from './messages'

// The device protocol stays in English. Translate the small set of formatted
// status messages here, after filtering logs and outside the command path.
export function translator(language: Exclude<Language, 'en'>): Translate {
  const index = language === 'zh-Hans' ? 0 : 1
  const lookup = (key: string) => (Object.hasOwn(messages, key) ? messages[key][index] : undefined)
  function status(text: string): string {
    const revoked = ' · authorization ended.'
    if (text.endsWith(revoked)) return text.slice(0, -revoked.length) + ' ' + tr('· authorization ended.')
    const exact = lookup(text)
    if (exact !== undefined) return exact
    if (text.includes(' · ')) return text.split(' · ').map(status).join(' · ')
    const part = /^part (\d+)$/.exec(text)
    if (part) return tr('part {n}', { n: part[1] })
    const retry = /^Too many attempts\. Try again in (\d+) seconds\.$/.exec(text)
    if (retry) return tr('Too many attempts. Try again in {n} seconds.', { n: retry[1] })
    const action =
      /^(.+) (in progress|completed|ended|has control|controls this duck\. Stop locally\.)$/.exec(text)
    if (action) {
      const subject = lookup(action[1]) ?? action[1]
      if (action[2] === 'ended') return tr('{mode} ended', { mode: subject })
      if (action[2] === 'has control') return tr('{source} has control', { source: subject })
      if (action[2].startsWith('controls'))
        return tr('{source} controls this duck. Stop locally.', { source: subject })
      return tr('{action} ' + action[2], { action: subject })
    }
    return text
  }
  const tr: Translate = (message, values) => interpolate(status(message), values)
  return tr
}
