import { createHash } from 'node:crypto'
import { packBrowseTable, toBrowseDocument } from '../assets/browse-snapshot.js'
import { classifyLowSignal } from '../assets/listing-quality.js'
import { orderPlugins, PLUGIN_SORTS } from '../assets/plugin-order.js'

const sha256 = text => createHash('sha256').update(text).digest('hex')

function snapshot(document) {
  const text = JSON.stringify(document)
  return { filename: `browse-${sha256(text).slice(0, 12)}.json`, text }
}

/** The complete search document: one file, or a manifest with ordered parts. */
export function createBrowseSnapshot(registry, { maxBytes = 25 * 1024 * 1024, partBytes = 12 * 1024 * 1024 } = {}) {
  const lowSignal = classifyLowSignal(registry.plugins || [])
  const document = toBrowseDocument(registry, lowSignal)
  const whole = snapshot(document)
  if (Buffer.byteLength(whole.text) <= maxBytes) return whole

  // Each part is a table of its own, so halve the rows until every one fits.
  const target = Math.min(partBytes, maxBytes)
  const split = plugins => {
    const text = JSON.stringify(packBrowseTable(plugins, lowSignal))
    if (Buffer.byteLength(text) <= target) return [{ filename: `browse-part-${sha256(text)}.json`, text, count: plugins.length }]
    if (plugins.length === 1) throw new Error('A browse row exceeds the Pages file size limit')
    const middle = Math.ceil(plugins.length / 2)
    return [...split(plugins.slice(0, middle)), ...split(plugins.slice(middle))]
  }
  const parts = split(registry.plugins)
  const manifest = snapshot({
    ...document, columns: undefined, parts: parts.map(({ filename, count }) => ({ filename, count })),
  })
  if (Buffer.byteLength(manifest.text) > maxBytes) throw new Error('The browse manifest exceeds the Pages file size limit')
  return { ...manifest, parts }
}

// Two screens of the list: opening a category and one "load more" stay small.
const VIEW_ROWS = 120

/**
 * The start of the default list for every category in every order, so the first
 * click does not wait for the complete document. One digest names the whole
 * set: a page needs a single reference and each name still follows the content.
 */
export function createBrowseViews(registry, { now = Date.now(), rows = VIEW_ROWS } = {}) {
  const plugins = registry.plugins || []
  const lowSignal = classifyLowSignal(plugins)
  const isHidden = plugin => lowSignal.has(String(plugin.id || '').toLowerCase())
  const views = []
  for (const category of ['all', ...Object.keys(registry.categories || {})]) {
    const pool = category === 'all' ? plugins : plugins.filter(plugin => plugin.category === category)
    const listed = pool.filter(plugin => !isHidden(plugin))
    for (const sort of PLUGIN_SORTS) {
      const text = JSON.stringify({
        ...toBrowseDocument({ ...registry, stats: {}, plugins: orderPlugins(listed, sort, { now }).slice(0, rows) }, lowSignal),
        total: listed.length,
        hidden: pool.length - listed.length,
      })
      views.push({ suffix: `${category}-${sort}`, text })
    }
  }
  const prefix = `browse-${sha256(views.map(view => view.suffix + view.text).join('\n')).slice(0, 12)}`
  return { prefix, files: views.map(({ suffix, text }) => ({ filename: `${prefix}-${suffix}.json`, text })) }
}
