import { expect, test } from '@playwright/test'

const plugin = (id, category) => ({
  id, name: id.split('/')[1], owner: 'acme', url: 'https://github.com/acme/mono', category, source: 'curated', trustLevel: 'curated',
  stars: 1, forks: 0, topics: [], description: { zh: '示例', en: 'Example' }, install: 'dsh plugin --profile web add acme-plugin', icon: '',
})
const plugins = [plugin('acme/alpha', 'tools'), plugin('acme/beta', 'music')]

// A beacon sent while the page goes away is invisible to Playwright, so keep a copy in storage.
async function openHomepage(page, url = '/') {
  await page.addInitScript(() => {
    const NativeBlob = window.Blob
    window.Blob = function (parts, options) {
      const blob = new NativeBlob(parts, options)
      blob.sourceText = parts.join('')
      return blob
    }
    navigator.sendBeacon = (target, blob) => {
      const beacons = JSON.parse(localStorage.getItem('beacons') || '[]')
      localStorage.setItem('beacons', JSON.stringify(beacons.concat({ target, ...JSON.parse(blob.sourceText) })))
      return true
    }
    navigator.clipboard.writeText = async () => {}
  })
  await page.route('**/data/version.json', route => route.fulfill({ json: {} }))
  await page.route('**/data/plugins.json', route => route.fulfill({
    json: { plugins, categories: { tools: { zh: '工具', en: 'Tools' }, music: { zh: '音乐', en: 'Music' } } },
  }))
  await page.route('**/data/plugin-shards/*.json', route => route.fulfill({
    json: { documents: Object.fromEntries(plugins.map(entry => [entry.id, { plugin: entry, related: [] }])) },
  }))
  await page.goto(url)
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
}

const beacons = page => page.evaluate(() => JSON.parse(localStorage.getItem('beacons') || '[]'))
// Phones hide the install button in the list, so open the dialog directly.
const openInstall = (page, id) => page.evaluate(pluginId => HR.openInstallDialog(HR.PUBLISHED.find(entry => entry.id === pluginId)), id)
const leave = page => page.goto('/policy.html')
const setVisibility = (page, state) => page.evaluate(value => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
  document.dispatchEvent(new Event('visibilitychange'))
}, state)

test('a homepage visit sends its searches, filters, and copies in one request without the search text', async ({ page }) => {
  await openHomepage(page)
  await page.locator('#q').pressSequentially('alph', { delay: 20 })
  await expect(page.locator('#list .prow')).toHaveCount(1)
  await openInstall(page, 'acme/alpha')
  await page.locator('[data-install-copy]').click()
  await expect(page.locator('[data-install-copy]')).toHaveClass(/done/)
  await page.keyboard.press('Escape')
  await page.locator('#q').fill('no such plugin')
  await expect(page.locator('#list .prow')).toHaveCount(0)
  await page.locator('#q').fill('')
  await page.locator('#chips [data-cat="music"]').click()
  await expect(page.locator('#list .prow')).toHaveCount(1)
  expect(await beacons(page)).toEqual([])

  await leave(page)
  const sent = await beacons(page)
  expect(sent).toHaveLength(1)
  expect(sent[0].target).toBe('/api/track')
  expect(sent[0].events).toEqual([
    { event: 'search', category: 'all', results: 1, narrowed: false, length: 4, script: 'latin', preset: '' },
    { event: 'copy', pluginId: 'acme/alpha', surface: 'home', origin: 'search' },
    { event: 'filter', category: 'music', results: 1, narrowed: true },
  ])
  expect(JSON.stringify(sent)).not.toContain('no such plugin')
})

test('a settled search without results and a suggested search are both recorded', async ({ page }) => {
  await openHomepage(page)
  await page.locator('#q').fill('nothing here')
  await expect(page.locator('#list .prow')).toHaveCount(0)
  await page.waitForTimeout(1700)
  await page.locator('[data-intent]').first().click()
  await expect(page).toHaveURL(/q=/)
  const suggestion = await page.locator('#q').inputValue()
  await leave(page)
  const [{ events }] = await beacons(page)
  expect(events).toEqual([
    expect.objectContaining({ event: 'search', results: 0, length: 12, preset: '' }),
    expect.objectContaining({ event: 'search', preset: suggestion }),
  ])
})

test('a visit without an interaction, or one that only follows a search link, sends nothing', async ({ page }) => {
  await openHomepage(page, '/?q=alpha')
  await page.locator('#sort').selectOption('stars')
  await expect(page).toHaveURL(/sort=stars/)
  await leave(page)
  expect(await beacons(page)).toEqual([])
})

for (const phone of [false, true]) {
  test(`${phone ? 'a phone sends as soon as the page is hidden, and only once' : 'a copy after looking at GitHub in another tab still joins the single request'}`, async ({ page }) => {
    await page.addInitScript(matches => {
      const original = window.matchMedia.bind(window)
      window.matchMedia = query => query.includes('coarse') ? { matches } : original(query)
    }, phone)
    await openHomepage(page, '/?q=alpha')
    await openInstall(page, 'acme/alpha')
    const copied = page.locator('[data-install-copy].done')
    if (phone) {
      await page.locator('[data-install-copy]').click()
      await expect(copied).toBeVisible()
    }
    await setVisibility(page, 'hidden')
    expect(await beacons(page)).toHaveLength(phone ? 1 : 0)
    await setVisibility(page, 'visible')
    await page.locator('[data-install-copy]').click()
    await expect(copied).toBeVisible()
    await setVisibility(page, 'hidden')
    await setVisibility(page, 'visible')
    await leave(page)
    const sent = await beacons(page)
    expect(sent).toHaveLength(1)
    expect(sent[0].events).toEqual([{ event: 'copy', pluginId: 'acme/alpha', surface: 'home', origin: 'search' }])
  })
}

test('a tab left in the background sends after five minutes and stays silent afterwards', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window)
    window.matchMedia = query => query.includes('coarse') ? { matches: false } : original(query)
  })
  await page.clock.install()
  await openHomepage(page, '/?category=music')
  await page.locator('#chips [data-cat="tools"]').click()
  await expect(page).toHaveURL(/category=tools/)
  await setVisibility(page, 'hidden')
  await page.clock.fastForward('04:50')
  expect(await beacons(page)).toEqual([])
  await page.clock.fastForward('00:20')
  expect((await beacons(page)).map(({ events }) => events)).toEqual([[{ event: 'filter', category: 'tools', results: 1, narrowed: true }]])
  await setVisibility(page, 'visible')
  await openInstall(page, 'acme/alpha')
  await page.locator('[data-install-copy]').click()
  await leave(page)
  expect(await beacons(page)).toHaveLength(1)
})

test('a page restored by the Back button is a new visit', async ({ page }) => {
  await openHomepage(page, '/?q=alpha')
  const lifecycle = (type, persisted) => page.evaluate(([name, value]) => { window.dispatchEvent(new PageTransitionEvent(name, { persisted: value })) }, [type, persisted])
  for (const visit of [1, 2]) {
    await openInstall(page, 'acme/alpha')
    await page.locator('[data-install-copy]').click()
    await expect(page.locator('[data-install-copy].done')).toBeVisible()
    await lifecycle('pagehide', true)
    await lifecycle('pagehide', true)
    expect(await beacons(page)).toHaveLength(visit)
    await lifecycle('pageshow', true)
  }
})
