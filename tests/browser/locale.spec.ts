import type { Page } from '@playwright/test'
import { click, dialog, expect, pageSize, select, tab, test } from './helpers'

async function pick(page: Page, name: string) {
  const inConsole = new URL(page.url()).pathname.startsWith('/app')
  if (inConsole)
    await page
      .locator('.console-header')
      .getByRole('button', { name: /^(Settings|设置|設定)$/ })
      .click()
  const trigger = page.locator('footer .language-trigger, dialog .language-trigger')
  await trigger.click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(trigger).toHaveText(name)
  await expect(page.getByRole('menu')).toHaveCount(0)
  if (inConsole) await page.keyboard.press('Escape')
}

test('language persists across the site, docs and console without resetting a simulator session', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('footer .language-trigger')).toHaveAccessibleName('Language · English')
  await pick(page, '简体中文')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
  await expect(page.locator('.tagline')).toHaveText('养自己的鸭子，分享快乐。')
  await expect(page.locator('.lead')).toHaveText(
    '把你的 MicroDuck 带进农场，随时随地玩耍，也可以把控制权交给朋友。',
  )
  await expect(page.locator('#play h2')).toHaveText(/选择\s*任务/)
  await page.locator('#main-nav').getByRole('link', { name: '文档' }).click()
  await expect(page).toHaveTitle(/安装、控制和隐私/)
  await page.getByRole('link', { name: '体验模拟器' }).click()
  await expect(page).toHaveTitle(/模拟控制台/)
  await select(page, 'echo')
  await click(page, '接管控制')
  await expect(dialog(page)).toContainText('Echo')
  await dialog(page).getByRole('checkbox').check()
  await click(dialog(page), '确认接管')
  await expect(page.getByRole('button', { name: '释放控制', exact: true })).toBeVisible()
  await pick(page, '繁體中文')
  await expect(page.locator('.detail-title h1')).toHaveText('Echo')
  await click(page, '釋放控制')
  await tab(page, '記錄')
  await expect(page.getByPlaceholder('搜尋事件')).toBeVisible()
  await pick(page, 'English')
  await expect(page.getByPlaceholder('Search events')).toBeVisible()
  await expect(page.locator('.detail-title h1')).toHaveText('Echo')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('header .language-trigger')).toHaveCount(0)
})

test.describe('mobile language selection', () => {
  test.use({ locale: 'zh-TW', viewport: { width: 390, height: 844 } })
  test('honors browser preferences then remembers a manual choice', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant')
    await expect(page.locator('.tagline')).toHaveText('養自己的鴨子，分享快樂。')
    await expect(page.locator('header .language-trigger')).toHaveCount(0)
    await page.getByRole('button', { name: '語言 · 繁體中文' }).click()
    await expect(page.locator('footer .language-trigger')).toBeInViewport()
    await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 })
    await page.getByRole('menuitemradio', { name: '简体中文' }).click()
    await page.locator('header').getByRole('link', { name: '打开控制台' }).click()
    await expect(page.getByText('认识你的第一只机械鸭。')).toBeVisible()
    await pageSize(page)
    await pick(page, '繁體中文')
    await expect(page.getByText('認識你的第一隻機械鴨。')).toBeVisible()
    await pageSize(page)
  })
})

test('translated fault labels preserve simulator values and recovery', async ({ page }) => {
  await page.goto('/app/demo')
  await pick(page, '简体中文')
  await click(page, '模拟实验室')
  const fault = dialog(page).getByRole('combobox')
  await fault.selectOption({ label: '温度过高' })
  await expect(fault).toHaveValue('High temperature')
  await click(dialog(page), '注入故障')
  const alert = page.locator('.banner.issue')
  await expect(alert).toContainText('温度过高')
  await pick(page, '繁體中文')
  await expect(alert).toContainText('溫度過高')
  await click(alert, '恢復')
  await expect(alert).toHaveCount(0)
})

test('a manual choice still works when browser storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Unavailable', 'SecurityError')
      },
    })
  })
  await page.goto('/docs')
  await pick(page, '简体中文')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
  await expect(page.getByRole('navigation', { name: '指南章节' })).toBeVisible()
})

test('language menu supports keyboard navigation, dismissal and focus return', async ({ page }) => {
  await page.goto('/docs')
  await expect(page.locator('header .language-trigger')).toHaveCount(0)
  await expect(page.locator('footer')).not.toContainText('kissqy')
  const trigger = page.getByRole('button', { name: 'Language · English' })
  await trigger.press('ArrowDown')
  const current = page.getByRole('menuitemradio', { checked: true })
  await expect(current).toHaveText('English')
  await expect(current).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('menuitemradio', { name: '繁體中文' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.click()
  await page.locator('h1').click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await trigger.press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('menu')).toHaveCount(0)
  // WebKit may skip links when full keyboard access is off.
  await expect(trigger).not.toBeFocused()
  await trigger.press('Enter')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: '語言 · 繁體中文' })).toBeFocused()
})

test('Escape closes the settings menu before the dialog', async ({ page }) => {
  await page.goto('/app')
  await click(page, 'Settings')
  const picker = dialog(page).getByRole('button', { name: 'Language · English' })
  await picker.click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toBeFocused()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await picker.click()
  await page.getByRole('menuitemradio', { name: '简体中文' }).click()
  await expect(dialog(page)).toHaveAccessibleName('设置')
})
