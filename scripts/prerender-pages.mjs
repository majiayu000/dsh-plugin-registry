import { createHash } from 'node:crypto'
import { pluginRoute } from '../assets/plugin-route.js'
import { rankPlugins } from '../assets/registry-ranking.js'
import { toBrowseDocument } from '../assets/browse-snapshot.js'
import { partitionListing, totalRepositoryStars } from '../assets/listing-quality.js'
import { detailFields } from '../assets/detail-view.js'
import { categoryName, escapeHtml, pluginRowMarkup } from '../assets/plugin-markup.js'

export { escapeHtml }

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function replaceContents(page, id, content) {
  const escapedId = escapeRegExp(id)
  const pattern = new RegExp(`(<([a-z][a-z0-9-]*)\\b[^>]*\\bid=["']${escapedId}["'][^>]*>)[\\s\\S]*?(<\\/\\2>)`, 'i')
  // Keep dollar amounts such as $20 literal rather than expanding capture groups.
  return page.replace(pattern, (_match, start, _tag, end) => start + content + end)
}

function addHtmlAttributes(page, attributes) {
  return page.replace(/<html\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i, (match, existing) => {
    // HTML keeps the first duplicate. On a second build, don't let an old
    // snapshot URL win. Match whole attributes so quoted text stays intact.
    const kept = existing.replace(/\s+([^\s=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|\S+))?/g,
      (raw, name) => Object.hasOwn(attributes, name.toLowerCase()) ? '' : raw)
    const additions = Object.entries(attributes)
      .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
      .join('')
    return `<html${kept}${additions}>`
  })
}

function staticRow(plugin, index, registry) {
  return pluginRowMarkup(plugin, index, {
    categories: registry.categories, harnessVersion: registry.harness?.version, prerendered: true,
  })
}

function registrySummary(registry, plugins = registry.plugins || []) {
  return {
    count: plugins.length,
    stars: totalRepositoryStars(plugins),
    authors: new Set(plugins.map(plugin => plugin.owner)).size,
    manifests: plugins.filter(plugin => plugin.verification?.manifest === 'shape_validated').length,
  }
}

function snapshotAgeHours(generatedAt, now = Date.now()) {
  const generated = Date.parse(generatedAt)
  if (Number.isNaN(generated)) return null
  return Math.max(0, (now - generated) / 36e5)
}

export function freshnessLabel(generatedAt, now = Date.now(), english = false) {
  const hours = snapshotAgeHours(generatedAt, now)
  if (hours == null) return ''
  if (hours < 1) return english ? 'Data updated just now' : '数据刚刚更新'
  if (hours < 24) return english ? `Data updated ${Math.floor(hours)}h ago` : `数据更新于 ${Math.floor(hours)} 小时前`
  return english ? `Data updated ${Math.floor(hours / 24)}d ago` : `数据更新于 ${Math.floor(hours / 24)} 天前`
}

export function freshnessMarkup(generatedAt) {
  if (!generatedAt) return '<span class="freshness" data-freshness hidden></span>'
  const hours = snapshotAgeHours(generatedAt)
  const stale = hours != null && hours >= 24 ? ' stale' : ''
  return `<span class="freshness${stale}" data-freshness title="快照生成时间：${escapeHtml(generatedAt)}">${escapeHtml(freshnessLabel(generatedAt))}</span>`
}

export function createBrowseSnapshot(registry, { maxBytes = 25 * 1024 * 1024, partBytes = 12 * 1024 * 1024 } = {}) {
  const doc = toBrowseDocument(registry)
  const snapshot = text => {
    const digest = createHash('sha256').update(text).digest('hex').slice(0, 12)
    return { filename: `browse-${digest}.json`, text }
  }
  const text = JSON.stringify(doc)
  if (Buffer.byteLength(text) <= maxBytes) return snapshot(text)

  // Each part is a JSON array. Account for brackets, commas and UTF-8 bytes.
  const target = Math.min(partBytes, maxBytes)
  const parts = []
  let rows = []
  let bytes = 2
  const flush = () => {
    if (!rows.length) return
    const text = '[' + rows.join(',') + ']'
    const digest = createHash('sha256').update(text).digest('hex')
    parts.push({ filename: `browse-part-${digest}.json`, text, count: rows.length })
    rows = []
    bytes = 2
  }
  for (const row of doc.plugins) {
    const encoded = JSON.stringify(row)
    const width = Buffer.byteLength(encoded)
    if (width + 2 > maxBytes) throw new Error('A browse row exceeds the Pages file size limit')
    if (rows.length && bytes + 1 + width > target) flush()
    bytes += width + (rows.length ? 1 : 0)
    rows.push(encoded)
  }
  flush()

  const manifest = JSON.stringify({
    ...doc, schemaVersion: 2, plugins: undefined, count: doc.plugins.length,
    parts: parts.map(({ filename, count }) => ({ filename, count })),
  })
  if (Buffer.byteLength(manifest) > maxBytes) throw new Error('The browse manifest exceeds the Pages file size limit')
  return { ...snapshot(manifest), parts }
}

export function prerenderRegistryHome(template, registry, browseUrl, homepage) {
  // 首页默认列表与浏览端一致：隐藏低信号条目，统计只计默认列表。
  const listing = partitionListing(registry.plugins || [])
  const summary = registrySummary(registry, listing.standard)
  const ranked = rankPlugins(listing.standard)
  const visible = ranked.slice(0, 8)
  const categoryCounts = new Map()
  const languageCounts = new Map()
  for (const plugin of listing.standard) {
    categoryCounts.set(plugin.category, (categoryCounts.get(plugin.category) || 0) + 1)
    if (plugin.language) languageCounts.set(plugin.language, (languageCounts.get(plugin.language) || 0) + 1)
  }
  const chips = [`<button class="chip on" type="button" data-cat="all" aria-pressed="true">全部 <span class="chip-count" id="all-count">${summary.count.toLocaleString()}</span></button>`]
  for (const key of Object.keys(registry.categories || {})) {
    chips.push(`<button class="chip" type="button" data-cat="${escapeHtml(key)}" aria-pressed="false">${escapeHtml(categoryName(registry.categories, key))} <span class="chip-count">${(categoryCounts.get(key) || 0).toLocaleString()}</span></button>`)
  }
  const languages = ['<option value="all">全部语言</option>']
  for (const [language, count] of [...languageCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    languages.push(`<option value="${escapeHtml(language)}">${escapeHtml(language)} (${count.toLocaleString()})</option>`)
  }
  const itemList = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'DeepSeek Harness Plugins',
    numberOfItems: summary.count,
    itemListElement: ranked.slice(0, 24).map((plugin, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: plugin.name,
      url: new URL(pluginRoute(plugin), homepage).href,
    })),
  }).replace(/</g, '\\u003c')

  let page = addHtmlAttributes(template, {
    'data-registry-prerendered': 'true',
    'data-registry-src': browseUrl,
    'data-generated-at': registry.generatedAt || '',
  })
  page = page.replace(/<span class="freshness" data-freshness hidden><\/span>/, freshnessMarkup(registry.generatedAt))
  page = replaceContents(page, 'st-count', summary.count.toLocaleString())
  page = replaceContents(page, 'st-stars', summary.stars.toLocaleString())
  page = replaceContents(page, 'st-author', summary.authors.toLocaleString())
  page = replaceContents(page, 'st-auto', summary.manifests.toLocaleString())
  page = replaceContents(page, 'st-scope', `默认列表：共 ${(registry.plugins || []).length.toLocaleString()} 个可安装条目，隐藏 ${listing.lowSignal.length.toLocaleString()} 个低信号条目`)
  page = replaceContents(page, 'chips', chips.join(''))
  page = replaceContents(page, 'language', languages.join(''))
  page = replaceContents(page, 'list-note', `${summary.count.toLocaleString()} 个结果`)
  page = replaceContents(page, 'list', visible.map((plugin, index) => staticRow(plugin, index, registry)).join(''))
  page = page.replace('</head>', () => `<script type="application/ld+json">${itemList}</script>\n</head>`)
  return page
}

function bars(rows) {
  const max = Math.max(...rows.map(row => row.value), 1)
  return rows.map(row => {
    const width = row.value === 0 ? 0 : Math.max(2, Math.round(row.value / max * 100))
    return `<div class="hbar-row"><span>${escapeHtml(row.name)}</span><div class="hbar-track"><div class="hbar-fill" style="width:${width}%"></div></div><span class="hbar-n">${row.value.toLocaleString()}</span></div>`
  }).join('')
}

export function prerenderDashboard(template, registry) {
  const summary = registrySummary(registry)
  const byCategory = new Map()
  const byAuthor = new Map()
  for (const plugin of registry.plugins || []) {
    byCategory.set(plugin.category, (byCategory.get(plugin.category) || 0) + 1)
    const author = byAuthor.get(plugin.owner) || { owner: plugin.owner, count: 0, stars: 0 }
    author.count += 1
    author.stars += Number(plugin.stars) || 0
    byAuthor.set(plugin.owner, author)
  }
  const categoryRows = [...byCategory].map(([key, value]) => ({ name: categoryName(registry.categories, key), value })).sort((a, b) => b.value - a.value)
  const curated = (registry.plugins || []).filter(plugin => plugin.source === 'curated').length
  const top = [...(registry.plugins || [])].sort((a, b) => b.stars - a.stars).slice(0, 10)
  const authors = [...byAuthor.values()].sort((a, b) => b.stars - a.stars).slice(0, 10)
  let page = addHtmlAttributes(template, { 'data-registry-prerendered': 'true', 'data-generated-at': registry.generatedAt || '' })
  page = page.replace(/<span class="freshness" data-freshness hidden><\/span>/, freshnessMarkup(registry.generatedAt))
  page = replaceContents(page, 'k-stars', summary.stars.toLocaleString())
  page = replaceContents(page, 'k-count', summary.count.toLocaleString())
  page = replaceContents(page, 'k-author', summary.authors.toLocaleString())
  page = replaceContents(page, 'k-auto', summary.manifests.toLocaleString())
  page = replaceContents(page, 'cats', bars(categoryRows))
  page = replaceContents(page, 'sources', bars([
    { name: '社区目录', value: curated },
    { name: 'GitHub 自动发现', value: summary.count - curated },
  ]))
  page = replaceContents(page, 'updated', `数据生成于：${new Date(registry.generatedAt).toLocaleString('zh-CN')}`)
  page = replaceContents(page, 'top-rows', top.map((plugin, index) => `<tr><td class="r">${index + 1}</td><td class="nm"><a href="${escapeHtml(pluginRoute(plugin))}">${escapeHtml(plugin.id)}</a></td><td class="r">${plugin.stars.toLocaleString()}</td><td class="r">${plugin.forks.toLocaleString()}</td></tr>`).join(''))
  page = replaceContents(page, 'author-rows', authors.map(author => `<tr><td class="nm">@${escapeHtml(author.owner)}</td><td class="r">${author.count}</td><td class="r">${author.stars.toLocaleString()}</td></tr>`).join(''))
  return page
}

function openingTag(tag, field) {
  let result = tag.slice(0, -1)
  for (const [name, value] of Object.entries(field.attributes || {})) {
    result = result.replace(new RegExp(`\\s${name}="[^"]*"`), '') + ` ${name}="${escapeHtml(value)}"`
  }
  if (field.hidden !== undefined) result = result.replace(/\shidden(?=\s|$)/, '') + (field.hidden ? ' hidden' : '')
  return result + '>'
}

export function prerenderPluginDetail(template, plugin, related, categories, harness = null) {
  const fields = detailFields({ plugin, related, categories, harness })
  const page = addHtmlAttributes(template, { 'data-plugin-prerendered': 'true' })
  // One pass over the page: this runs in a Pages Function with little CPU time.
  const tags = /<([a-z][a-z0-9-]*)\b[^>]*?\sid="([^"]+)"[^>]*>/gi
  let output = ''
  let copied = 0
  for (let match = tags.exec(page); match; match = tags.exec(page)) {
    const [tag, name, id] = match
    if (!Object.hasOwn(fields, id)) continue
    output += page.slice(copied, match.index) + openingTag(tag, fields[id])
    copied = tags.lastIndex
    const content = fields[id].html ?? (fields[id].text === undefined ? undefined : escapeHtml(fields[id].text))
    if (content === undefined) continue
    copied = page.indexOf(`</${name}>`, copied)
    if (copied === -1) throw new Error(`Unclosed element in the detail template: ${id}`)
    output += content
    tags.lastIndex = copied
  }
  return output + page.slice(copied)
}
