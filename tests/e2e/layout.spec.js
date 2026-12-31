import { expect, test } from '@playwright/test'
import { serveRegistry } from '../helpers/e2e-registry.mjs'

const chooseLanguage = (page, locale) => page.addInitScript(value => localStorage.setItem('harness-registry-locale', value), locale)
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

for (const locale of ['zh-CN', 'en-US']) {
  test(`search results and stats fit every screen width (${locale})`, async ({ page }) => {
    await serveRegistry(page, { prerendered: true })
    await chooseLanguage(page, locale)
    await page.goto('/?q=acme')
    await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
    // The widest state of the bar: a note about hidden entries and the button to clear filters.
    await page.locator('#source').selectOption('curated')
    await page.locator('#list-note').evaluate(note => { note.textContent += ' · 1,234 low-signal entries hidden — show all' })
    for (const width of [320, 390, 600, 640, 768, 960, 1024, 1200, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await overflow(page), `homepage at ${width}`).toBe(0)
      const sort = await page.locator('#sort').boundingBox()
      expect(sort.x + sort.width, `sort menu at ${width}`).toBeLessThanOrEqual(width)
    }
    await page.goto('/dashboard')
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    for (const width of [320, 360, 390, 768, 1200]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await overflow(page), `dashboard at ${width}`).toBe(0)
    }
  })
}

/** Where the parts of the homepage are. Category names differ in length, so their row counts as one part. */
const positions = page => page.evaluate(() => Object.fromEntries(
  ['.discovery-row', '.intent-row', '.statstrip .ss', '#chips', '.filterbar .sel', '.section-label', '#list'].flatMap(selector => [...document.querySelectorAll(selector)]
    .map((element, i) => [`${selector} ${i}`, ['x', 'y'].map(side => Math.round(element.getBoundingClientRect()[side] + (side === 'y' ? scrollY : 0))).join()]))))

test('on a desktop screen neither the translation nor a longer result note moves the page', async ({ page }) => {
  await serveRegistry(page, { prerendered: true })
  await chooseLanguage(page, 'en-US')
  // Windows and Linux have narrower digits and wider letters than macOS, which moved a limit in ch.
  await page.route('**/assets/registry.css*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}\n:root { --font-display: ${font}; --font-body: ${font}; }` })
  })
  let font
  for (const [width, family] of [[1200, 'Arial, sans-serif'], [1440, 'Arial, sans-serif'], [1200, 'system-ui, sans-serif']]) {
    font = family
    await page.setViewportSize({ width, height: 850 })
    const translate = Promise.withResolvers()
    await page.route('**/assets/i18n.js*', async route => { await translate.promise; await route.continue() })
    await page.goto('/', { waitUntil: 'commit' })
    await expect(page.locator('footer')).toBeAttached()
    await expect(page.locator('.filterbar')).toHaveCSS('border-top-width', '1px')
    const before = await positions(page)
    translate.resolve()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
    expect(await positions(page), `translated at ${width}`).toEqual(before)
    await page.evaluate(() => {
      document.getElementById('list-note').textContent = '1,714 results, 12 similar · 1,621 low-signal entries hidden — show all'
      document.getElementById('clear-filters').hidden = false
    })
    expect(await positions(page), `filtered at ${width}`).toEqual(before)
    await page.unroute('**/assets/i18n.js*')
  }
})

test('a tap anywhere on a phone row opens the plugin', async ({ page }) => {
  await serveRegistry(page, { prerendered: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const row = page.locator('.prow').filter({ hasText: 'dsh-memory' })
  await row.scrollIntoViewIfNeeded()
  const box = await row.boundingBox()
  await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2)
  await expect(page).toHaveURL(/\/plugins\/acme\/dsh-memory\/$/)
})

test('other controls inside a phone row keep their own tap', async ({ page }) => {
  await serveRegistry(page, { prerendered: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const row = page.locator('.prow').first()
  await row.locator('.prow-main').evaluate(main => {
    main.insertAdjacentHTML('beforeend', '<button type="button" id="probe">probe</button><a href="#probe-link" id="probe-link">link</a>')
    main.querySelector('#probe').addEventListener('click', event => { event.target.textContent = 'pressed' })
  })
  await page.locator('#probe').click()
  await expect(page.locator('#probe')).toHaveText('pressed')
  await page.locator('#probe-link').click()
  await expect(page).toHaveURL(/\/#probe-link$/)
})

test('desktop rows stay selectable text and leave the install button to itself', async ({ page }) => {
  await serveRegistry(page, { prerendered: true })
  await page.setViewportSize({ width: 1200, height: 844 })
  await page.goto('/')
  const description = page.locator('.prow-desc').first()
  await description.scrollIntoViewIfNeeded()
  await description.dblclick({ position: { x: 12, y: 8 } })
  expect(await page.evaluate(() => getSelection().toString().trim())).not.toBe('')
  await expect(page).toHaveURL(/\/$/)
  // The click fails when anything covers the button.
  await page.locator('.prow-act button').first().click()
  await expect(page).toHaveURL(/\/$/)
})

test('the keyboard can skip from the search box to the results', async ({ page }) => {
  await serveRegistry(page, { prerendered: true })
  await chooseLanguage(page, 'en-US')
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await page.locator('#q').focus()
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to plugin list' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  const list = page.getByRole('list', { name: 'Plugin list' })
  await expect(list).toBeFocused()
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await page.keyboard.press('Tab')
  await expect(page.locator('.prow-name a').first()).toBeFocused()
})

test.describe('update time', () => {
  test.use({ timezoneId: 'America/New_York' })
  test('the stats page shows it for the visitor clock and time zone', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-01-02T03:00:00Z'))
    await serveRegistry(page, { prerendered: true })
    await chooseLanguage(page, 'en-US')
    await page.goto('/dashboard')
    await expect(page.locator('#updated')).toHaveText('Generated: Dec 30, 2026, 21:06 (EST)')
    await expect(page.locator('[data-freshness]')).toHaveText('Data updated 2d ago')
    await expect(page.locator('[data-freshness]')).toHaveClass(/stale/)
  })
})
