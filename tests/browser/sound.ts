import { type Page, expect } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { click, dialog, stage } from './helpers'

declare global {
  interface Window {
    scorePeaks: number[]
    scoreVoices: string[]
  }
}

// Observe the actual Web Audio graph. Copy no samples or device audio out
// of the page. A second, unconnected analyser tap measures each gain stage.
export async function observeScore(page: Page) {
  await page.evaluate(() => {
    window.scorePeaks = []
    window.scoreVoices = []
    const createGain = AudioContext.prototype.createGain
    const createOscillator = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function () {
      const oscillator = createOscillator.call(this)
      queueMicrotask(() => window.scoreVoices.push(oscillator.type))
      return oscillator
    }
    AudioContext.prototype.createGain = function () {
      const level = createGain.call(this)
      const tap = this.createAnalyser()
      const slot = window.scorePeaks.push(0) - 1
      tap.fftSize = 4096
      const data = new Float32Array(tap.fftSize)
      level.connect(tap)
      const start = performance.now()
      function read() {
        tap.getFloatTimeDomainData(data)
        for (const value of data) {
          window.scorePeaks[slot] = Math.max(window.scorePeaks[slot], Math.abs(value))
        }
        if (performance.now() - start < 500) requestAnimationFrame(read)
      }
      requestAnimationFrame(read)
      return level
    }
  })
}

export async function checkScore(page: Page) {
  const panel = dialog(page)
  const started = new Date().toISOString()
  const count = () => page.evaluate(() => window.scorePeaks.length)
  await page.waitForTimeout(450)
  const before = await count()
  expect(before).toBe(0)
  await click(panel, 'Enable sound')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const voices = window.scoreVoices.filter((_, i) => window.scorePeaks[i] > 0.001)
        return [...new Set(voices)].sort()
      }),
    )
    .toEqual(['sine', 'triangle'])
  await click(panel, 'Sound on')
  const end = await count()
  await page.waitForTimeout(800)
  const after = (await count()) - end
  expect(after).toBe(0)
  const peak = await page.evaluate(() =>
    Object.fromEntries(
      ['sine', 'triangle'].map((type) => [
        type,
        Math.max(0, ...window.scorePeaks.filter((_, i) => window.scoreVoices[i] === type)),
      ]),
    ),
  )
  const engine = page.context().browser()?.browserType().name()
  const info = { started, finished: new Date().toISOString(), stage, engine, before, after, peak }
  mkdirSync('docs/evidence', { recursive: true })
  writeFileSync(
    'docs/evidence/audio-' + stage + '-' + engine + '.json',
    JSON.stringify(info, null, 2) + '\n',
  )
}
