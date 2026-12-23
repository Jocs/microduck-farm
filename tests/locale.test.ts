import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actions, failures, jointNames, modes } from '../src/core/protocol'
import { interpolate, preferredLanguage } from '../src/web/locale'
import { translator } from '../src/web/locales/zh'
import { messages } from '../src/web/locales/messages'
import {
  description,
  handoff,
  faq,
  features,
  games,
  guides,
  lead,
  nav,
  paths,
  strap,
  ticker,
} from '../src/web/site/copy'

test('explicit language wins, then browser preference, script and region', () => {
  assert.equal(preferredLanguage('en', ['zh-CN']), 'en')
  assert.equal(preferredLanguage('zh-Hant', ['en']), 'zh-Hant')
  for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans-TW']) {
    assert.equal(preferredLanguage(null, ['ja', tag, 'en-US']), 'zh-Hans')
  }
  for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-CN', 'zh_hant']) {
    assert.equal(preferredLanguage('invalid', [tag]), 'zh-Hant')
  }
  assert.equal(preferredLanguage(null, ['fr', 'en-GB', 'zh']), 'en')
  assert.equal(preferredLanguage('constructor', []), 'en')
})

test('both catalogs cover site copy and preserve named placeholders', () => {
  const copy = [
    description,
    lead,
    strap,
    ...ticker,
    ...nav.map(([title]) => title),
    ...games.flatMap(([, ...text]) => text),
    ...features.flatMap(({ title, text, label, alt }) => [title, text, label, alt]),
    ...handoff.flat(),
    ...paths.flatMap(({ title, text, links }) => [title, text, ...links.map(([label]) => label)]),
    ...faq.flatMap(({ question, answer, links }) => [
      question,
      answer,
      ...links.flatMap(([label, , localizedLabel]) => [label, localizedLabel]),
    ]),
    ...guides.flatMap(([, title, lines]) => [title, ...lines]),
  ]
  for (const text of copy)
    if (text && text !== 'GameSir Nova 2 Lite') assert.ok(Object.hasOwn(messages, text), text)
  for (const label of [...actions, ...failures, ...jointNames, ...modes]) {
    if (label !== 'HOME' && label !== 'GameSir') assert.ok(Object.hasOwn(messages, label), label)
  }
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
  for (const [key, translations] of Object.entries(messages)) {
    assert.doesNotMatch(key, /MicroDuck/)
    for (const text of translations) {
      assert.ok(text.trim(), key)
      assert.doesNotMatch(text, /MicroDuck|机械鸭|機械鴨/)
      assert.deepEqual(slots(text), slots(key), key)
    }
  }
})

test('render translated statuses and keep user values and unknown diagnostics intact', () => {
  const tr = translator('zh-Hans')
  assert.equal(tr('Remove {name}?', { name: 'Stop' }), '移除 Stop？')
  assert.equal(interpolate('Remove {name}?', { name: '$&{name}' }), 'Remove $&{name}?')
  assert.equal(tr('High temperature · offline'), '温度过高 · 离线')
  assert.equal(tr('Undocumented telemetry'), 'Undocumented telemetry')
  assert.equal(translator('zh-Hant')('Settings'), '設定')
})
