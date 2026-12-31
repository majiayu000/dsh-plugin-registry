import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { i18n } from '../assets/i18n.js'
import { renderStaticPage } from '../scripts/generate-seo.mjs'
import { prerenderDashboard, prerenderRegistryHome } from '../scripts/prerender-pages.mjs'
import { renderPluginPage } from '../scripts/render-plugin-page.mjs'

const homepage = 'https://example.com/'
const template = `<html><head><title>Plugin</title><meta name="description" content="Generic" /></head>
  <body><p id="plugin-desc"></p><p id="readme-desc"></p></body></html>`
const plugin = { id: 'acme/usage', name: 'Usage', owner: 'acme', url: 'https://github.com/acme/usage' }

test('listing and detail descriptions keep dollar amounts and escape HTML once', () => {
  const entry = { ...plugin, description: { zh: '月费 $10、$20、$30，A & B' } }
  const expected = '月费 $10、$20、$30，A &amp; B'
  const home = prerenderRegistryHome('<div id="list"></div>', { plugins: [entry] }, 'browse.json', homepage)
  const detail = renderPluginPage(template, entry, homepage)
  assert.ok(home.includes(`class="prow-desc" data-dyn>${expected}</div>`))
  assert.ok(detail.includes(`id="plugin-desc">${expected}</p>`))
  assert.ok(detail.includes(`id="readme-desc">${expected}</p>`))
})

test('detail metadata and structured descriptions preserve literal dollar sequences', () => {
  const text = 'Examples: $$, $&, $` and "USD"'
  const expected = 'Examples: $$, $&amp;, $` and &quot;USD&quot;'
  const detail = renderPluginPage(template, { ...plugin, description: { en: text } }, homepage)
  assert.ok(detail.includes(`<meta name="description" content="${expected}" />`))
  assert.ok(detail.includes(`<meta property="og:description" content="${expected}" />`))
  assert.ok(detail.includes(`<meta name="twitter:description" content="${expected}" />`))
  const data = detail.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]
  const graph = JSON.parse(data)['@graph']
  assert.equal(graph.find(node => node['@type'] === 'WebPage').description, text)
  assert.equal(graph.find(node => node['@type'] === 'SoftwareApplication').description, text)
})

test('math delimiters in listing names and bundle IDs survive page insertion', () => {
  const name = '公式 $$x+y$$ & Tools'
  const entry = { ...plugin, name, id: 'acme/usage#math-$$' }
  const home = prerenderRegistryHome(template, { plugins: [entry] }, 'browse.json', homepage)
  const list = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])
  assert.equal(list.itemListElement[0].name, name)

  const detail = renderPluginPage(template, entry, homepage)
  assert.ok(detail.includes('<title>公式 $$x+y$$ &amp; Tools — DeepSeek Harness Plugin Registry</title>'))
  assert.ok(detail.includes('<body data-plugin-id="acme/usage#math-$$">'))
  assert.ok(detail.includes('href="https://example.com/plugins/acme/usage/math-%24%24/"'))
})

test('static page metadata keeps the title and description math delimiters', () => {
  const page = renderStaticPage('<html><head><title>$$x$$</title><meta name="description" content="公式 $$y$$" /></head></html>', '', homepage)
  assert.ok(page.includes('property="og:title" content="$$x$$"'))
  assert.ok(page.includes('name="twitter:description" content="公式 $$y$$"'))
  const data = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])
  assert.equal(data.name, '$$x$$')
  assert.equal(data.description, '公式 $$y$$')
})

const bilingual = {
  generatedAt: '2026-08-25T00:00:00.000Z',
  categories: { memory: { zh: '记忆', en: 'Memory & "Recall"' }, ui: { zh: 'UI', en: 'UI' } },
  plugins: [
    { ...plugin, id: 'acme/both', category: 'memory', stars: 9, forks: 1, source: 'curated', special: true, pushedAt: '2026-08-20T00:00:00Z', verification: { manifest: 'shape_validated' }, description: { zh: '长期记忆', en: 'Long-term <memory>' } },
    { ...plugin, id: 'acme/same', category: 'ui', stars: 5, forks: 1, source: 'discovered', description: { zh: 'A theme', en: 'A theme' } },
    { ...plugin, id: 'acme/chinese', category: 'ui', stars: 3, forks: 1, source: 'curated', recommendationSource: 'x', description: { zh: '只有中文' } },
    { ...plugin, id: 'acme/none', stars: 1, forks: 1, source: 'discovered' },
  ],
}

test('the homepage carries English descriptions and categories next to the Chinese ones', async () => {
  const home = prerenderRegistryHome(await readFile('index.html', 'utf8'), bilingual, 'browse.json', homepage)
  assert.ok(home.includes('<div class="prow-desc" data-dyn data-en="Long-term &lt;memory&gt;">长期记忆</div>'))
  assert.ok(home.includes('<div class="prow-meta" data-en="Memory &amp; &quot;Recall&quot;">'))
  assert.match(home, /data-cat="memory"[^>]* data-en="Memory &amp; &quot;Recall&quot;">记忆 /)
  // Nothing to switch when both languages read the same or the author wrote only one.
  assert.ok(home.includes('<div class="prow-desc" data-dyn>A theme</div>'))
  assert.ok(home.includes('<div class="prow-desc" data-dyn>只有中文</div>'))
  assert.match(home, /data-en="No description provided[^"]*">/)
})

test('every text the registry writes into prerendered pages has an English version', async () => {
  const pages = {
    home: prerenderRegistryHome(await readFile('index.html', 'utf8'), bilingual, 'browse.json', homepage),
    dashboard: prerenderDashboard(await readFile('dashboard.html', 'utf8'), bilingual),
  }
  for (const [name, html] of Object.entries(pages)) {
    const body = html.slice(html.indexOf('<body')).replace(/<(script|style|code)\b[\s\S]*?<\/\1>/g, '')
    // An element with data-en, or an author's description, needs no dictionary entry for its first text.
    const own = body.replace(/(<[^>]*\sdata-en="[^"]*"[^>]*>(?:<b\b[^>]*>[^<]*<\/b><br>)?)[^<]*/g, '$1').replace(/(<div class="prow-desc" data-dyn>)[^<]*/g, '$1')
    const texts = own.split(/<[^>]*>/).map(text => text.trim()).filter(text => /\p{Script=Han}/u.test(text))
    assert.ok(texts.length > 20, name)
    assert.deepEqual(texts.filter(text => !i18n.toEnglish(text)), [], name)
  }
})

test('the dashboard names the time zone of its prerendered update time', async () => {
  const page = prerenderDashboard(await readFile('dashboard.html', 'utf8'), bilingual)
  assert.ok(page.includes('<span data-en="Generated: Aug 25, 2026, 00:00 (UTC)">数据生成于：2026年8月25日 00:00（UTC）</span>'))
})

test('prerendered plugins form a list for screen readers', async () => {
  const home = prerenderRegistryHome(await readFile('index.html', 'utf8'), bilingual, 'browse.json', homepage)
  assert.match(home, /<div class="plist" id="list" role="list" aria-label="插件列表" tabindex="-1">\s*<div class="prow" role="listitem"/)
  assert.equal(home.match(/class="prow" role="listitem"/g).length, 4)
})
