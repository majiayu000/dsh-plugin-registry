import { expect, test } from '@playwright/test'
import { serveRegistry, visibleChinese } from '../helpers/e2e-registry.mjs'

const savedLocale = page => page.evaluate(() => localStorage.getItem('harness-registry-locale'))
const useBrowserLanguage = (page, language) => page.addInitScript(value => Object.defineProperty(navigator, 'language', { value }), language)

test('a link can choose the language without changing the saved one', async ({ page }) => {
  await serveRegistry(page)
  await useBrowserLanguage(page, 'zh-CN')
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await page.evaluate(() => localStorage.setItem('harness-registry-locale', 'zh-CN'))

  await page.goto('/?lang=en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('.nav a').first()).toHaveText('Browse')
  // Searching rewrites the address; the language has to stay in it.
  await page.locator('#q').fill('terminal')
  await expect(page.locator('#list .prow')).toHaveCount(1)
  await expect(page).toHaveURL(/\?q=terminal&lang=en$/)
  // Following links inside the site keeps the language of this visit.
  await page.locator('.nav a[href="/publish"]').click()
  await expect(page).toHaveTitle('Publish Plugin — DeepSeek Harness Plugin Registry')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  expect(await savedLocale(page)).toBe('zh-CN')
})

test('a Chinese link works for a reader who saved English', async ({ page }) => {
  await serveRegistry(page)
  await useBrowserLanguage(page, 'en-US')
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('harness-registry-locale', 'en-US'))
  await page.goto('/policy?lang=zh-CN')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page).toHaveTitle('收录规范 — DeepSeek Harness Plugin Registry')
  expect(await savedLocale(page)).toBe('en-US')
  await page.goto('/policy?lang=fr')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
})

test('the language switch saves the choice and updates the address', async ({ page }) => {
  await serveRegistry(page)
  await useBrowserLanguage(page, 'zh-CN')
  await page.goto('/?q=terminal&lang=zh')
  await page.locator('.locale-switch').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page).toHaveURL(/\?q=terminal&lang=en$/)
  expect(await savedLocale(page)).toBe('en-US')
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
})

test('the prerendered homepage is fully English before any data loads', async ({ page }) => {
  await serveRegistry(page, { prerendered: true })
  await useBrowserLanguage(page, 'en-US')
  const dataRequests = []
  page.on('request', request => { if (request.url().includes('/data/')) dataRequests.push(request.url()) })
  await page.goto('/')
  await expect(page.locator('#list-note')).toHaveText('3 results')
  await expect(page.locator('.prow-desc')).toHaveText(['A terminal toolkit', 'Long-term memory', '搜索插件'])
  await expect(page.locator('.prow').filter({ hasText: 'dsh-memory' }).locator('.prow-meta')).toHaveText('@acmeMemory')
  await expect(page.locator('#chips [data-cat="tools"]')).toHaveText('Tools & Capabilities 2')
  await expect(page.getByLabel('Search plugins')).toHaveAttribute('id', 'q')
  expect(await visibleChinese(page)).toEqual([])
  // An author's words stay as written, even where the site has a translation for the same word.
  await expect(page.locator('.prow-name a').nth(2)).toHaveText('插件')
  expect(dataRequests).toEqual([])
})

test('English suggestions search for English words', async ({ page }) => {
  await serveRegistry(page, { prerendered: true })
  await useBrowserLanguage(page, 'en-US')
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  expect(await page.locator('.intent-row button').evaluateAll(buttons => buttons.map(button => button.dataset.intent)))
    .toEqual(['terminal', 'notification', 'web search', 'workflow', 'memory'])
  await page.getByRole('button', { name: 'Memory', exact: true }).first().click()
  await expect(page.locator('#q')).toHaveValue('memory')
  await expect(page.locator('.prow-name a').first()).toHaveText('dsh-memory')
  expect(await visibleChinese(page)).toEqual([])
})

for (const path of ['/dashboard', '/publish', '/policy']) {
  test(`${path} has no Chinese left in English`, async ({ page }) => {
    await serveRegistry(page, { prerendered: true })
    await useBrowserLanguage(page, 'en-US')
    await page.goto(path)
    await expect(page.locator('.locale-switch')).toHaveText('中')
    await expect.poll(() => visibleChinese(page)).toEqual([])
    expect(await page.title()).not.toMatch(/\p{Script=Han}/u)
  })
}
