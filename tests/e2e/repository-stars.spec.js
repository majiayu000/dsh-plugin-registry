import { expect, test } from '@playwright/test'

test('browse and dashboard count Stars by repository, not by package', async ({ page }) => {
  const generatedAt = '2026-08-25T00:00:00.000Z'
  const entries = [
    ['acme/kit', 29], ['acme/kit#one', 29], ['acme/kit#two', 29],
    ['acme/other', 7], ['orbit/kit', 5],
  ]
  const plugins = entries.map(([id, stars]) => ({
    id, owner: id.split('/')[0], name: id.split('/')[1], stars, forks: 0,
    url: 'https://github.com/' + id.split('#')[0], category: 'tools',
    source: 'curated', trustLevel: 'curated', verification: { manifest: 'not_checked' },
  }))
  await page.route('**/data/version.json', route => route.fulfill({ json: { schemaVersion: 1, generatedAt } }))
  await page.route('**/data/plugins.json', route => route.fulfill({
    json: { schemaVersion: 2, generatedAt, categories: { tools: { zh: '工具', en: 'Tools' } }, plugins },
  }))
  await page.goto('/')
  await expect(page.locator('#st-stars')).toHaveText('41')
  await expect(page.locator('#st-count')).toHaveText('5')
  await page.locator('#q').fill('acme/other')
  await expect(page.locator('#list .prow')).toHaveCount(1)
  await expect(page.locator('#st-stars')).toHaveText('41')
  await page.goto('/dashboard.html')
  await expect(page.locator('#k-stars')).toHaveText('41')
  await expect(page.locator('#k-count')).toHaveText('5')
})
