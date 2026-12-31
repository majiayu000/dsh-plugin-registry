import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { pluginRoute, pluginShardFilename } from '../assets/plugin-route.js'
import { computeRankingScore } from '../assets/registry-ranking.js'
import { readBlocklist, withoutBlocked } from './blocklist.mjs'
import { createBrowseSnapshot, createBrowseViews } from './browse-files.mjs'
import { withDshCompatibility } from './dsh-compatibility.mjs'
import {
  escapeHtml,
  prerenderDashboard,
  prerenderRegistryHome,
} from './prerender-pages.mjs'
import { createSitemapFiles } from './sitemap.mjs'
import { formatSnapshot } from './snapshot-format.mjs'
import { redirectsWithStaticPrefixes, selectStaticPrefixes, writeStaticPluginPages } from './static-plugin-pages.mjs'

export { pluginRoute } from '../assets/plugin-route.js'

// Cloudflare Pages limits each file as uploaded, independent of HTTP encoding.
export const PAGES_MAX_FILE_BYTES = 25 * 1024 * 1024
// An asset with no fallback stops every deployment once it crosses the ceiling.
// Report it while there is still time to change the format.
export const PAGES_WARN_FILE_BYTES = Math.floor(PAGES_MAX_FILE_BYTES * 0.85)
// The Free plan also limits the number of files. Static plugin pages take what the
// other files leave, minus a reserve, so catalog growth cannot reach the ceiling.
export const PAGES_MAX_FILES = 20_000
const PAGES_RESERVED_FILES = 1_000

// Public snapshot consumers rely on every required field in the published
// schema; the repository checker reads the detail shards instead. Richer browse and detail data ship separately in the content-addressed
// browse snapshot and the 256 detail shards, both derived from the complete
// canonical registry. Deriving the projection from the schema keeps it from
// drifting away from the published contract.
const CONTRACT_PLUGIN_FIELDS = JSON.parse(
  readFileSync(new URL('../schema/registry.schema.json', import.meta.url), 'utf8'),
).properties.plugins.items.required

export function createDeploymentRegistry(registry) {
  return {
    ...registry,
    plugins: (registry.plugins || []).map(plugin => {
      // Project in schema order without allocating a filtered list and pairs for each row.
      const projected = {}
      for (const field of CONTRACT_PLUGIN_FIELDS) {
        const value = plugin[field]
        if (value !== undefined) projected[field] = value
      }
      return projected
    }),
  }
}

async function listFiles(distDir) {
  return (await readdir(distDir, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
}

// wrangler aborts the whole upload when any single file is over the limit, and by
// then a scheduled sync may already have pushed its snapshot commit. Scan all
// output files even when a snapshot uses a compact or partitioned representation.
async function assertPagesLimits(distDir) {
  const oversized = []
  const approaching = []
  const files = await listFiles(distDir)
  if (files.length > PAGES_MAX_FILES) {
    throw new Error(`The build has ${files.length} files; Cloudflare Pages allows at most ${PAGES_MAX_FILES}.`)
  }
  for (const entry of files) {
    const path = join(entry.parentPath, entry.name)
    const { size } = await stat(path)
    const name = relative(distDir, path).split(sep).join('/')
    if (size > PAGES_MAX_FILE_BYTES) oversized.push(`${name} is ${size} bytes`)
    // Both public JSON documents switch to a compressed asset on their own.
    else if (size > PAGES_WARN_FILE_BYTES && !PACKABLE_FILES.has(name)) approaching.push(`${name} is ${size} bytes`)
  }
  if (oversized.length) {
    throw new Error(`${oversized.join('; ')}; Cloudflare Pages allows at most ${PAGES_MAX_FILE_BYTES} bytes per file.`)
  }
  if (approaching.length) {
    console.warn(`::warning title=Cloudflare Pages file size::${approaching.join('; ')}; builds fail above ${PAGES_MAX_FILE_BYTES} bytes.`)
  }
}

const isEmpty = value => typeof value === 'object' && value !== null && Object.keys(value).length === 0
const withoutEmpty = object => Object.fromEntries(Object.entries(object).filter(([, value]) => !isEmpty(value)))

/**
 * Drop what every index reader restores by itself: format 1 fills absent
 * keywords, labels, sortKeys, and engines with empty values, and a plain string
 * stands for a text that is the same in every language.
 */
export function compactPluginIndex(index) {
  if (!Array.isArray(index?.plugins)) return index
  return {
    ...index,
    plugins: index.plugins.map(plugin => {
      const compact = { ...plugin }
      const texts = plugin.description && typeof plugin.description === 'object' ? Object.values(plugin.description) : []
      if (texts.length && texts.every(text => text === texts[0])) compact.description = texts[0]
      if (plugin.metadata) compact.metadata = withoutEmpty(plugin.metadata)
      if (Array.isArray(plugin.versions)) compact.versions = plugin.versions.map(withoutEmpty)
      return withoutEmpty(compact)
    }),
  }
}

// Each request to an included path spends one of the 100,000 daily Functions
// invocations. Include the public JSON documents only while they are compressed;
// otherwise Pages serves the same file directly and keeps doing so past the quota.
const FUNCTION_ROUTES = ['/api/*', '/plugins/*', '/plugin-detail', '/plugin-detail.html']

// Some public JSON documents outgrow the static file ceiling. Store their exact
// bytes compressed; a Pages Function streams JSON at the same public route.
const PACKABLE_FILES = new Set(['data/plugins.json', 'data/plugin-index.json'])

async function writePublicJson(distDir, name, text) {
  const rawPath = join(distDir, 'data', `${name}.json`)
  const packedPath = join(distDir, 'data', `${name}-json-gzip.bin`)
  if (Buffer.byteLength(text) > PAGES_MAX_FILE_BYTES) {
    await writeFile(packedPath, gzipSync(text))
    await rm(rawPath, { force: true }) // Vite copied the oversized formatted document here.
    return true
  }
  await writeFile(rawPath, text)
  await rm(packedPath, { force: true })
  return false
}

const STATIC_PAGES = [
  { file: 'index.html', path: '' },
  { file: 'publish.html', path: 'publish' },
  { file: 'policy.html', path: 'policy' },
  { file: 'dashboard.html', path: 'dashboard' },
]

const SOCIAL_IMAGE = 'og-image.png' // public/og-image.png, 1200 x 630

async function inlinePageStyles(page, distDir) {
  const match = page.match(/<link rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>/)
  if (!match) return page
  const assetPath = match[1].replace(/^\//, '')
  const stylesheet = await readFile(join(distDir, assetPath), 'utf8')
  return page.replace(match[0], `<style data-critical-css>${stylesheet.replace(/<\/style/gi, '<\\/style')}</style>`)
}

/**
 * Start the page module from assets/browse-loader.js, which first records early
 * clicks. Vite lists every module the page imports as a preload; the loader
 * inserts those after the first paint instead of competing with it.
 */
export async function deferPageModule(page, distDir) {
  const match = page.match(/<script type="module"(?:\s+crossorigin)?\s+src="([^"]+)"><\/script>/)
  if (!match) return page
  const preloads = [...page.matchAll(/<link rel="modulepreload"[^>]*\shref="([^"]+)"[^>]*>/g)].map(([, href]) => href)
  const loader = await readFile(new URL('../assets/browse-loader.js', import.meta.url), 'utf8')
  const filename = `browse-loader-${createHash('sha256').update(loader).digest('hex').slice(0, 12)}.js`
  await writeFile(join(distDir, 'assets', filename), loader)
  return page
    .replace(/\s*<link rel="modulepreload"[^>]+>\n?/g, '\n')
    .replace(match[0], '')
    .replace('<title>', `<script async src="/assets/${filename}" data-module="${match[1]}" data-preload="${preloads.join(' ')}"></script>\n<title>`)
}

export function renderStaticPage(page, path, homepage) {
  const canonical = new URL(path, homepage).href
  const title = page.match(/<title>([^<]*)<\/title>/)?.[1]
  if (!title) throw new Error(`Static page ${canonical} is missing a <title> element for SEO tags.`)
  const description = page.match(/<meta name="description" content="([^"]*)" ?\/>/)?.[1]
  const image = escapeHtml(new URL(SOCIAL_IMAGE, homepage).href)
  const tags = [
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    description ? `<meta property="og:description" content="${escapeHtml(description)}" />` : '',
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${image}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="DeepSeek Harness 插件目录" />',
    '<meta property="og:site_name" content="DeepSeek Harness Plugin Registry" />',
    '<meta property="og:locale" content="zh_CN" />',
    '<meta property="og:locale:alternate" content="en_US" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    description ? `<meta name="twitter:description" content="${escapeHtml(description)}" />` : '',
    `<meta name="twitter:image" content="${image}" />`,
    `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': canonical,
      url: canonical,
      name: title,
      ...(description ? { description } : {}),
      inLanguage: ['zh-CN', 'en-US'],
      isPartOf: { '@type': 'WebSite', name: 'DeepSeek Harness Plugin Registry', url: homepage },
    }).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean)
  return page.replace('</head>', () => tags.join('\n') + '\n</head>')
}

/**
 * Round down to two digits: 23555 → 23000. Thousands of pages name the same related
 * plugin, and with the exact number each new star would change all of them.
 */
function roundedStars(stars) {
  const unit = 10 ** Math.max(0, String(stars).length - 2)
  return Math.floor(stars / unit) * unit
}

/** Group every plugin's detail record into a fixed set of 256 small buckets. */
export function createDetailShards(registry) {
  const peersByCategory = new Map()
  for (const plugin of registry.plugins) {
    const peers = peersByCategory.get(plugin.category) || []
    peers.push(plugin)
    peersByCategory.set(plugin.category, peers)
  }
  for (const peers of peersByCategory.values()) {
    peers.sort((a, b) => computeRankingScore(b).score - computeRankingScore(a).score)
  }
  function relatedPlugins(plugin, limit = 3) {
    return (peersByCategory.get(plugin.category) || [])
      .slice(0, limit + 1)
      .filter(peer => peer.id !== plugin.id)
      .slice(0, limit)
      .map(peer => ({ id: peer.id, name: peer.name, owner: peer.owner, url: peer.url, stars: roundedStars(peer.stars || 0), trustLevel: peer.trustLevel }))
  }

  // Fixed file count; each cold request reads only one small bucket.
  const shards = new Map(Array.from({ length: 256 }, (_, i) => [i.toString(16).padStart(2, '0'), {}]))
  for (const plugin of registry.plugins) {
    shards.get(pluginShardFilename(plugin.id))[plugin.id.toLowerCase()] = {
      schemaVersion: 1,
      generatedAt: registry.generatedAt ?? null,
      ...(registry.harness ? { harness: registry.harness } : {}),
      categories: registry.categories || {},
      plugin,
      related: relatedPlugins(plugin),
    }
  }
  return shards
}

/**
 * Subdirectory plugins by repository, in the shard of the repository itself.
 * The publish page can then tell from one small file whether a repository is listed.
 */
export function createRepositoryShards(registry) {
  const shards = new Map()
  for (const { id, source } of registry.plugins) {
    if (!id.includes('#')) continue
    const repository = id.split('#')[0].toLowerCase()
    const shardId = pluginShardFilename(repository)
    if (!shards.has(shardId)) shards.set(shardId, {})
    const repositories = shards.get(shardId)
    ;(repositories[repository] ||= []).push({ id, source })
  }
  return shards
}

/** Deploy as many plugin pages as files as the Free plan holds; a Function renders the others. */
async function generateStaticPluginPages(distDir, { plugins, shards, homepage }) {
  await rm(join(distDir, 'plugins'), { recursive: true, force: true })
  const template = await readFile(join(distDir, 'plugin-detail.html'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (template === null) return { prefixes: [], count: 0 }
  const maxPages = Math.max(0, PAGES_MAX_FILES - PAGES_RESERVED_FILES - (await listFiles(distDir)).length)
  const prefixes = selectStaticPrefixes(plugins, { maxPages })
  return writeStaticPluginPages(distDir, { plugins, prefixes, shards, template, homepage })
}

export async function generateSeoFiles({
  distDir = resolve('dist'),
  registryPath = resolve('public/data/plugins.json'),
  blocklistPath,
  homepage,
} = {}) {
  // Vite copied the committed index and audit here.
  const indexPath = join(distDir, 'data', 'plugin-index.json')
  const auditPath = join(distDir, 'data', 'registry-audit.json')
  const optional = path => readFile(path, 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  const [committed, committedIndex, committedAudit, blocklist, packageDocument] = await Promise.all([
    readFile(registryPath, 'utf8').then(JSON.parse),
    optional(indexPath),
    optional(auditPath),
    readBlocklist(blocklistPath),
    homepage ? null : readFile(resolve('package.json'), 'utf8').then(JSON.parse),
  ])
  // The snapshot can be older than the blocklist. Every file below uses the same rows.
  const { registry, index, audit, blocked } = withoutBlocked({ registry: committed, index: committedIndex, audit: committedAudit }, blocklist)
  homepage ||= packageDocument.homepage
  if (!homepage) throw new Error('package.json homepage is required to generate canonical plugin URLs.')
  // Only change the deployment representation; the committed snapshot stays complete.
  let registryText = JSON.stringify(registry)
  if (Buffer.byteLength(registryText) > PAGES_MAX_FILE_BYTES) {
    registryText = JSON.stringify(createDeploymentRegistry(registry))
  }
  // As with the registry snapshot, keep the git copy readable and compact only the deployment copy.
  const indexText = index === null ? null : JSON.stringify(compactPluginIndex(index))
  // Pages show more than the published snapshot; registryText must not use this copy.
  const listing = withDshCompatibility(registry, index)
  const browseSnapshot = createBrowseSnapshot(listing, { maxBytes: PAGES_MAX_FILE_BYTES })
  const browseViews = createBrowseViews(listing)
  await mkdir(join(distDir, 'data'), { recursive: true })
  const registryGzip = await writePublicJson(distDir, 'plugins', registryText)
  if (audit !== committedAudit) await writeFile(auditPath, formatSnapshot(audit))
  const pluginIndexGzip = indexText !== null && await writePublicJson(distDir, 'plugin-index', indexText)
  for (const { filename, text } of [...(browseSnapshot.parts || []), ...browseViews.files, browseSnapshot]) {
    await writeFile(join(distDir, 'data', filename), text)
  }

  let staticPageCount = 0
  for (const { file, path } of STATIC_PAGES) {
    const target = join(distDir, file)
    const page = await readFile(target, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (page === null) continue
    let rendered = renderStaticPage(page, path, homepage)
    if (file === 'index.html') {
      rendered = prerenderRegistryHome(rendered, listing, `data/${browseSnapshot.filename}`, homepage, `data/${browseViews.prefix}`)
    } else if (file === 'dashboard.html') {
      rendered = prerenderDashboard(rendered, registry)
    }
    if (file === 'index.html' || file === 'dashboard.html') rendered = await inlinePageStyles(rendered, distDir)
    if (file === 'index.html') rendered = await deferPageModule(rendered, distDir)
    await writeFile(target, rendered)
    staticPageCount += 1
  }

  const shards = createDetailShards(listing)
  const repositoryShards = createRepositoryShards(registry)
  const shardDir = join(distDir, 'data', 'plugin-shards')
  await mkdir(shardDir, { recursive: true })
  await Promise.all([...shards].map(([id, documents]) =>
    writeFile(join(shardDir, `${id}.json`), JSON.stringify({ homepage, documents, repositories: repositoryShards.get(id) }))))

  const pluginUrls = registry.plugins
    .map(plugin => ({ id: plugin.id, loc: new URL(pluginRoute(plugin), homepage).href, lastmod: plugin.pushedAt || plugin.addedAt || registry.generatedAt }))
    // Snapshot order follows stars and would reshuffle the sitemap parts on every sync.
    .sort((a, b) => a.id < b.id ? -1 : 1)
  const sitemaps = createSitemapFiles([
    ...STATIC_PAGES.map(({ path }) => ({ loc: new URL(path, homepage).href, lastmod: registry.generatedAt })),
    ...pluginUrls,
  ], homepage)
  await Promise.all([
    ...sitemaps.map(({ filename, text }) => writeFile(join(distDir, filename), text)),
    // Crawlers that run scripts would spend a Functions invocation per page on tracking.
    writeFile(join(distDir, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${new URL('sitemap.xml', homepage).href}\n`),
  ])

  const staticPlugins = await generateStaticPluginPages(distDir, { plugins: listing.plugins, shards, homepage })
  const redirects = await readFile(new URL('../public/_redirects', import.meta.url), 'utf8')
  await writeFile(join(distDir, '_redirects'), redirectsWithStaticPrefixes(redirects, staticPlugins.prefixes, blocked))
  await writeFile(join(distDir, '_routes.json'), JSON.stringify({
    version: 1,
    include: [...FUNCTION_ROUTES, ...(registryGzip ? ['/data/plugins.json'] : []), ...(pluginIndexGzip ? ['/data/plugin-index.json'] : [])],
    exclude: staticPlugins.prefixes.map(prefix => `${prefix}*`),
  }))
  await assertPagesLimits(distDir)
  // Publish the cache version only after all files for this build are ready.
  await writeFile(join(distDir, 'data', 'detail-build.json'), JSON.stringify({ version: randomUUID(), ...(registryGzip && { registryGzip }), ...(pluginIndexGzip && { pluginIndexGzip }) }))
  console.log(`SEO pages generated: ${registry.plugins.length} plugin URLs (${staticPlugins.count} as static files under ${staticPlugins.prefixes.length} prefixes), 256 detail shards, ${staticPageCount} static pages, ${browseSnapshot.filename}, and ${sitemaps.length} sitemap files.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  generateSeoFiles().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
