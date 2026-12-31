import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { detailFields } from '../assets/detail-view.js'
import { pluginRowMarkup } from '../assets/plugin-markup.js'
import { readStyles } from './helpers/styles.mjs'

const listed = {
  id: 'acme/tool', name: 'Tool', owner: 'acme', url: 'https://github.com/acme/tool', source: 'discovered', stars: 3, forks: 1,
  install: 'dsh plugin --profile web add acme-tool', verification: { manifest: 'shape_validated', patch: 'exists' },
}
const candidate = { ...listed, trustLevel: 'pending_review', install: undefined, forks: null, verification: { manifest: 'not_validated' } }

const pages = ['index.html', 'dashboard.html', 'plugin-detail.html', 'publish.html', 'policy.html']

test('preview pages do not claim a deployment or a signed-in user', async () => {
  const html = (await Promise.all(pages.map(page => readFile(page, 'utf8')))).join('\n')
  assert.doesNotMatch(html, /REGISTRY LIVE|LIVE DATA|已登录：lifcc|registry\.deepseek-harness\.dev/)
  assert.match(html, /COMMUNITY PREVIEW/)
})

test('mobile styles keep primary navigation available', async () => {
  const css = await readStyles()
  assert.doesNotMatch(css, /\.nav\s*\{\s*display:\s*none/)
  assert.match(css, /\.nav\s*\{[\s\S]*display:\s*flex;\s*order:\s*3;/)
  assert.match(css, /\.installbox\s*\{\s*flex-wrap:\s*wrap;/)
  assert.match(css, /\.statstrip\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*1fr 1fr;/)
  assert.match(css, /\.chips\s*\{[^}]*overflow-x:\s*auto;/)
})

test('every page uses the complete registry name and shared logo asset', async () => {
  const htmlPages = await Promise.all(pages.map(page => readFile(page, 'utf8')))
  htmlPages.forEach(html => {
    assert.match(html, /<title>[^<]*DeepSeek Harness Plugin Registry<\/title>/)
    assert.match(html, /rel="icon" href="assets\/dsh-desk-logo\.png"/)
    assert.match(html, /class="brand-logo" src="assets\/dsh-desk-logo\.png"/)
    assert.match(html, /<strong>DeepSeek Harness<\/strong><em>Community Registry<\/em>/)
  })
})

test('primary pages expose keyboard and assistive-technology navigation', async () => {
  const htmlPages = await Promise.all(pages.map(page => readFile(page, 'utf8')))
  htmlPages.forEach(html => {
    assert.match(html, /class="skip-link" href="#main-content"/)
    assert.match(html, /<main[^>]+id="main-content"/)
    assert.match(html, /<nav class="nav" aria-label="主要导航">/)
  })
  const index = htmlPages[0]
  assert.match(index, /<label class="sr-only" for="q">/)
  assert.match(index, /id="sort" aria-label="排序方式"/)
  const browse = index + '\n' + await readFile('assets/page-browse.js', 'utf8')
  assert.match(browse, /aria-pressed/)
})

test('homepage links to the registry GitHub repository', async () => {
  const [html, css] = await Promise.all([
    readFile('index.html', 'utf8'),
    readStyles(),
  ])
  assert.match(html, /class="github-link" href="https:\/\/github\.com\/majiayu000\/dsh-plugin-registry"/)
  assert.match(html, /aria-label="在 GitHub 上查看本项目"/)
  assert.match(css, /\.github-link\s*\{/)
})

test('plugin detail describes only verifiable registry signals', async () => {
  const fields = [listed, { ...listed, source: 'curated', verification: { manifest: 'not_checked' } }]
    .map(plugin => JSON.stringify(detailFields({ plugin, related: [], categories: {} })))
  const html = await readFile('plugin-detail.html', 'utf8')
  const detail = html + '\n' + fields.join('\n')
  assert.doesNotMatch(detail, /为什么被收录|人工精选且可安装|已通过社区精选库/)
  assert.doesNotMatch(detail, />README</)
  assert.match(detail, />插件信息</)
  assert.match(detail, /验证范围/)
  assert.match(detail, /本站不审计插件安全性/)
  assert.match(fields[1], /本站没有检查 Manifest/)
  assert.match(detail, /安装前请确认/)
})

test('plugin detail reads one plugin record and hides install actions for pending candidates', async () => {
  const [html, script] = await Promise.all([readFile('plugin-detail.html', 'utf8'), readFile('assets/page-detail.js', 'utf8')])
  assert.match(html, /<html[^>]* data-registry="deferred"/)
  assert.match(script, /readPluginDocument\(document, requested\)/)
  assert.match(script, /await loadPluginDocument\(requested\)/)
  assert.match(script, /if \(HR\.pendingReview\(plugin\)\) return/)
  const shown = detailFields({ plugin: listed, related: [], categories: {} })
  const pending = detailFields({ plugin: candidate, related: [], categories: {} })
  for (const id of ['install-btn', 'install-box', 'install-copy-status']) {
    assert.equal(shown[id].hidden, false, id)
    assert.equal(pending[id].hidden, true, id)
  }
  assert.equal(pending['install-notices'].hidden, true)
  assert.equal(shown['plugin-forks'].text, '1')
  assert.equal(pending['plugin-forks'].text, '—')
})

test('dynamic i18n skips registry-rendered content marked data-dyn', async () => {
  const i18n = await readFile('assets/i18n.js', 'utf8')
  const listing = pluginRowMarkup(listed, 0)
  assert.match(i18n, /closest\('\[data-dyn\]'\)\) return/)
  assert.match(i18n, /!node\.parentElement\.closest\('\[data-dyn\]'\)/)
  assert.match(listing, /prow-name" data-dyn/)
  assert.match(listing, /prow-desc" data-dyn/)
  assert.match(listing, /prow-meta"><b data-dyn/)
})

test('registry snapshot loads through the Cache API keyed by version.json', async () => {
  const script = await readFile('assets/plugins.js', 'utf8')
  assert.match(script, /SNAPSHOT_CACHE = 'harness-registry-snapshot-v1'/)
  assert.match(script, /fetch\('data\/version\.json', \{ cache: 'no-cache' \}\)/)
  assert.match(script, /caches\.open\(SNAPSHOT_CACHE\)/)
  assert.match(script, /HR\.startRegistryLoad = startRegistryLoad/)
})

test('plugin rows expose topics and update dates as decision signals', () => {
  const plugin = { ...listed, topics: ['dsh', 'dsh-plugin', 'memory'], pushedAt: '2026-08-20T10:00:00Z' }
  assert.match(pluginRowMarkup(plugin, 0), /<span class="prow-topic">#memory<\/span>.*<span class="prow-updated">更新于 2026-08-20<\/span>/)
  assert.doesNotMatch(pluginRowMarkup(plugin, 0), /#dsh/)
  assert.match(pluginRowMarkup(plugin, 0, { english: true }), /class="prow-updated">Updated 2026-08-20</)
})

test('special listings receive a distinct bilingual marker', async () => {
  const special = { ...listed, special: true, recommendationSource: 'x' }
  assert.match(pluginRowMarkup(special, 0), /pill-special">特别收录<.*来源：X 推荐/)
  assert.match(pluginRowMarkup(special, 0, { english: true }), /pill-special">Special listing<.*Source: X recommendation/)
  assert.match(await readStyles(), /\.pill-special/)
})

test('pending GitHub candidates remain visible without exposing an install action', async () => {
  const [html, script, css] = await Promise.all([
    readFile('index.html', 'utf8'),
    readFile('assets/plugins.js', 'utf8'),
    readStyles(),
  ])
  assert.match(script, /data\/registry-audit\.json/)
  assert.match(script, /pending_review/)
  const row = pluginRowMarkup(candidate, 0)
  assert.match(row, /class="prow prow-pending"/)
  assert.match(row, /缺少有效 dsh\.bundle/)
  assert.match(row, /<div class="prow-name" data-dyn><a href="https:\/\/github\.com\/acme\/tool" target="_blank" rel="noopener">/)
  assert.match(row, /<a class="btn btn-sm btn-repository"[^>]* target="_blank" rel="noopener">查看仓库</)
  assert.doesNotMatch(row, /data-install-plugin/)
  assert.match(html, /value="not_validated">缺少有效 dsh\.bundle/)
  assert.match(css, /\.prow-pending/)
})

test('directory places plugin results directly after the filters', async () => {
  const html = await readFile('index.html', 'utf8')
  assert.doesNotMatch(html, /id="featured-sec"|热门精选|class="fcard"/)
  assert.match(html, /id="language"[\s\S]*<h2>插件<\/h2>/)
})

test('install actions open an accessible shared guide instead of silently copying', async () => {
  const [dialog, detailHtml, detailScript] = await Promise.all([
    readFile('assets/install-dialog.js', 'utf8'),
    readFile('plugin-detail.html', 'utf8'),
    readFile('assets/page-detail.js', 'utf8'),
  ])
  assert.match(dialog, /document\.createElement\('dialog'\)/)
  assert.match(dialog, /aria-labelledby/)
  assert.match(dialog, /dialog\.showModal\(\)/)
  assert.match(dialog, /本站不审计插件安全性/)
  assert.match(dialog, /插件尚未安装/)
  assert.match(detailScript, /HR\.openInstallFrom\(this, plugin\)/)
  assert.match(detailHtml, /id="install-btn">安装步骤<\/button>/)
  assert.match(detailHtml, /id="copy-btn"/)
  assert.match(detailHtml, /id="install-copy-status" role="status"/)
  const unchecked = { ...listed, verification: { manifest: 'not_checked' } }
  assert.match(pluginRowMarkup(listed, 0), /data-install-plugin="acme\/tool">安装步骤</)
  assert.match(pluginRowMarkup(listed, 0, { english: true }), /data-install-plugin="acme\/tool">Install steps</)
  assert.match(pluginRowMarkup(unchecked, 0), /data-install-plugin="acme\/tool">查看安装方式</)
  assert.match(pluginRowMarkup(unchecked, 0, { english: true }), /data-install-plugin="acme\/tool">View install method</)
})

test('listing policy stays inside the registry site', async () => {
  const index = await readFile('index.html', 'utf8')
  const publish = await readFile('publish.html', 'utf8')
  const policy = await readFile('policy.html', 'utf8')
  assert.match(index, /href="policy\.html">收录规范<\/a>/)
  assert.match(publish, /href="policy\.html">查看完整收录规范<\/a>/)
  assert.doesNotMatch(index + publish + policy, /awesome-dsh-plugin\/awesome-dsh-plugin\/blob\/main\/contributing\.md/)
  assert.doesNotMatch(policy, /https?:\/\//)
  assert.doesNotMatch(policy, /其他插件网站|awesome-dsh-plugin/)
})
