import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { partitionListing } from '../assets/listing-quality.js'
import { pluginPathSegments, pluginShardFilename } from '../assets/plugin-route.js'
import { rankPlugins } from '../assets/registry-ranking.js'
import { isDeployablePath } from './registry-core.mjs'
import { renderPluginPage } from './render-plugin-page.mjs'

// _routes.json accepts 100 rules and _redirects 100 dynamic rules; each static
// prefix needs one of both. The rest is for the routes that are always present.
const MAX_PREFIXES = 80
const MAX_BLOCKED_RULES = 15
const POPULAR_OWNERS = 50
const WRITE_BATCH = 256

const warn = message => console.warn(`::warning title=Static plugin pages::${message}`)

function increment(map, key, count = 1) {
  map.set(key, (map.get(key) || 0) + count)
}

/**
 * Owners whose pages cannot all be files: a name that would not be deployed, or paths
 * that differ only in letter case, which macOS would write to one directory.
 */
function functionOnlyOwners(paths) {
  const spellings = new Map()
  const owners = new Set()
  for (const segments of paths) {
    if (!isDeployablePath(segments)) {
      owners.add(segments[0].toLowerCase())
      warn(`${segments.join('/').slice(0, 200)} cannot be deployed as a file; the Function answers for its owner.`)
    }
    let path = ''
    for (const segment of segments) {
      path += `/${segment}`
      const key = path.toLowerCase()
      if (!spellings.has(key)) spellings.set(key, path)
      else if (spellings.get(key) !== path) owners.add(segments[0].toLowerCase())
    }
  }
  return owners
}

/**
 * Choose the plugin URLs that are deployed as files, as path prefixes. Each prefix
 * must cover every plugin below it: requests there never reach a Function, so a
 * plugin without a file would be a false 404. Whole owners cover the pages people
 * open most (top of the default order); owner initials then fill the page budget,
 * because crawlers walk the entire sitemap.
 */
export function selectStaticPrefixes(plugins, { maxPages, maxPrefixes = MAX_PREFIXES, popularOwners = POPULAR_OWNERS } = {}) {
  const paths = plugins.map(pluginPathSegments)
  const conflicts = functionOnlyOwners(paths)
  const pagesByOwner = new Map()
  for (const [owner] of paths) increment(pagesByOwner, owner)

  let pages = 0
  const owners = new Set()
  for (const plugin of rankPlugins(partitionListing(plugins).standard)) {
    if (owners.size >= Math.min(popularOwners, maxPrefixes)) break
    const [owner] = pluginPathSegments(plugin)
    if (owners.has(owner) || conflicts.has(owner.toLowerCase()) || pages + pagesByOwner.get(owner) > maxPages) continue
    owners.add(owner)
    pages += pagesByOwner.get(owner)
  }

  const groups = new Map()
  for (const [owner, count] of pagesByOwner) {
    const initial = owner[0].toLowerCase()
    const group = groups.get(initial) || { initial, pages: 0, spellings: new Set() }
    group.spellings.add(owner[0])
    if (conflicts.has(owner.toLowerCase())) group.pages = Infinity
    else if (!owners.has(owner)) group.pages += count
    groups.set(initial, group)
  }
  const initials = new Set()
  let prefixes = owners.size
  for (const group of [...groups.values()].sort((a, b) => b.pages - a.pages || a.initial.localeCompare(b.initial))) {
    if (!group.pages || pages + group.pages > maxPages || prefixes + group.spellings.size > maxPrefixes) continue
    for (const spelling of group.spellings) initials.add(spelling)
    pages += group.pages
    prefixes += group.spellings.size
  }
  // Pages rejects overlapping rules, so an initial replaces the owners it covers.
  return [
    ...[...initials].sort().map(initial => `/plugins/${initial}`),
    ...[...owners].filter(owner => !initials.has(owner[0])).sort().map(owner => `/plugins/${owner}/`),
  ]
}

const covers = (prefix, segments) => `/plugins/${segments.join('/')}/`.startsWith(prefix)

/**
 * Write exactly what the detail Function would answer for every plugin under `prefixes`.
 * Returns the prefixes that are complete: when one page fails, its whole prefix goes
 * back to the Function, because a missing file there would be a false 404.
 */
export async function writeStaticPluginPages(distDir, { plugins, prefixes, shards, template, homepage }) {
  const pages = plugins
    .map(plugin => ({ id: plugin.id, segments: pluginPathSegments(plugin) }))
    .filter(({ segments }) => prefixes.some(prefix => covers(prefix, segments)))
  const failures = []
  for (let start = 0; start < pages.length; start += WRITE_BATCH) {
    await Promise.all(pages.slice(start, start + WRITE_BATCH).map(async ({ id, segments }) => {
      try {
        const data = shards.get(pluginShardFilename(id))[id.toLowerCase()]
        const directory = join(distDir, 'plugins', ...segments)
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, 'index.html'), renderPluginPage(template, data.plugin, homepage, data))
      } catch (error) {
        failures.push({ id, segments, error })
      }
    }))
  }
  if (!failures.length) return { prefixes, count: pages.length }
  // One plugin can be at fault for its own page, but not for all of them.
  if (failures.length === pages.length) throw failures[0].error

  const kept = prefixes.filter(prefix => !failures.some(({ segments }) => covers(prefix, segments)))
  const { complete = [], dropped } = Object.groupBy(pages, ({ segments }) => kept.some(prefix => covers(prefix, segments)) ? 'complete' : 'dropped')
  for (const owner of new Set(dropped.map(({ segments }) => segments[0]))) {
    await rm(join(distDir, 'plugins', owner), { recursive: true, force: true })
  }
  const examples = failures.slice(0, 5).map(({ id, error }) => `${id} (${error.message})`).join('; ')
  warn(`${failures.length} pages could not be written, so the Function answers for ${dropped.length} plugins: ${examples}`)
  return { prefixes: kept, count: complete.length }
}

/**
 * Pages applies _redirects before it looks for a file, so the catch-all fallback
 * would hide the static pages. Send each static prefix to itself first.
 *
 * Pages also keeps answering with a removed file from its edge cache for up to a
 * week. That is harmless for a deleted repository, but not for a blocked one.
 */
export function redirectsWithStaticPrefixes(source, prefixes, blockedRepositories = []) {
  const lines = source.split('\n')
  const fallback = lines.findIndex(line => line.startsWith('/plugins/* '))
  if (fallback === -1) throw new Error('public/_redirects must keep the /plugins/* fallback.')
  lines.splice(fallback, 0,
    ...blockedRepositories.slice(-MAX_BLOCKED_RULES).map(repository => `/plugins/${repository}/* /404 302`),
    ...prefixes.map(prefix => `${prefix}* ${prefix}:splat 200`))
  return lines.join('\n')
}
