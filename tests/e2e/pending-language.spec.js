import { expect, test } from '@playwright/test'

const icon = 'data:image/svg+xml,%3Csvg%20xmlns="http://www.w3.org/2000/svg"/%3E'
const published = [
  { id: 'acme/live', owner: 'acme', name: 'live', source: 'curated', category: 'tools', language: 'TypeScript', icon },
]
const pendingReview = [
  { id: 'acme/dsh-rust', name: 'dsh-rust', url: 'https://example.invalid/rust', category: 'tools', language: 'Rust', icon },
  { id: 'acme/dsh-js', name: 'dsh-js', url: 'https://example.invalid/js', category: 'tools', language: 'TypeScript', icon },
]

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:5173\/)/, route => route.abort())
  await page.route('**/data/version.json', route => route.fulfill({ json: {} }))
  await page.route('**/data/plugins.json', route => route.fulfill({ json: { plugins: published, categories: { tools: { en: 'Tools', zh: '工具' } } } }))
  await page.route('**/data/registry-audit.json', route => route.fulfill({ json: { pendingReview } }))
})

test('a linked candidate-only language survives hydration and filters pending rows', async ({ page }) => {
  await page.goto('/?manifest=not_validated&language=Rust')
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
  await expect(page.locator('#language')).toHaveValue('Rust')
  await expect(page.locator('#list .prow-name a')).toHaveText('dsh-rust')
  await expect(page).toHaveURL(/manifest=not_validated&language=Rust$/)
})

test('pending languages appear on selecting candidate view and reset after leaving it', async ({ page }) => {
  await page.goto('/?q=live')
  await expect(page.locator('#list .prow-name a')).toHaveText('live')
  await expect(page.locator('#language option[value="Rust"]')).toHaveCount(0)
  await page.locator('#q').fill('')
  await page.locator('#manifest').selectOption('not_validated')
  await expect(page.locator('#language option[value="Rust"]')).toHaveCount(1)
  await page.locator('#language').selectOption('Rust')
  await expect(page.locator('#list .prow-name a')).toHaveText('dsh-rust')
  await page.locator('#manifest').selectOption('all')
  await expect(page.locator('#language')).toHaveValue('all')
  await expect(page.locator('#language option[value="Rust"]')).toHaveCount(0)
  await expect(page.locator('#list .prow-name a')).toHaveText('live')
})
