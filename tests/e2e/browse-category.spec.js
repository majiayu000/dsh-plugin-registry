import { expect, test } from '@playwright/test'

async function openDirectory(page, url, plugins) {
  const categories = {
    tools: { zh: '工具', en: 'Tools' },
    music: { zh: '音乐', en: 'Music' },
  }
  await page.route('**/data/version.json', route => route.fulfill({ json: {} }))
  await page.route('**/data/plugins.json', route => route.fulfill({ json: { plugins, categories } }))
  await page.goto(url)
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
}

async function expectSelection(page, category) {
  const chips = page.locator('#chips')
  await expect(chips.locator('.chip.on')).toHaveAttribute('data-cat', category)
  await expect(chips.getByRole('button', { pressed: true })).toHaveAttribute('data-cat', category)
  await expect(chips.locator('.chip:not(.on)[aria-pressed="false"]')).toHaveCount(2)
}

test('category buttons expose the active filter after clicks, keyboard selection and reset', async ({ page }) => {
  await openDirectory(page, '/?q=live&sort=stars', [
    { id: 'acme/live', name: 'live', owner: 'acme', category: 'tools', source: 'curated' },
  ])
  await expectSelection(page, 'all')

  const tools = page.locator('#chips [data-cat="tools"]')
  await tools.click()
  await expect(page).toHaveURL(/\?q=live&category=tools&sort=stars$/)
  await expectSelection(page, 'tools')
  await expect(page.locator('#list .prow-name a')).toHaveText('live')

  const music = page.locator('#chips [data-cat="music"]')
  await music.press('Enter')
  await expect(page).toHaveURL(/\?q=live&category=music&sort=stars$/)
  await expectSelection(page, 'music')
  await expect(page.locator('#list .prow-empty')).toBeVisible()

  await page.locator('#chips [data-cat="all"]').press('Space')
  await expect(page).toHaveURL(/\?q=live&sort=stars$/)
  await expectSelection(page, 'all')
  await expect(page.locator('#list .prow-name a')).toHaveText('live')
})

test('an empty directory keeps the linked category selected until All is activated', async ({ page }) => {
  await openDirectory(page, '/?category=tools', [])
  await expectSelection(page, 'tools')
  await page.locator('#chips [data-cat="all"]').click()
  await expect(page).toHaveURL(/\/$/)
  await expectSelection(page, 'all')
  await expect(page.locator('#list .prow-empty')).toBeVisible()
})

test('a linked display-name query finds curated plugins with different repository names', async ({ page }) => {
  await openDirectory(page, '/?q=Notebook+Canvas', [
    { id: 'acme/dsh-bundle', name: 'Notebook Canvas', owner: 'acme', category: 'tools', source: 'curated' },
    { id: 'other/canvas', name: 'Canvas Helper', owner: 'other', category: 'tools', source: 'curated' },
  ])
  await expect(page.locator('#list .prow-name a')).toHaveText('Notebook Canvas')
  await page.locator('#q').fill('acme notebook')
  await expect(page.locator('#list .prow-name a')).toHaveText('Notebook Canvas')
})
