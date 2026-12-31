import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

const id = 'Acme/Tool#packages/Core'

// Static hosting answers an address in another letter case with the 404 page.
async function serveNotFound(page) {
  const body = await readFile(new URL('../../404.html', import.meta.url), 'utf8')
  await page.route('**/plugins/**', route => new URL(route.request().url()).pathname === '/plugins/Acme/Tool/packages/Core/'
    ? route.fulfill({ contentType: 'text/html', body: '<h1>Core page</h1>' })
    : route.fulfill({ status: 404, contentType: 'text/html', body }))
  await page.route('**/data/plugin-shards/*.json', route => route.fulfill({
    json: { homepage: '/', documents: { [id.toLowerCase()]: { plugin: { id } } } },
  }))
}

test('the not-found page sends another spelling of a listed plugin to its address', async ({ page }) => {
  await serveNotFound(page)
  await page.goto('/plugins/acme/tool/packages/core')
  await expect(page.getByRole('heading', { name: 'Core page' })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/plugins/Acme/Tool/packages/Core/')
})

test('the not-found page stays for a plugin that is not listed', async ({ page }) => {
  await serveNotFound(page)
  const lookup = page.waitForResponse('**/data/plugin-shards/*.json')
  await page.goto('/plugins/acme/missing/')
  await lookup
  await expect(page.locator('h1')).toHaveText(/没有找到这个插件|Plugin not found/)
  expect(new URL(page.url()).pathname).toBe('/plugins/acme/missing/')
})
