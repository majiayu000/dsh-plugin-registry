import { expect, test } from '@playwright/test'

const published = [
  { id: 'acme/fixture', owner: 'acme', name: 'fixture', source: 'curated', category: 'tools', language: 'TypeScript' },
]

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:5173\/)/, route => route.abort())
  await page.route('**/data/version.json', route => route.fulfill({ json: {} }))
  await page.route('**/data/plugins.json', route => route.fulfill({ json: { plugins: published, categories: { tools: { en: 'Tools', zh: '工具' } } } }))
  await page.addInitScript(() => Object.defineProperty(navigator, 'language', { value: 'en-US' }))
})

test('blocked storage reads do not abort locale and browse initialization', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage unavailable', 'SecurityError') },
    })
  })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/?q=fixture')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
  await expect(page.locator('#list .prow-name a')).toHaveText('fixture')
  await expect(page.locator('.locale-switch')).toBeDisabled()
  await expect(page.locator('.locale-switch')).toHaveAttribute('title', /unavailable/i)
  await page.locator('#q').fill('absent')
  await expect(page.locator('#list')).toContainText('No matching plugins.')
  expect(errors).toEqual([])
})

test('blocked storage writes preserve current locale and browse functionality', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('harness-registry-locale', 'zh-CN')
    Storage.prototype.setItem = function () { throw new DOMException('Storage full', 'QuotaExceededError') }
  })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/?q=fixture')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.locator('#list .prow-name a')).toHaveText('fixture')
  await page.locator('.locale-switch').click()
  await expect(page.locator('.locale-switch')).toBeDisabled()
  await expect(page.locator('.locale-switch')).toHaveAttribute('title', /无法/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.locator('#list .prow-name a')).toHaveText('fixture')
  expect(await page.evaluate(() => localStorage.getItem('harness-registry-locale'))).toBe('zh-CN')
  expect(errors).toEqual([])
})

test('unknown saved locale falls back without preventing a valid saved switch', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('locale-fixture-set')) {
      localStorage.setItem('harness-registry-locale', 'invalid')
      sessionStorage.setItem('locale-fixture-set', '1')
    }
  })
  await page.goto('/?q=fixture')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('#list .prow-name a')).toHaveText('fixture')
  await page.locator('.locale-switch').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.locator('#list .prow-name a')).toHaveText('fixture')
  expect(await page.evaluate(() => localStorage.getItem('harness-registry-locale'))).toBe('zh-CN')
})
