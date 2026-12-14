import { expect, test } from '@playwright/test'

const auditUrl = '**/data/registry-audit.json'
const audit = {
  pendingReview: ['dsh-text', 'dsh-tools'].map(name => ({
    id: 'acme/' + name, name, url: 'https://example.invalid/' + name, icon: 'data:image/svg+xml,%3Csvg%20xmlns="http://www.w3.org/2000/svg"/%3E',
  })),
}

test.beforeEach(async ({ page }) => {
  const plugins = [{ id: 'acme/live', owner: 'acme', name: 'live', source: 'curated' }]
  await page.route('**/data/version.json', route => route.fulfill({ json: {} }))
  await page.route('**/data/plugins.json', route => route.fulfill({ json: { plugins, categories: {} } }))
  await page.goto('/?q=live')
  await expect(page.locator('#list .prow-name a')).toHaveText('live')
})

test('typing during a pending audit shares the request and renders the latest query', async ({ page }) => {
  const release = Promise.withResolvers()
  let requests = 0
  await page.route(auditUrl, async route => {
    requests++
    await release.promise
    await route.fulfill({ json: audit })
  })

  const started = page.waitForRequest(auditUrl)
  await page.locator('#manifest').selectOption('not_validated')
  await started
  await page.locator('#q').fill('dsh')
  await page.locator('#q').fill('dsh-t')
  await page.locator('#q').fill('dsh-text')
  release.resolve()

  await expect(page.locator('#list .prow-name a')).toHaveText('dsh-text')
  await expect(page.locator('#list .prow-act button')).toHaveCount(0)
  await expect(page).toHaveURL(/q=dsh-text&manifest=not_validated/)
  expect(requests).toBe(1)
})

test('a late audit failure cannot overwrite the published list', async ({ page }) => {
  const note = page.locator('#list-note')
  const summary = await note.textContent()
  const release = Promise.withResolvers()
  await page.route(auditUrl, async route => {
    await release.promise
    await route.fulfill({ status: 503, body: 'unavailable' })
  })
  // Wait for the actual rejected load, not just the HTTP response headers.
  await page.evaluate(() => {
    const load = window.HR.loadPending
    window.HR.loadPending = () => {
      const request = load()
      window.auditSettled = request.catch(() => {})
      return request
    }
  })

  const started = page.waitForRequest(auditUrl)
  await page.locator('#manifest').selectOption('not_validated')
  await started
  await page.locator('#manifest').selectOption('all')
  await expect(note).toHaveText(summary)
  release.resolve()
  await page.evaluate(() => window.auditSettled)

  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
  await expect(note).toHaveText(summary)
  await expect(page.locator('#list .prow-name a')).toHaveText('live')
  await expect(page).toHaveURL(/\?q=live$/)
})

test('an active audit failure can be retried on the same page', async ({ page }) => {
  let requests = 0
  await page.route(auditUrl, route => route.fulfill(++requests === 1
    ? { status: 503, body: 'unavailable' }
    : { json: audit }))

  await page.locator('#manifest').selectOption('not_validated')
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'failed')
  await page.locator('#q').fill('dsh-tools')
  await expect(page.locator('#list .prow-name a')).toHaveText('dsh-tools')
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
  expect(requests).toBe(2)
})
