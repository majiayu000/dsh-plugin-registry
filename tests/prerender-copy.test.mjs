import assert from 'node:assert/strict'
import test from 'node:test'
import { renderStaticPage } from '../scripts/generate-seo.mjs'
import { prerenderRegistryHome } from '../scripts/prerender-pages.mjs'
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
