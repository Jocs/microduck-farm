import { test, expect, click, dialog, tab, select, pageSize } from './helpers'

test('language persists across the site, docs and console without resetting a simulator session', async ({
  page,
}) => {
  await page.goto('/')
  const picker = page.locator('header select')
  await expect(picker).toHaveAccessibleName('Language')
  await picker.selectOption('zh-Hans')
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
  await picker.selectOption('zh-Hant')
  await expect(page.locator('.detail-title h1')).toHaveText('Echo')
  await click(page, '釋放控制')
  await tab(page, '記錄')
  await expect(page.getByPlaceholder('搜尋事件')).toBeVisible()
  await picker.selectOption('en')
  await expect(page.getByPlaceholder('Search events')).toBeVisible()
  await expect(page.locator('.detail-title h1')).toHaveText('Echo')
  await page.reload()
  await expect(picker).toHaveValue('en')
})

test.describe('mobile language selection', () => {
  test.use({ locale: 'zh-TW', viewport: { width: 390, height: 844 } })
  test('honors browser preferences then remembers a manual choice', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant')
    await expect(page.locator('.tagline')).toHaveText('養自己的鴨子，分享快樂。')
    await click(page, '開啟導覽')
    await expect(page.locator('#main-nav a[href*="github.com"]')).toBeVisible()
    await page.getByRole('combobox', { name: '語言' }).selectOption('zh-Hans')
    await click(page, '关闭导航')
    await page.locator('header').getByRole('link', { name: '打开控制台' }).click()
    await expect(page.getByText('认识你的第一只机械鸭。')).toBeVisible()
    await pageSize(page)
    await page.getByRole('combobox', { name: '语言' }).selectOption('zh-Hant')
    await expect(page.getByText('認識你的第一隻機械鴨。')).toBeVisible()
    await pageSize(page)
  })
})

test('translated fault labels preserve simulator values and recovery', async ({ page }) => {
  await page.goto('/app/demo')
  const picker = page.locator('header select')
  await picker.selectOption('zh-Hans')
  await click(page, '模拟实验室')
  const fault = dialog(page).getByRole('combobox')
  await fault.selectOption({ label: '温度过高' })
  await expect(fault).toHaveValue('High temperature')
  await click(dialog(page), '注入故障')
  const alert = page.locator('.banner.issue')
  await expect(alert).toContainText('温度过高')
  await picker.selectOption('zh-Hant')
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
  await page.getByRole('combobox', { name: 'Language' }).selectOption('zh-Hans')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
  await expect(page.getByRole('navigation', { name: '指南章节' })).toBeVisible()
})
