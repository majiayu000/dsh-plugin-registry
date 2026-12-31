import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { detailFields, detailTitle } from '../assets/detail-view.js'
import { escapeHtml } from '../assets/plugin-markup.js'
import { prerenderPluginDetail } from '../scripts/prerender-pages.mjs'
import { renderPluginPage } from '../scripts/render-plugin-page.mjs'

const template = await readFile('plugin-detail.html', 'utf8')
const homepage = 'https://example.com/'
const commit = 'a'.repeat(40)
const plugin = {
  id: 'acme/mono#pkgs/core', name: 'Core', owner: 'acme', url: 'https://github.com/acme/mono/tree/main/pkgs/core', source: 'curated', category: 'memory',
  icon: 'https://avatars.githubusercontent.com/u/1?v=4', stars: 12000, forks: 3, topics: ['memory'], description: { zh: '记忆 $& <b>' },
  install: 'dsh plugin --profile web add acme-core', verifiedCommit: commit, verification: { manifest: 'shape_validated', patch: 'exists' },
  dshRange: '>=0.3.0 <0.4.0-0', dshCompatible: false,
}
const record = {
  plugin, categories: { memory: { zh: '记忆', en: 'Memory' } }, harness: { version: '0.4.0-rc.2' }, generatedAt: '2026-12-31T00:00:00Z',
  related: [{ id: 'acme/other', name: 'Other', owner: 'acme', stars: 5, url: 'https://github.com/acme/other' }],
}

test('the template has every element that depends on the plugin', () => {
  for (const id of Object.keys(detailFields(record))) assert.match(template, new RegExp(`id="${id}"`), id)
})

test('a rendered page shows the avatar and each related plugin once', () => {
  const page = renderPluginPage(template, plugin, homepage, record)
  const body = page.slice(page.indexOf('<body'), page.indexOf('id="plugin-data"'))
  assert.equal(body.match(/avatars\.githubusercontent\.com\/u\/1\?v=4&amp;s=120/g).length, 1)
  assert.equal(body.match(/class="related-item"/g).length, 1)
  assert.equal(body.split('记忆 $&amp; &lt;b&gt;').length - 1, 1)
  assert.match(body, /id="stars-label"[^>]*>仓库 Stars</)
  assert.match(body, /id="evidence-dsh" class="is-warn">不支持 0\.4\.0-rc\.2</)
  assert.match(body, /<li class="notice notice-warn">作者声明支持 DSH ≥0\.3\.0 &lt;0\.4\.0，不包含当前版本 0\.4\.0-rc\.2。/)
  assert.match(body, /<li class="notice notice-info">命令没有锁定版本/)
})

test('every text field is written into its own element', () => {
  const page = prerenderPluginDetail(template, plugin, record.related, record.categories, record.harness)
  for (const [id, field] of Object.entries(detailFields(record))) {
    if (field.text === undefined) continue
    assert.equal(page.match(new RegExp(`id="${id}"[^>]*>([^<]*)<`))[1], escapeHtml(field.text), id)
  }
})

test('topics lead to the directory search for them', () => {
  const topics = field => detailFields({ ...record, plugin: { ...plugin, topics: field } })['topic-list'].html
  assert.equal(topics(['memory', 'c-plus-plus']),
    '<a class="topic-chip" href="?q=memory" rel="nofollow">memory</a><a class="topic-chip" href="?q=c-plus-plus" rel="nofollow">c-plus-plus</a>')
  // GitHub allows only letters, digits, and hyphens; anything else must stay one search word.
  assert.match(topics(['a&b="\'#<']), /href="\?q=a%26b%3D%22&#39;%23%3C"/)
  // Not a topic: the repository has none, or the registry does not know them.
  assert.equal(topics([]), '<span>未提供</span>')
  assert.equal(topics(undefined), '<span>未提供</span>')
  assert.match(renderPluginPage(template, plugin, homepage, record), /id="topic-list"[^>]*><a class="topic-chip" href="\?q=memory" rel="nofollow">memory<\/a><\/div>/)
})

test('page titles tell plugins with the same name apart', () => {
  assert.equal(detailTitle(plugin), 'Core（@acme）— DeepSeek Harness 插件')
  assert.equal(detailTitle(plugin, true), 'Core (@acme) — DeepSeek Harness plugin')
  const page = renderPluginPage(template, plugin, homepage, record)
  assert.match(page, /<title>Core（@acme）— DeepSeek Harness 插件<\/title>/)
  assert.match(page, /property="og:title" content="Core（@acme）— DeepSeek Harness 插件"/)
})

test('the skip link of a rendered page stays on that page', () => {
  assert.match(renderPluginPage(template, plugin, homepage, record), /class="skip-link" href="plugins\/acme\/mono\/pkgs\/core\/#main-content"/)
})

test('the base address precedes every relative address it governs', () => {
  const page = renderPluginPage(template, plugin, homepage, record)
  assert.equal(page.match(/<base /g).length, 1)
  assert.ok(page.indexOf('<base ') < page.search(/ (?:href|src)="(?!\/")/))
})

test('a record from before the version check renders without a claim', () => {
  const { dshRange, dshCompatible, ...older } = plugin
  const page = renderPluginPage(template, older, homepage, { ...record, plugin: older, harness: undefined })
  assert.match(page, /id="evidence-dsh"[^>]*>未知</)
  assert.match(page, /本站没有这个插件的 DSH 版本信息/)
  assert.doesNotMatch(page, /不支持/)
})
