import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowseSnapshot, createBrowseViews } from '../../scripts/browse-files.mjs'
import { deferPageModule } from '../../scripts/generate-seo.mjs'
import { prerenderRegistryHome } from '../../scripts/prerender-pages.mjs'
import { pluginShardFilename } from '../../assets/plugin-route.js'

const GOOD_ICON = 'https://avatars.githubusercontent.com/u/1?v=4'
const BROKEN_ICON = 'https://avatars.githubusercontent.com/u/2?v=4'
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

// 150 tools and 10 memory plugins: one category is longer than its static file.
const registry = {
  generatedAt: '2026-12-18T00:00:00.000Z',
  categories: { tools: { zh: '工具', en: 'Tools' }, memory: { zh: '记忆', en: 'Memory' } },
  stats: {},
  plugins: Array.from({ length: 160 }, (_, i) => ({
    id: `owner-${i}/plugin-${i}`, name: `plugin-${i}`, owner: `owner-${i}`, url: `https://github.com/owner-${i}/plugin-${i}`,
    description: { zh: i === 159 ? '记忆插件' : `说明 ${i}`, en: `About ${i}` }, category: i < 150 ? 'tools' : 'memory',
    stars: 1000 - i, forks: 0, language: 'TypeScript', license: 'MIT', latestRelease: null,
    pushedAt: '2026-12-17T00:00:00Z', addedAt: null, source: 'discovered', trustLevel: 'manifest_verified',
    verification: { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' },
    install: `dsh plugin --profile web add github:owner-${i}/plugin-${i}`, profile: 'web', packageName: `plugin-${i}`,
    topics: ['dsh-plugin'], icon: i === 0 ? GOOD_ICON : i === 1 ? BROKEN_ICON : '',
  })),
}

/** Serve index.html the way the build deploys it, with the page modules held back. */
async function openBuiltHomepage(page, { path = '/', locale = 'zh-CN', modules = Promise.resolve() } = {}) {
  const snapshot = createBrowseSnapshot(registry), views = createBrowseViews(registry)
  const directory = await mkdtemp(join(tmpdir(), 'browse-loading-'))
  await mkdir(join(directory, 'assets'))
  const template = await readFile(new URL('../../index.html', import.meta.url), 'utf8')
  const html = await deferPageModule(prerenderRegistryHome(template, registry, `data/${snapshot.filename}`, 'https://example.com/', `data/${views.prefix}`), directory)
  const loader = await readFile(join(directory, 'assets', (await readdir(join(directory, 'assets')))[0]), 'utf8')
  await rm(directory, { recursive: true, force: true })

  const requests = []
  const files = new Map([snapshot, ...views.files].map(file => [file.filename, file.text]))
  await page.addInitScript(value => localStorage.setItem('harness-registry-locale', value), locale)
  await page.route(url => url.pathname === '/', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.route('**/assets/browse-loader-*.js', route => route.fulfill({ contentType: 'text/javascript', body: loader }))
  await page.route('**/assets/page-browse.js*', async route => { await modules; await route.fallback() })
  await page.route('**/data/browse-*.json', route => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1)
    requests.push(name.replace(views.prefix, 'view').replace(snapshot.filename, 'complete'))
    return route.fulfill({ contentType: 'application/json', body: files.get(name) })
  })
  await page.route(GOOD_ICON + '&s=120', route => route.fulfill({ contentType: 'image/png', body: PIXEL }))
  await page.route(BROKEN_ICON + '&s=120', route => route.fulfill({ status: 404, body: '' }))
  await page.goto(path, { waitUntil: 'commit' })
  await page.waitForFunction(() => window.HR_EARLY && document.readyState !== 'loading')
  return requests
}

const state = page => page.locator('html').getAttribute('data-registry-hydration')
const rows = page => page.locator('#list .prow')
// By keyboard: after a jump to the end of a long list its rows are still taking their real
// height, and a mouse click can land on the row above the moving button.
const loadMore = page => page.locator('#load-more').press('Enter')

for (const locale of ['zh-CN', 'en-US']) {
  test(`choices made before the scripts are ready show at once and are applied in ${locale}`, async ({ page }) => {
    const ready = Promise.withResolvers()
    const requests = await openBuiltHomepage(page, { locale, modules: ready.promise })
    await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'false')
    await page.locator('.chip[data-cat="memory"]').click()
    await page.locator('#sort').selectOption('stars')
    await expect(page.locator('.chip.on')).toHaveAttribute('data-cat', 'memory')
    await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'true')
    await expect(page.locator('#list-note')).toHaveText(locale === 'en-US' ? 'Loading…' : '正在加载…')
    expect(await page.evaluate(() => Boolean(window.HR))).toBe(false)
    expect(requests).toEqual([])

    ready.resolve()
    await expect(rows(page)).toHaveCount(10)
    await expect(page.locator('#list .prow-name a').first()).toHaveText('plugin-150')
    await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('#list-note')).toHaveText(locale === 'en-US' ? '10 results' : '10 个结果')
    await expect(page).toHaveURL(/\?category=memory&sort=stars$/)
    expect(requests).toEqual(['view-memory-stars.json'])
  })
}

test('the waiting text follows the language in the link', async ({ page }) => {
  const ready = Promise.withResolvers()
  await openBuiltHomepage(page, { path: '/?lang=en', modules: ready.promise })
  await page.locator('.chip[data-cat="memory"]').click()
  await expect(page.locator('#list-note')).toHaveText('Loading…')
  ready.resolve()
})

test('a slow first download explains the wait', async ({ page }) => {
  await openBuiltHomepage(page)
  await page.waitForFunction(() => window.HR)
  const arrived = Promise.withResolvers()
  await page.route('**/data/browse-*.json', async route => { await arrived.promise; await route.fallback() })
  await page.locator('#q').fill('plugin-7')
  await expect(page.locator('#list-note')).toHaveText('正在搜索…')
  await expect(page.locator('#list-note')).toContainText('正在下载完整目录')
  await page.locator('#q').fill('plugin-77')
  await expect(page.locator('#list-note')).toContainText('正在下载完整目录')
  arrived.resolve()
  await expect(page.locator('#list .prow-name a').first()).toHaveText('plugin-77')
  await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'false')
})

test('a preset word clicked before the scripts are ready fills the box and is searched', async ({ page }) => {
  const ready = Promise.withResolvers()
  const requests = await openBuiltHomepage(page, { modules: ready.promise })
  await page.locator('[data-intent="记忆"]').click()
  await expect(page.locator('#q')).toHaveValue('记忆')
  await expect(page.locator('#list-note')).toHaveText('正在搜索…')
  ready.resolve()
  await expect(rows(page)).toHaveCount(10)
  await expect.poll(() => page.evaluate(() => HR.PUBLISHED.length)).toBe(160)
  await expect(page.locator('html')).toHaveAttribute('data-registry-hydration', 'ready')
  expect(requests).toEqual(['complete'])
  // The results, not the page header, must be what the visitor now looks at.
  await expect.poll(() => page.locator('#list').evaluate(list => list.getBoundingClientRect().top < innerHeight * 0.7)).toBe(true)
})

test('going back to the default choices before the scripts are ready loads nothing', async ({ page }) => {
  const ready = Promise.withResolvers()
  const requests = await openBuiltHomepage(page, { modules: ready.promise })
  const summary = await page.locator('#list-note').textContent()
  await page.locator('.chip[data-cat="memory"]').click()
  await page.locator('.chip[data-cat="all"]').click()
  await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('#list-note')).toHaveText(summary)
  ready.resolve()
  await page.waitForFunction(() => window.HR)
  await page.waitForTimeout(300)
  expect(requests).toEqual([])
  await expect(page.locator('[data-prerendered-row]')).toHaveCount(8)
})

test('an early install click opens the guide once the scripts are ready', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'rows have no install button on phones')
  const ready = Promise.withResolvers()
  await openBuiltHomepage(page, { modules: ready.promise })
  const plugin = registry.plugins[2]
  await page.route(`**/data/plugin-shards/${pluginShardFilename(plugin.id)}.json`, route => route.fulfill({ json: { documents: { [plugin.id]: { plugin } } } }))
  const button = page.locator(`[data-install-plugin="${plugin.id}"]`)
  await button.click()
  await expect(button).toHaveAttribute('aria-busy', 'true')
  ready.resolve()
  await expect(page.locator('dialog[open] [data-install-command]')).toHaveText(plugin.install)
  await expect(button).not.toHaveAttribute('aria-busy')
  await expect(button).toBeEnabled()
})

test('a shared link shows its filters before the scripts are ready', async ({ page }) => {
  const ready = Promise.withResolvers()
  await openBuiltHomepage(page, { path: '/?q=plugin&category=memory&sort=stars', modules: ready.promise })
  await expect(page.locator('#q')).toHaveValue('plugin')
  await expect(page.locator('.chip.on')).toHaveAttribute('data-cat', 'memory')
  await expect(page.locator('#sort')).toHaveValue('stars')
  await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'true')
  // A newer choice wins over the link.
  await page.locator('.chip[data-cat="tools"]').click()
  ready.resolve()
  await expect(page.locator('#list-note')).toHaveText('150 个结果')
  await expect(page).toHaveURL(/\?q=plugin&category=tools&sort=stars$/)
})

test('categories and the first pages use small files; the complete list loads only when needed', async ({ page }) => {
  const requests = await openBuiltHomepage(page)
  await page.waitForFunction(() => window.HR)
  const first = await page.locator('#list .prow-name a').allTextContents()
  await loadMore(page)
  await expect(rows(page)).toHaveCount(60)
  expect((await page.locator('#list .prow-name a').allTextContents()).slice(0, 8)).toEqual(first)
  await page.locator('.chip[data-cat="tools"]').click()
  await expect(page.locator('#list-note')).toHaveText('150 个结果')
  await expect(rows(page)).toHaveCount(60)
  await loadMore(page)
  await expect(rows(page)).toHaveCount(120)
  expect(await state(page)).toBe('partial')
  expect(await page.evaluate(() => HR.PUBLISHED.length)).toBe(0)
  expect(requests).toEqual(['view-all-relevance.json', 'view-tools-relevance.json'])

  const partial = await page.locator('#list .prow-name a').allTextContents()
  await loadMore(page)
  await expect(rows(page)).toHaveCount(150)
  expect(await state(page)).toBe('ready')
  expect(await page.evaluate(() => HR.PUBLISHED.length)).toBe(160)
  expect((await page.locator('#list .prow-name a').allTextContents()).slice(0, 120)).toEqual(partial)
  await expect(page.locator('#load-more-wrap')).toBeHidden()
  await page.locator('.chip[data-cat="memory"]').click()
  await expect(rows(page)).toHaveCount(10)
  expect(requests).toEqual(['view-all-relevance.json', 'view-tools-relevance.json', 'complete'])
})

test('a failed download keeps the list, says so and can be retried', async ({ page }) => {
  await openBuiltHomepage(page)
  await page.waitForFunction(() => window.HR)
  let status = 503
  await page.route('**/data/browse-*.json', route => status ? route.fulfill({ status, body: 'unavailable' }) : route.fallback())
  await page.locator('.chip[data-cat="memory"]').click()
  const note = page.locator('#list-note')
  await expect(note).toContainText('加载失败')
  expect(await state(page)).toBe('failed')
  await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('[data-prerendered-row]')).toHaveCount(8)
  status = 0
  await note.getByRole('button', { name: '重试' }).click()
  await expect(rows(page)).toHaveCount(10)
  await expect(note).toHaveText('10 个结果')
})

test('an old tab whose data files are gone offers a reload that keeps the choice', async ({ page }) => {
  await openBuiltHomepage(page)
  await page.waitForFunction(() => window.HR)
  let gone = true
  await page.route('**/data/browse-*.json', route => gone ? route.fulfill({ status: 404, body: '' }) : route.fallback())
  await page.locator('.chip[data-cat="memory"]').click()
  await expect(page.locator('#list-note')).toContainText('目录刚更新过')
  gone = false
  await page.locator('#list-note').getByRole('button', { name: '刷新页面' }).click()
  await expect(rows(page)).toHaveCount(10)
  await expect(page).toHaveURL(/\?category=memory$/)
})

/** Show the 120 rows that the small file holds; the next click needs the complete data. */
async function openAtEndOfSmallFile(page) {
  await openBuiltHomepage(page, { path: '/?category=tools' })
  await expect(rows(page)).toHaveCount(60)
  await loadMore(page)
  await expect(rows(page)).toHaveCount(120)
}

test('loading more reports the wait and a failure next to its button, and retries from there', async ({ page }) => {
  await openAtEndOfSmallFile(page)
  const summary = await page.locator('#list-note').textContent()
  const arrived = Promise.withResolvers()
  let status = 503
  await page.route('**/data/browse-*.json', async route => {
    await arrived.promise
    return status ? route.fulfill({ status, body: 'unavailable' }) : route.fallback()
  })
  await rows(page).first().evaluate(row => { row.dataset.kept = 'yes' })
  const more = page.locator('#load-more'), note = page.locator('#load-more-note')
  const lastRowTop = () => rows(page).nth(119).evaluate(row => row.getBoundingClientRect().top)
  await loadMore(page)
  await expect(note).toHaveText('正在加载…')
  await expect(note).toHaveText('正在下载完整目录，只有第一次会慢…')
  await expect(note).toBeInViewport()
  arrived.resolve()
  await expect(note).toContainText('加载失败')
  await expect(more).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('#list-note')).toHaveText(summary)
  await loadMore(page)
  await expect(note).toContainText('加载失败')
  await expect(rows(page)).toHaveCount(120)

  status = 0
  const before = await lastRowTop()
  await note.getByRole('button', { name: '重试' }).press('Enter')
  await expect(rows(page)).toHaveCount(150)
  await expect(note).toHaveText('')
  // The rows on screen stay where they are, and the keyboard continues at the first new one.
  await expect(rows(page).first()).toHaveAttribute('data-kept', 'yes')
  expect(Math.abs(await lastRowTop() - before)).toBeLessThan(5)
  await expect(rows(page).nth(120).locator('.prow-name a')).toBeFocused()
})

test('loading more in an old tab offers a reload that comes back to the same rows', async ({ page }) => {
  await openAtEndOfSmallFile(page)
  let gone = true
  await page.route('**/data/browse-*.json', route => gone ? route.fulfill({ status: 404, body: '' }) : route.fallback())
  await loadMore(page)
  await expect(page.locator('#load-more-note')).toContainText('目录刚更新过')
  gone = false
  await page.locator('#load-more-note').getByRole('button', { name: '刷新页面' }).click()
  await expect(rows(page)).toHaveCount(120)
  await expect(rows(page).nth(119)).toBeInViewport()
  await expect(page).toHaveURL(/\?category=tools$/)
})

test('a category chosen by keyboard during the first complete download keeps the focus', async ({ page }) => {
  await openBuiltHomepage(page)
  await page.waitForFunction(() => window.HR)
  const arrived = Promise.withResolvers()
  await page.route('**/data/browse-*.json', async route => { await arrived.promise; await route.fallback() })
  await page.locator('#language').selectOption('TypeScript')
  await page.locator('.chip[data-cat="memory"]').press('Enter')
  arrived.resolve()
  await expect(rows(page)).toHaveCount(10)
  await expect(page.locator('.chip[data-cat="memory"]')).toBeFocused()
})

test('failed attempts to load more do not add up', async ({ page }) => {
  await openBuiltHomepage(page)
  await page.waitForFunction(() => window.HR)
  let broken = true
  await page.route('**/data/browse-*.json', route => broken ? route.fulfill({ status: 503, body: '' }) : route.fallback())
  await page.locator('.chip[data-cat="tools"]').click()
  await expect(page.locator('#list-note')).toContainText('加载失败')
  for (let i = 0; i < 2; i += 1) {
    await page.locator('#load-more').click()
    await expect(page.locator('#load-more-note')).toContainText('加载失败')
  }
  broken = false
  await page.locator('#list-note').getByRole('button', { name: '重试' }).click()
  await expect(rows(page)).toHaveCount(60)
  await expect(page.locator('#load-more-note')).toHaveText('')
  await expect(page.locator('#list')).toBeFocused()
})

test('an early click on load more is answered next to the button', async ({ page }) => {
  const ready = Promise.withResolvers()
  await openBuiltHomepage(page, { modules: ready.promise })
  const summary = await page.locator('#list-note').textContent()
  await page.locator('#load-more').click()
  await expect(page.locator('#load-more-note')).toHaveText('正在加载…')
  await expect(page.locator('#list-note')).toHaveText(summary)
  ready.resolve()
  await expect(rows(page)).toHaveCount(60)
  await expect(page.locator('#load-more-note')).toHaveText('')
  await expect(rows(page).nth(8).locator('.prow-name a')).toBeFocused()
})

for (const { name, path, undo } of [
  { name: 'a category', path: '/?category=memory&lang=zh', undo: page => page.locator('.chip[data-cat="all"]').click() },
  { name: 'a search', path: '/?q=plugin&lang=zh', undo: page => page.locator('#q').fill('') },
]) {
  test(`undoing ${name} from the link before the scripts are ready also clears the address`, async ({ page }) => {
    const ready = Promise.withResolvers()
    const requests = await openBuiltHomepage(page, { path, modules: ready.promise })
    await undo(page)
    ready.resolve()
    await page.waitForFunction(() => window.HR)
    await expect(page).toHaveURL(/\/\?lang=zh$/)
    await expect(page.locator('[data-prerendered-row]')).toHaveCount(8)
    expect(requests).toEqual([])
    // Usage events must not claim that the visitor came from the link's category or search.
    const event = page.waitForEvent('console', message => message.text().startsWith('[track] queued'))
    await page.evaluate(() => HR.track('owner-0/plugin-0', 'copy'))
    expect((await event).text()).toContain('"origin":"list"')
  })
}

for (const query of ['sort=manifest', 'manifest=not_checked']) {
  test(`a link with the removed option ${query} opens the default list`, async ({ page }) => {
    const requests = await openBuiltHomepage(page, { path: `/?${query}` })
    await page.waitForFunction(() => window.HR)
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('#sort')).toHaveValue('relevance')
    await expect(page.locator('#manifest')).toHaveValue('all')
    await expect(page.locator('[data-prerendered-row]')).toHaveCount(8)
    await page.locator('.chip[data-cat="memory"]').click()
    await expect(rows(page)).toHaveCount(10)
    expect(requests).toEqual(['view-memory-relevance.json'])
  })
}

test('when the scripts cannot load, retrying applies what was chosen', async ({ page }, testInfo) => {
  let broken = true
  await page.route('**/assets/registry-search.js*', route => broken ? route.abort() : route.fallback())
  await openBuiltHomepage(page)
  await expect(page.locator('#list-note')).toContainText('搜索和筛选加载失败')
  await page.locator('.chip[data-cat="memory"]').click()
  await expect(page.locator('.chip.on')).toHaveAttribute('data-cat', 'memory')
  await expect(page.locator('#list')).toHaveAttribute('aria-busy', 'false')
  await page.locator('#load-more').click()
  await expect(page.locator('#load-more-note').getByRole('button', { name: '重试' })).toBeVisible()
  if (!testInfo.project.name.startsWith('mobile')) {
    await page.route('**/plugins/owner-0/plugin-0/', route => route.fulfill({ contentType: 'text/html', body: '<h1>plugin-0</h1>' }))
    await page.locator('[data-install-plugin="owner-0/plugin-0"]').click()
    await expect(page.locator('h1')).toHaveText('plugin-0')
    await page.goBack()
    await expect(page.locator('#list-note')).toContainText('搜索和筛选加载失败')
    await page.locator('.chip[data-cat="memory"]').click()
  }
  broken = false
  await page.locator('#list-note').getByRole('button', { name: '重试' }).click()
  await expect(rows(page)).toHaveCount(10)
  await expect(page).toHaveURL(/\?category=memory$/)
})

test('prerendered rows show icons that load and keep the letter for icons that do not', async ({ page }) => {
  await openBuiltHomepage(page)
  const good = page.locator('[data-prerendered-row]').filter({ hasText: 'plugin-0' }).locator('.pavatar')
  const broken = page.locator('[data-prerendered-row]').filter({ hasText: 'plugin-1' }).first().locator('.pavatar')
  await good.scrollIntoViewIfNeeded()
  await expect(good.locator('img')).toHaveCSS('opacity', '1')
  await expect(good.locator('.pavatar-fallback')).toBeHidden()
  await broken.scrollIntoViewIfNeeded()
  await expect(broken.locator('img')).toHaveCount(0)
  await expect(broken.locator('.pavatar-fallback')).toBeVisible()
})
