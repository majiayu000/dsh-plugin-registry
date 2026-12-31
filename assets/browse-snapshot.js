import { classifyLowSignal } from './listing-quality.js'

const PART_NAME = /^browse-part-([a-f0-9]{64})\.json$/
const COMMIT = /^[0-9a-f]{40}$/
const DATE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/
// The u= value only busts caches; GitHub serves the same picture without it.
const AVATAR = /^https:\/\/avatars\.githubusercontent\.com\/u\/([1-9]\d{0,14})\?(?:u=[0-9a-f]+&)?v=4$/
const MINUTE = 60_000

const idOwner = id => String(id).split('/')[0]
const idName = id => String(id).split(/[/#]/).pop()

// How a column is stored. "values" columns keep each distinct value once and
// point to it by position; other columns hold one cell per plugin. Cells are
// packed and unpacked in this order, so a cell may use the fields above it.
const COLUMNS = {
  id: {},
  name: { pack: (value, plugin) => value === idName(plugin.id) ? 0 : value, unpack: (cell, plugin) => cell === 0 ? idName(plugin.id) : cell },
  owner: { pack: (value, plugin) => value === idOwner(plugin.id) ? 0 : value, unpack: (cell, plugin) => cell === 0 ? idOwner(plugin.id) : cell },
  description: {
    pack: value => typeof value?.zh === 'string' && value.zh === value.en && Object.keys(value).length === 2 ? value.zh : value,
    unpack: cell => typeof cell === 'string' ? { zh: cell, en: cell } : cell,
  },
  category: { values: 'one' },
  stars: {},
  forks: {},
  language: { values: 'one' },
  license: { values: 'one' },
  latestRelease: {
    pack: value => value ? [value.tag ?? null, packTime(value.publishedAt ?? null)] : value,
    unpack: cell => cell ? { tag: cell[0], publishedAt: unpackTime(cell[1]) } : cell,
  },
  pushedAt: { pack: packTime, unpack: unpackTime },
  addedAt: { pack: packTime, unpack: unpackTime },
  firstSeenAt: { pack: packTime, unpack: unpackTime },
  source: { values: 'one' },
  trustLevel: { values: 'one' },
  verification: { values: 'one' },
  profile: { values: 'one' },
  packageName: { pack: (value, plugin) => value !== null && value === plugin.name ? 0 : value, unpack: (cell, plugin) => cell === 0 ? plugin.name : cell },
  topics: { values: 'many' },
  icon: {
    pack: value => Number(AVATAR.exec(value)?.[1]) || value,
    unpack: cell => typeof cell === 'number' ? `https://avatars.githubusercontent.com/u/${cell}?v=4` : cell,
  },
  special: { values: 'one' },
  recommendationSource: { values: 'one' },
  origin: { values: 'one' },
  npm: { values: 'one' },
  dshRange: { values: 'one' },
  dshCompatible: { values: 'one' },
  commitVerified: { values: 'one' },
  lowSignal: { values: 'one' },
}

// Commits do not compress. Lists only ask whether one was checked and whether
// another repository shares it, so both answers are computed at build time.
export const BROWSE_PLUGIN_FIELDS = Object.keys(COLUMNS).filter(field => field !== 'commitVerified' && field !== 'lowSignal')

const EMPTY_PLUGIN = Object.fromEntries(Object.keys(COLUMNS).map(field => [field, null]))

function packTime(value) {
  return typeof value === 'string' && DATE_TIME.test(value) ? Math.floor(Date.parse(value) / MINUTE) : value
}

function unpackTime(cell) {
  return typeof cell === 'number' ? new Date(cell * MINUTE).toISOString().slice(0, 16) + 'Z' : cell
}

function dictionary(values) {
  const counts = new Map()
  for (const value of values) {
    const key = JSON.stringify(value)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const keys = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || (a < b ? -1 : 1))
  const positions = new Map(keys.map((key, position) => [key, position]))
  return { values: keys.map(key => JSON.parse(key)), at: value => positions.get(JSON.stringify(value)) }
}

/** Store plugins by column. Every table decodes without the rest of the snapshot. */
export function packBrowseTable(plugins, lowSignal) {
  const columns = {}
  for (const [field, { values, pack = value => value }] of Object.entries(COLUMNS)) {
    const cells = plugins.map(plugin => {
      if (field === 'commitVerified') return COMMIT.test(plugin.verifiedCommit)
      if (field === 'lowSignal') return lowSignal.get(String(plugin.id || '').toLowerCase()) ?? null
      return plugin[field] ?? null
    })
    if (values === 'one') {
      const known = dictionary(cells)
      columns[field] = { values: known.values, ...(known.values.length > 1 && { rows: cells.map(known.at) }) }
    } else if (values === 'many') {
      const known = dictionary(cells.flatMap(cell => cell || []))
      columns[field] = { values: known.values, rows: cells.map(cell => cell && cell.map(known.at)) }
    } else {
      columns[field] = cells.map((cell, position) => pack(cell, plugins[position]))
    }
  }
  return { count: plugins.length, columns }
}

function unpackBrowseTable({ count, columns }) {
  if (!Number.isSafeInteger(count) || count < 0 || !columns || typeof columns !== 'object') throw new Error('Invalid browse table')
  // Copying a complete object keeps all of them in one shape; adding 25 fields
  // one at a time takes about five times as long.
  const plugins = Array.from({ length: count }, () => ({ ...EMPTY_PLUGIN }))
  for (const [field, { values, unpack = cell => cell }] of Object.entries(COLUMNS)) {
    const column = columns[field]
    // An older or newer build may not know this field.
    if (column === undefined) continue
    const rows = values ? column?.rows : column
    if (values ? !Array.isArray(column?.values) || (rows !== undefined && rows.length !== count) : !Array.isArray(rows) || rows.length !== count) {
      throw new Error('Invalid browse column ' + field)
    }
    for (let i = 0; i < count; i += 1) {
      const cell = rows === undefined ? 0 : rows[i]
      plugins[i][field] = values === 'one' ? column.values[cell]
        : values === 'many' ? cell && cell.map(position => column.values[position])
          : unpack(cell, plugins[i])
    }
  }
  return plugins
}

export function toBrowseDocument(registry, lowSignal = classifyLowSignal(registry.plugins || [])) {
  return {
    schemaVersion: 3,
    generatedAt: registry.generatedAt ?? null,
    ...(registry.harness && { harness: registry.harness }),
    categories: registry.categories || {},
    stats: registry.stats || {},
    ...packBrowseTable(registry.plugins || [], lowSignal),
  }
}

// Schemas 1 and 2 stored one array per plugin. A page that was built before
// schema 3 keeps pointing at such a document.
function unpackPlugins(table, fields) {
  if (!Array.isArray(table)) return unpackBrowseTable(table || {})
  return table.map(row => {
    if (!Array.isArray(row) || row.length !== fields.length) throw new Error('Invalid browse plugin row')
    return Object.fromEntries(fields.map((field, index) => [field, row[index]]))
  })
}

function toRegistry(document, plugins) {
  return {
    schemaVersion: 2,
    generatedAt: document.generatedAt,
    ...(document.harness && { harness: document.harness }),
    categories: document.categories || {},
    stats: document.stats || {},
    plugins,
  }
}

export function fromBrowseDocument(document) {
  if (document?.schemaVersion === 3) return toRegistry(document, unpackPlugins(document))
  if (document?.schemaVersion !== 1 || !Array.isArray(document.fields) || !Array.isArray(document.plugins)) {
    throw new Error('Invalid browse snapshot')
  }
  return toRegistry(document, unpackPlugins(document.plugins, document.fields))
}

async function fetchBrowseFile(url, fetcher, label) {
  const response = await fetcher(url, { cache: 'force-cache' })
  if (!response.ok) throw Object.assign(new Error(label + ' HTTP ' + response.status), { status: response.status })
  return response
}

async function loadBrowsePart(part, manifest, url, fetcher) {
  const response = await fetchBrowseFile(new URL(part.filename, url), fetcher, 'Browse part')
  const bytes = await response.arrayBuffer()
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
  const digest = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
  if (digest !== PART_NAME.exec(part.filename)[1]) throw new Error('Browse part checksum mismatch')
  const plugins = unpackPlugins(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), manifest.fields)
  if (plugins.length !== part.count) throw new Error('Invalid browse part rows')
  return plugins
}

// Return a registry only after every ordered part is fetched, authenticated by
// its name and decoded: a partial list would show wrong counts as complete.
export async function loadBrowseRegistry(url, fetcher = fetch) {
  const document = await (await fetchBrowseFile(url, fetcher, 'Browse snapshot')).json()
  if (!document?.parts) return fromBrowseDocument(document)
  if (!Array.isArray(document.parts) || !document.parts.length || !Number.isSafeInteger(document.count)
      || (document.schemaVersion === 2 && !Array.isArray(document.fields))) {
    throw new Error('Invalid browse manifest')
  }
  if (!document.parts.every(part => PART_NAME.test(part?.filename) && Number.isSafeInteger(part.count) && part.count > 0)) {
    throw new Error('Invalid browse part reference')
  }
  if (document.parts.reduce((sum, part) => sum + part.count, 0) !== document.count) throw new Error('Incomplete browse snapshot')
  const parts = await Promise.all(document.parts.map(part => loadBrowsePart(part, document, url, fetcher)))
  return toRegistry(document, parts.flat())
}

/** The first rows of one category in one order, with the size of the whole list. */
export async function loadBrowseView(url, fetcher = fetch) {
  const document = await (await fetchBrowseFile(url, fetcher, 'Browse view')).json()
  const { plugins, categories, harness } = fromBrowseDocument(document)
  if (!Number.isSafeInteger(document.total) || !Number.isSafeInteger(document.hidden)) throw new Error('Invalid browse view')
  return { plugins, categories, harness, total: document.total, hidden: document.hidden }
}
