import { expect, test } from '@playwright/test'

const categories = { tools: { zh: '工具', en: 'Tools' }, notify: { zh: '通知', en: 'Notifications' } }
const plugin = (name, overrides = {}) => ({ id: 'acme/' + name, name, owner: 'acme', category: 'tools', source: 'curated', stars: 0, ...overrides })
const many = Array.from({ length: 150 }, (_, i) => plugin('dsh-widget-' + String(i).padStart(3, '0'), { stars: 1000 - i }))

async function openDirectory(page, url, plugins) {
  await page.route('**/data/version.json', route => route.fulfill({ json: {} }))
  await page.route('**/data/plugins.json', route => route.fulfill({ json: { plugins, categories } }))
  await page.addInitScript(() => localStorage.setItem('harness-registry-locale', 'zh-CN'))
  await page.goto(url)
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
}

test('an unfinished IME composition changes neither the results nor the address', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'composition is driven through CDP')
  await openDirectory(page, '/?q=widget', [plugin('dsh-widget'), plugin('dsh-wechat', { description: { zh: '接入微信' } })])
  const names = page.locator('#list .prow-name a')
  await expect(names).toHaveText(['dsh-widget'])
  await page.locator('#q').fill('')
  await expect(names).toHaveCount(2)
  await page.locator('#q').focus()

  const session = await page.context().newCDPSession(page)
  for (const text of ['w', 'we', 'wei', 'wei x', 'wei xin']) {
    await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  }
  await page.waitForTimeout(300)
  await expect(page.locator('#q')).toHaveValue('wei xin')
  await expect(names).toHaveCount(2)
  await expect(page).toHaveURL(/\/$/)

  await session.send('Input.insertText', { text: '微信' })
  await expect(page.locator('#q')).toHaveValue('微信')
  await expect(names).toHaveText(['dsh-wechat'])
  expect(new URL(page.url()).searchParams.get('q')).toBe('微信')
})

test('continuous typing searches once, and Enter does not wait for the pause', async ({ page }) => {
  await openDirectory(page, '/?q=widget', many)
  await page.evaluate(() => {
    window.searches = 0
    new MutationObserver(records => { if (records.some(record => record.removedNodes.length)) window.searches++ }).observe(document.getElementById('list'), { childList: true })
  })
  await page.locator('#q').evaluate(input => { input.focus(); input.setSelectionRange(99, 99) })
  await page.locator('#q').pressSequentially('-149', { delay: 10 })
  await expect(page.locator('#list .prow-name a')).toHaveText(['dsh-widget-149'])
  expect(await page.evaluate(() => window.searches)).toBe(1)

  const immediate = await page.locator('#q').evaluate(input => {
    input.value = 'widget-007'
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    return new Promise(resolve => setTimeout(() => resolve(document.querySelector('#list .prow-name a').textContent), 30))
  })
  expect(immediate).toBe('dsh-widget-007')
})

test('load more keeps the existing rows and moves focus to the first new one', async ({ page }) => {
  await openDirectory(page, '/?sort=stars', many)
  const rows = page.locator('#list .prow')
  await expect(rows).toHaveCount(60)
  await rows.first().evaluate(row => { row.dataset.kept = 'yes' })
  await page.locator('#load-more').scrollIntoViewIfNeeded()
  await page.locator('#load-more').hover()
  // Off-screen rows have estimated heights, so compare what the visitor sees rather than scrollY.
  // Playwright may scroll to the button first, so the starting point is the moment of the click.
  const lastRowTop = () => rows.nth(59).evaluate(row => row.getBoundingClientRect().top)
  await page.locator('#load-more').evaluate(button => button.addEventListener('click', () => {
    button.dataset.rowTop = document.querySelectorAll('#list .prow')[59].getBoundingClientRect().top
  }, { capture: true, once: true }))
  await page.locator('#load-more').click()
  await expect(rows).toHaveCount(120)
  await expect(rows.first()).toHaveAttribute('data-kept', 'yes')
  await expect(rows.nth(60).locator('.prow-name a')).toBeFocused()
  expect(Math.abs(await lastRowTop() - await page.locator('#load-more').getAttribute('data-row-top'))).toBeLessThan(5)
  await page.locator('#load-more').press('Enter')
  await expect(rows).toHaveCount(150)
  await expect(page.locator('#load-more')).toBeHidden()
})

test('returning from a plugin page restores the expanded list and scroll position', async ({ page }) => {
  await openDirectory(page, '/?q=widget&sort=stars', many)
  await page.locator('#load-more').click()
  await expect(page.locator('#list .prow')).toHaveCount(120)
  await page.locator('#list .prow').nth(100).scrollIntoViewIfNeeded()
  const link = page.locator('#list .prow').nth(100).locator('.prow-name a')
  // Rows settle while scrolling, so record where the row was when the page was left.
  await page.evaluate(() => addEventListener('pagehide', () => {
    sessionStorage.setItem('left-at', document.querySelectorAll('#list .prow')[100].getBoundingClientRect().top)
  }))
  await link.click()
  await expect(page).not.toHaveURL(/q=widget/)
  await page.goBack()
  await expect(page).toHaveURL(/\?q=widget&sort=stars$/)
  await expect(page.locator('#list .prow')).toHaveCount(120)
  await expect.poll(() => page.locator('#list .prow').nth(100).evaluate(row => (
    Math.abs(row.getBoundingClientRect().top - Number(sessionStorage.getItem('left-at')))
  ))).toBeLessThan(5)
})

test('a click while the list is still coming back keeps the page where the visitor is', async ({ page }) => {
  await openDirectory(page, '/?q=widget', many)
  await page.locator('#list .prow').nth(50).scrollIntoViewIfNeeded()
  await page.locator('#list .prow').nth(50).locator('.prow-name a').click()
  await expect(page).not.toHaveURL(/q=widget/)
  const arrived = Promise.withResolvers()
  await page.route('**/data/plugins.json', async route => { await arrived.promise; await route.fallback() })
  await page.goBack()
  await expect(page.locator('#list-note')).toHaveText('正在搜索…')
  // A press of the mouse button without a wheel, touch or key before it.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
  await page.mouse.click(5, 300)
  arrived.resolve()
  await expect(page.locator('#list .prow')).toHaveCount(60)
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('buttons that disappear hand the keyboard on instead of sending it to the page top', async ({ page }) => {
  // 50 listings of one publisher without a star are hidden as low signal.
  const bulk = Array.from({ length: 50 }, (_, i) => plugin('dsh-bulk-' + i, { id: 'farm/dsh-bulk-' + i, owner: 'farm', source: 'discovered' }))
  await openDirectory(page, '/?q=dsh', [...many, ...bulk])
  const showAll = page.locator('#list-note').getByRole('button', { name: /显示全部/ })
  await showAll.press('Enter')
  await expect(page.locator('#listing')).toHaveValue('all')
  await expect(showAll).toHaveCount(0)
  await expect(page.locator('#list')).toBeFocused()
})

test('an empty result offers the way out that actually has results', async ({ page }) => {
  await openDirectory(page, '/?q=widget&category=notify', [plugin('dsh-widget'), plugin('dsh-bell', { category: 'notify' })])
  const empty = page.locator('#list .prow-empty')
  await expect(empty).toContainText('没有找到匹配的插件')
  await empty.getByRole('button', { name: '在全部插件中搜索（1 个）' }).click()
  await expect(page.locator('#list .prow-name a')).toHaveText(['dsh-widget'])
  await expect(page).toHaveURL(/\/\?q=widget$/)
  await expect(page.locator('#chips .chip.on')).toHaveAttribute('data-cat', 'all')
  // The button is gone; focus on the search box would open the keyboard on phones.
  await expect(page.locator('#list')).toBeFocused()

  await page.locator('#q').fill('zzzzqq')
  await expect(empty).toContainText('粘贴 GitHub 链接')
})

test('pasted repository links open the entry or explain that it is not listed', async ({ page }) => {
  await openDirectory(page, '/', [plugin('dsh-widget'), plugin('dsh-bell')])
  await page.locator('#q').fill('https://github.com/acme/dsh-bell')
  await expect(page.locator('#list .prow-name a')).toHaveText(['dsh-bell'])
  await page.locator('#q').fill('https://github.com/other/dsh-bell')
  await expect(page.locator('#list .prow-hint')).toContainText('other/dsh-bell')
  await expect(page.locator('#list .prow-hint a')).toHaveAttribute('href', /publish/)
  await expect(page.locator('#list .prow-name a').first()).toHaveText('dsh-bell')
})

test('corrected and similar results say so', async ({ page }) => {
  await openDirectory(page, '/', [plugin('dsh-hindsight'), plugin('dsh-music', { description: { zh: '本地音乐' } })])
  await page.locator('#q').fill('hindsigth')
  await expect(page.locator('#list .prow-hint')).toContainText('hindsight')
  await expect(page.locator('#list .prow-name a')).toHaveText(['dsh-hindsight'])
  await page.locator('#q').fill('音乐歌单推送')
  await expect(page.locator('#list .prow-hint')).toContainText('比较接近')
  await expect(page.locator('#list-note')).toContainText('1 个相近结果')
})

test('recently listed falls back to the first seen date', async ({ page }) => {
  await openDirectory(page, '/?sort=added', [
    plugin('dsh-old', { addedAt: '2026-01-01' }),
    plugin('dsh-seen', { firstSeenAt: '2026-12-20T00:00:00Z' }),
    plugin('dsh-unknown', { stars: 900 }),
    plugin('dsh-new', { addedAt: '2026-12-25' }),
  ])
  await expect(page.locator('#list .prow-name a')).toHaveText(['dsh-new', 'dsh-seen', 'dsh-old', 'dsh-unknown'])
})
