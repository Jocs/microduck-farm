import { defineConfig, chromium, webkit } from '@playwright/test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
const app = process.env.FARM_ORIGIN || 'http://127.0.0.1:8787'
const chromiumBin = chromium.executablePath()
const webkitBin = existsSync(webkit.executablePath())
  ? webkit.executablePath()
  : resolve('.work/webkit/pw_run.sh')
export default defineConfig({
  testDir: './tests/browser',
  timeout: 80000,
  expect: { timeout: 9500 },
  workers: 1,
  retries: 0,
  fullyParallel: false,
  reporter: [['list'], ['json', { outputFile: process.env.FARM_REPORT || '.work/playwright.json' }]],
  use: {
    baseURL: app,
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    actionTimeout: 9000,
    navigationTimeout: 24000,
    reducedMotion: 'reduce',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    ignoreHTTPSErrors: false,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: existsSync(chromiumBin) ? { executablePath: chromiumBin } : { channel: 'chrome' },
      },
    },
    {
      name: 'webkit',
      use: {
        browserName: 'webkit',
        launchOptions: existsSync(webkitBin) ? { executablePath: webkitBin } : {},
      },
    },
  ],
})
