import { expect, test } from '@playwright/test'

for (const failure of ['open', 'delete']) {
  test(`search survives a rejected legacy audit cache ${failure}`, async ({ page }) => {
    await page.addInitScript(stage => {
      Object.defineProperty(window, 'caches', {
        configurable: true,
        value: {
          async open() {
            if (stage === 'open') throw new DOMException('Cache unavailable', 'InvalidStateError')
            return { async delete() { throw new DOMException('Cache unavailable', 'InvalidStateError') } }
          },
        },
      })
    }, failure)

    // Skip the versioned snapshot cache so only the legacy cleanup touches storage.
    await page.route('**/data/version.json', route => route.fulfill({ json: {} }))
    const plugins = ['alpha', 'beta'].map(name => ({
      id: 'acme/' + name, owner: 'acme', name, source: 'curated', category: 'tools',
    }))
    await page.route('**/data/plugins.json', route => route.fulfill({ json: { plugins, categories: {} } }))

    await page.goto('/?q=alpha')
    await expect(page.locator('#list .prow-name a')).toHaveText('alpha')
    await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
    await page.locator('#q').fill('beta')
    await expect(page.locator('#list .prow-name a')).toHaveText('beta')
    await expect(page).toHaveURL(/q=beta/)
  })
}
