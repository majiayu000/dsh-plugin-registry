import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { pluginShardFilename } from '../../assets/plugin-route.js'
import { renderPluginPage } from '../../scripts/render-plugin-page.mjs'

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const LOCALE_KEY = 'harness-registry-locale'
const avatar = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64')
const plugin = {
  id: 'acme/mono#pkgs/core', name: 'Core Memory', owner: 'acme', url: 'https://github.com/acme/mono/tree/main/pkgs/core',
  icon: 'https://avatars.githubusercontent.com/u/1?v=4', stars: 12000, forks: 34, category: 'memory', topics: ['memory', 'agents'],
  description: { zh: '跨会话保存长期记忆。'.repeat(6), en: 'Keeps long-term memory across sessions. '.repeat(6) },
  install: `dsh plugin --profile web add "github:acme/mono#${COMMIT}&path:/pkgs/core"`, verifiedCommit: COMMIT,
  source: 'curated', trustLevel: 'curated', license: 'MIT', language: 'TypeScript', pushedAt: '2026-05-01T00:00:00Z',
  verification: { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' },
  dshRange: '>=0.3.0 <0.4.0-0', dshCompatible: false,
}
const related = ['one', 'two', 'three'].map(name => ({ id: `acme/${name}`, name, owner: 'acme', url: `https://github.com/acme/${name}`, stars: 5 }))
const record = { plugin, related, categories: { memory: { zh: '记忆', en: 'Memory' } }, harness: { version: '0.4.0-rc.2' }, generatedAt: '2026-12-31T00:00:00.000Z' }
const ROUTE = '/plugins/acme/mono/pkgs/core/'

/** Serve the plugin page as Functions render it ('server') or as the bare template with its shard ('shell'). */
async function servePluginPage(page, { mode = 'server', locale = 'zh-CN', scriptDelay = 0 } = {}) {
  const template = await readFile(new URL('../../plugin-detail.html', import.meta.url), 'utf8')
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [LOCALE_KEY, locale])
  await page.route('https://avatars.githubusercontent.com/**', route => route.fulfill({ contentType: 'image/png', body: avatar }))
  await page.route('**/api/track', route => route.fulfill({ status: 204 }))
  await page.route('**/data/version.json', async route => {
    await new Promise(resolve => setTimeout(resolve, 400))
    await route.fulfill({ json: { schemaVersion: 1, generatedAt: new Date(Date.now() - 3.5 * 36e5).toISOString() } })
  })
  await page.route(`**${ROUTE}`, route => route.fulfill({
    contentType: 'text/html', body: mode === 'shell' ? template : renderPluginPage(template, plugin, 'https://example.com/', record),
  }))
  await page.route('**/plugins/acme/one/', route => route.fulfill({
    contentType: 'text/html', body: renderPluginPage(template, related[0], 'https://example.com/', { ...record, plugin: related[0], related: [plugin] }),
  }))
  await page.route(`**/data/plugin-shards/${pluginShardFilename(plugin.id)}.json`, route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ documents: { [plugin.id.toLowerCase()]: record } }),
  }))
  await page.route('**/assets/page-detail.js', async route => {
    await new Promise(resolve => setTimeout(resolve, scriptDelay))
    await route.continue()
  })
}

const settled = page => page.waitForFunction(() => window.HR?.PUBLISHED?.length === 1 && !document.documentElement.classList.contains('detail-pending'))

for (const mode of ['server', 'shell']) {
  for (const locale of ['zh-CN', 'en-US']) {
    test(`the ${mode} plugin page settles without moving or repeating anything in ${locale}`, async ({ page }) => {
      await servePluginPage(page, { mode, locale, scriptDelay: 600 })
      await page.addInitScript(() => {
        window.shifts = []
        new PerformanceObserver(list => list.getEntries().forEach(entry => window.shifts.push(entry.value))).observe({ type: 'layout-shift', buffered: true })
        document.addEventListener('DOMContentLoaded', () => {
          window.changes = []
          new MutationObserver(records => records.forEach(({ type, target, attributeName }) => window.changes.push(`${type} ${target.id || target.nodeName} ${attributeName || ''}`)))
            .observe(document.getElementById('detail-root'), { subtree: true, childList: true, characterData: true, attributes: true })
        })
      })
      await page.goto(ROUTE)
      await settled(page)
      await expect(page.locator('#avatar-slot .has-image')).toHaveCount(1)
      const header = await page.locator('.topbar').boundingBox()
      await expect(page.locator('.freshness')).toHaveText(locale === 'en-US' ? 'Data updated 3h ago' : '数据更新于 3 小时前')
      expect(await page.locator('.topbar').boundingBox()).toEqual(header)
      await page.waitForTimeout(300)
      expect(await page.evaluate(() => window.shifts.reduce((sum, value) => sum + value, 0))).toBeLessThan(0.01)
      await expect(page.locator('#avatar-slot .pavatar')).toHaveCount(1)
      await expect(page.locator('#avatar-slot img')).toHaveAttribute('src', /[?&]s=120\b/)
      await expect(page.locator('.related-item b')).toHaveText(['one', 'two', 'three'])
      await expect(page.locator('#plugin-desc')).toHaveText((locale === 'en-US' ? plugin.description.en : plugin.description.zh).trim())
      await expect(page.locator('#stars-label')).toHaveText(locale === 'en-US' ? 'Repo Stars' : '仓库 Stars')
      await expect(page.locator('#evidence-dsh')).toHaveText(locale === 'en-US' ? 'Does not support 0.4.0-rc.2' : '不支持 0.4.0-rc.2')
      await expect(page.locator('#install-notices .notice-warn')).toHaveCount(1)
      await expect(page).toHaveTitle(locale === 'en-US' ? 'Core Memory (@acme) — DeepSeek Harness plugin' : 'Core Memory（@acme）— DeepSeek Harness 插件')
      if (mode === 'server' && locale === 'zh-CN') {
        // The HTML was complete: only the avatar's fade-in and the back link may touch it.
        expect((await page.evaluate(() => window.changes)).filter(change => !/^attributes (SPAN class|A href)$/.test(change))).toEqual([])
      }
      if (locale === 'en-US') {
        const chinese = await page.locator('main').evaluate(main => main.innerText.match(/[\u4e00-\u9fff]+/g) || [])
        expect(chinese).toEqual([])
      }
    })
  }
}

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false })
  test('the header leaves no place for the missing data age', async ({ page }) => {
    await servePluginPage(page)
    await page.goto(ROUTE)
    await expect(page.locator('#plugin-name')).toHaveText('Core Memory')
    await expect(page.locator('.freshness')).toHaveCSS('display', 'none')
  })
})

test('the information bar has no empty cell at any width', async ({ page }) => {
  await servePluginPage(page)
  await page.goto(ROUTE)
  await settled(page)
  for (const width of [340, 390, 600, 768, 900, 1024, 1200, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const gaps = await page.locator('.detail-evidence-summary').evaluate(bar => {
      const box = bar.getBoundingClientRect()
      const lines = new Map()
      for (const cell of bar.children) {
        const { top, right, width } = cell.getBoundingClientRect()
        if (width) lines.set(Math.round(top), Math.max(lines.get(Math.round(top)) || 0, right))
      }
      return [...lines.values()].map(right => Math.round(box.right - right)).filter(gap => gap > 2)
    })
    expect(gaps, `${width}px`).toEqual([])
  }
})

test('a click before the script arrived opens the install steps once it does', async ({ page }) => {
  await servePluginPage(page, { scriptDelay: 1200 })
  await page.goto(ROUTE, { waitUntil: 'commit' })
  const button = page.locator('#install-btn')
  await button.click()
  await expect(button).toHaveText('加载中…')
  await expect(page.locator('dialog[open] [data-install-command]')).toHaveText(plugin.install)
  await expect(button).toHaveText('安装步骤')
})

test('a script that cannot load leaves a readable page and says what to do', async ({ page }) => {
  await servePluginPage(page, { locale: 'en-US' })
  await page.route('**/assets/page-detail.js', route => route.abort())
  await page.goto(ROUTE)
  await expect(page.locator('#plugin-desc')).toBeVisible()
  await expect(page.locator('html')).not.toHaveClass(/detail-pending/)
  await page.locator('#install-btn').click()
  await expect(page.locator('#install-btn')).toHaveText('Reload to retry')
})

test('a third-party script that the CSP blocks does not count as a broken page', async ({ page }) => {
  await servePluginPage(page, { mode: 'shell' })
  // Cloudflare can add this tag to every page it serves.
  const template = await readFile(new URL('../../plugin-detail.html', import.meta.url), 'utf8')
  await page.route(`**${ROUTE}`, route => route.fulfill({
    contentType: 'text/html', body: template.replace('</body>', '<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/v1"></script></body>'),
  }))
  let answer
  const held = new Promise(resolve => { answer = resolve })
  await page.route('**/data/plugin-shards/*.json', async route => { await held; await route.fallback() })
  await page.addInitScript(() => {
    window.shifts = []
    window.failedScripts = []
    addEventListener('error', event => { if (event.target.tagName === 'SCRIPT') window.failedScripts.push(event.target.src) }, true)
    new PerformanceObserver(list => list.getEntries().forEach(entry => window.shifts.push(entry.value))).observe({ type: 'layout-shift', buffered: true })
  })
  await page.goto(ROUTE)
  await expect.poll(() => page.evaluate(() => window.failedScripts.length)).toBe(1)
  await expect(page.locator('html')).toHaveClass(/detail-pending/)
  await page.locator('#install-btn').dispatchEvent('click')
  await expect(page.locator('#install-btn')).toHaveText('加载中…')
  answer()
  await expect(page.locator('dialog[open] [data-install-command]')).toHaveText(plugin.install)
  await expect(page.locator('html')).not.toHaveClass(/detail-pending/)
  expect(await page.evaluate(() => window.shifts.reduce((sum, value) => sum + value, 0))).toBeLessThan(0.01)
})

for (const locale of ['zh-CN', 'en-US']) {
  test(`plugin data that cannot be loaded leaves a reload button and nothing dead in ${locale}`, async ({ page }) => {
    await servePluginPage(page, { mode: 'shell', locale })
    let fail = true
    await page.route('**/data/plugin-shards/*.json', route => fail ? route.fulfill({ status: 503 }) : route.fallback())
    await page.goto(ROUTE)
    await expect(page.locator('h1')).toHaveText(locale === 'en-US' ? 'Unable to load plugin data' : '插件数据加载失败')
    await expect(page.locator('html')).not.toHaveClass(/detail-pending/)
    await expect(page.locator('main button')).toHaveText([locale === 'en-US' ? 'Reload' : '重新加载'])
    await expect(page.locator('main a:not([href])')).toHaveCount(0)
    fail = false
    await page.locator('main button').click()
    await settled(page)
    await expect(page.locator('#plugin-name')).toHaveText(plugin.name)
    await expect(page.locator('#repo-button')).toHaveAttribute('href', plugin.url)
  })
}

test('topics are links to the directory search', async ({ page }) => {
  await servePluginPage(page, { mode: 'shell' })
  await page.goto(ROUTE)
  await settled(page)
  const topics = page.locator('#topic-list a')
  await expect(topics).toHaveText(plugin.topics)
  await expect(topics.nth(1)).toHaveJSProperty('href', new URL('/?q=agents', page.url()).href)
  const look = () => topics.nth(1).evaluate(link => getComputedStyle(link).textDecorationLine)
  expect(await look()).toBe('none')
  await topics.nth(1).hover()
  await expect.poll(look).toBe('underline')
})

test('the skip link moves to the content of the same page', async ({ page }) => {
  await servePluginPage(page, { mode: 'shell' })
  await page.goto(ROUTE)
  await settled(page)
  await page.locator('.skip-link').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`${ROUTE}#main-content$`))
  await expect(page.locator('#plugin-name')).toHaveText(plugin.name)
})

test('the install dialog starts at its title, copies either text and returns the focus', async ({ page }) => {
  await servePluginPage(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text } } }))
  await page.goto(ROUTE)
  await settled(page)
  await page.locator('#install-btn').click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog.locator('h2')).toBeFocused()
  await expect(dialog.locator('.install-method h3')).toHaveText(['在应用里添加', '用命令安装'])
  await expect(dialog.locator('.install-method').first().locator('.install-method-note')).toContainText('网页版要先在电脑上装好 pnpm')
  await expect(dialog.locator('.install-method a[href="https://pnpm.io/installation"]')).toHaveCount(2)
  await expect(dialog.locator('[data-install-notices] .notice-warn')).toContainText('DSH 默认会拒绝安装')
  await dialog.locator('[data-install-copy-source]').click()
  expect(await page.evaluate(() => window.copied)).toBe(`github:acme/mono#${COMMIT}&path:/pkgs/core`)
  await dialog.locator('[data-install-copy]').click()
  await expect(dialog.locator('[data-install-status]')).toContainText('插件尚未安装')
  expect(await page.evaluate(() => window.copied)).toBe(plugin.install)
  await page.keyboard.press('Escape')
  await expect(page.locator('#install-btn')).toBeFocused()
})

test('the back link returns to the search it came from, also after a related plugin', async ({ page }) => {
  await servePluginPage(page)
  const search = '/?q=memory&cat=memory'
  const back = page.locator('.crumb')
  await page.goto(search)
  await page.evaluate(route => { location.href = route }, ROUTE)
  await settled(page)
  await expect(back).toHaveAttribute('href', search)
  await page.locator('.related-item').first().click()
  await expect(page.locator('#plugin-name')).toHaveText('one')
  await expect(back).toHaveAttribute('href', search)
  await back.click()
  await expect(page).toHaveURL(url => url.pathname + url.search === search)
})

test('the back link goes back to the open list instead of loading it again', async ({ page }) => {
  await servePluginPage(page)
  await page.goto('/?q=memory')
  await page.evaluate(route => { location.href = route }, ROUTE)
  await settled(page)
  const entries = await page.evaluate(() => navigation.entries().length)
  await page.locator('.crumb').click()
  await expect(page).toHaveURL(/\/\?q=memory$/)
  expect(await page.evaluate(() => [navigation.entries().length, navigation.currentEntry.index])).toEqual([entries, entries - 2])
})

test('the back link leads to the plugin list for a visitor from elsewhere', async ({ page }) => {
  await servePluginPage(page)
  await page.goto(ROUTE)
  await settled(page)
  await page.locator('.crumb').click()
  await expect(page).toHaveURL(/\/(index\.html)?$/)
})

test.describe('list rows', () => {
  /** Rows from fixtures: the published data changes with every sync. */
  async function showRows(page, plugins) {
    await page.goto('/')
    await page.waitForFunction(() => window.HR?.row)
    await page.evaluate(plugins => {
      HR.registry.harness = { version: '0.4.0-rc.2' }
      const list = document.createElement('div')
      list.className = 'plist'
      list.id = 'fixture-list'
      list.append(...plugins.map((plugin, index) => HR.row(plugin, index)))
      document.querySelector('main').replaceChildren(list)
    }, plugins)
  }

  test('a tap or the keyboard opens an explanation inside the screen, also far down the list', async ({ page, isMobile }) => {
    await servePluginPage(page)
    await showRows(page, Array.from({ length: 14 }, (_, index) => ({ ...plugin, id: `acme/row-${index}`, name: `row-${index}` })))
    for (const index of [0, 11]) {
      const term = page.locator('.prow').nth(index).locator('.pill-term').first()
      const tip = term.locator('.term-tip')
      await term.scrollIntoViewIfNeeded()
      if (isMobile) await term.click()
      else await term.focus()
      await expect(tip).toBeVisible()
      await expect(term).toBeFocused()
      const box = await tip.boundingBox()
      const { width, header } = await page.evaluate(() => ({ width: innerWidth, header: document.querySelector('.topbar').getBoundingClientRect().bottom }))
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.y).toBeGreaterThanOrEqual(header - 1)
      // Visible for the reader, not only for the layout: rows further down clip what leaves them.
      const drawn = await tip.evaluate(node => {
        node.style.pointerEvents = 'auto'
        const { x, y, width, height } = node.getBoundingClientRect()
        const hit = [0.1, 0.3, 0.5, 0.7, 0.9].every(left => [y + 4, y + height - 4].every(top => node.contains(document.elementFromPoint(x + width * left, top))))
        node.style.pointerEvents = ''
        return hit
      })
      expect(drawn, `row ${index}`).toBe(true)
      await page.keyboard.press('Escape')
      await expect(tip).toBeHidden()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  })

  test('closing the install dialog returns to the row that opened it', async ({ page, isMobile }) => {
    test.skip(isMobile, 'rows have no install button on phones')
    await servePluginPage(page)
    const { install, url, ...compact } = plugin
    await showRows(page, [{ ...compact, url: 'https://github.com/acme/mono' }, related[0]])
    const button = page.locator('[data-install-plugin]').first()
    await button.click()
    await expect(page.locator('dialog[open] [data-install-command]')).toHaveText(plugin.install)
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await expect(button).toBeFocused()
    await expect(button).toHaveText(/安装步骤/)
  })

  test('a failed avatar leaves the letter and a loaded one replaces it', async ({ page }) => {
    await servePluginPage(page)
    await page.route('**/broken.png', route => route.fulfill({ status: 404 }))
    await showRows(page, [plugin, { ...plugin, id: 'acme/broken', icon: 'https://github.com/broken.png' }])
    await expect(page.locator('.prow').nth(0).locator('.has-image .pavatar-fallback')).toBeHidden()
    await expect(page.locator('.prow').nth(1).locator('img')).toHaveCount(0)
    await expect(page.locator('.prow').nth(1).locator('.pavatar-fallback')).toBeVisible()
  })
})
