import { detailTitle } from '../assets/detail-view.js'
import { categoryName } from '../assets/plugin-markup.js'
import { pluginRoute } from '../assets/plugin-route.js'
import { escapeHtml, prerenderPluginDetail } from './prerender-pages.mjs'

/** Without an author's description, the known facts still tell same-named plugins apart. */
function knownFacts(plugin, categories) {
  return [
    `@${plugin.owner} 发布的 DeepSeek Harness 插件 ${plugin.name}`,
    plugin.category ? `分类：${categoryName(categories, plugin.category)}` : '',
    plugin.language ? `开发语言：${plugin.language}` : '',
    Number.isNaN(Date.parse(plugin.pushedAt)) ? '' : `最近更新：${plugin.pushedAt.slice(0, 10)}`,
  ].filter(Boolean).join('，') + '。'
}

const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('en', { granularity: 'grapheme' })
  : null

function descriptionSummary(plugin, categories) {
  const text = (plugin.description?.zh || plugin.description?.en || knownFacts(plugin, categories)).replace(/\s+/g, ' ').trim()
  const limit = 180
  if (text.length <= limit) return text
  // Retain the UTF-16 budget, backing up to the start of a crossing grapheme.
  if (graphemes) return text.slice(0, graphemes.segment(text).containing(limit).index)
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
}

function deploymentBasePath(template, homepage) {
  const asset = template.match(/(?:src|href)="([^"?]*\/assets\/)/)?.[1]
  if (asset?.startsWith('/')) return asset.slice(0, asset.indexOf('/assets/') + 1)
  return new URL(homepage).pathname
}

/**
 * The time of the snapshot is left out on purpose: it would change all static pages
 * with every sync, and each of them would be uploaded again. assets/page-detail.js
 * reads it from data/version.json.
 */
export function renderPluginPage(template, plugin, homepage, { related = [], categories = {}, harness } = {}) {
  const route = pluginRoute(plugin)
  const canonical = new URL(route, homepage).href
  const title = detailTitle(plugin)
  const description = descriptionSummary(plugin, categories)
  const image = plugin.icon || new URL('assets/dsh-registry-logo.svg', homepage).href
  const basePath = deploymentBasePath(template, homepage)
  const structuredData = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': canonical,
        url: canonical,
        name: title,
        description,
        inLanguage: ['zh-CN', 'en-US'],
        mainEntity: { '@id': `${canonical}#plugin` },
        breadcrumb: { '@id': `${canonical}#breadcrumb` },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${canonical}#plugin`,
        name: plugin.name,
        description,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Any',
        url: canonical,
        sameAs: plugin.url,
        isBasedOn: { '@id': `${canonical}#source` },
        softwareRequirements: 'DeepSeek Harness',
        author: { '@type': 'Organization', name: plugin.owner, url: `https://github.com/${encodeURIComponent(plugin.owner)}` },
        ...(plugin.license ? { license: plugin.license } : {}),
        ...(plugin.pushedAt ? { dateModified: plugin.pushedAt } : {}),
        ...(plugin.addedAt ? { datePublished: plugin.addedAt } : {}),
        ...(plugin.topics?.length ? { keywords: plugin.topics.join(', ') } : {}),
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${canonical}#source`,
        name: `${plugin.name} source code`,
        codeRepository: plugin.url,
        targetProduct: { '@id': `${canonical}#plugin` },
        ...(plugin.language ? { programmingLanguage: plugin.language } : {}),
        ...(plugin.license ? { license: plugin.license } : {}),
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${canonical}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '插件目录', item: homepage },
          { '@type': 'ListItem', position: 2, name: plugin.name, item: canonical },
        ],
      },
    ],
  }).replace(/</g, '\\u003c')

  const page = template
    // The template's own base serves the unrendered fallback; this page sets its own, ahead of every address it governs.
    .replace(/<base [^>]*>\n?/, '')
    .replace(/<head>\n?/, () => `<head>\n<base href="${escapeHtml(basePath)}">\n`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, () => `<meta name="description" content="${escapeHtml(description)}" />`)
    .replace('</head>', () => [
      `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
      '<meta property="og:type" content="website" />',
      `<meta property="og:title" content="${escapeHtml(title)}" />`,
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
      `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
      `<meta property="og:image" content="${escapeHtml(image)}" />`,
      '<meta property="og:site_name" content="DeepSeek Harness Plugin Registry" />',
      '<meta property="og:locale" content="zh_CN" />',
      '<meta property="og:locale:alternate" content="en_US" />',
      '<meta name="twitter:card" content="summary" />',
      `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
      `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
      `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
      `<script type="application/ld+json">${structuredData}</script>`,
      '</head>',
    ].join('\n'))
    .replace('<body>', () => `<body data-plugin-id="${escapeHtml(plugin.id)}">`)
    // A bare fragment would resolve against <base>, which is the homepage.
    .replace('href="#main-content"', () => `href="${escapeHtml(route)}#main-content"`)
  const data = JSON.stringify({ schemaVersion: 1, harness: harness && { version: harness.version }, categories, plugin, related }).replace(/</g, '\\u003c')
  return prerenderPluginDetail(page, plugin, related, categories, harness)
    .replace('</body>', () => `<script id="plugin-data" type="application/json">${data}</script>\n</body>`)
}
