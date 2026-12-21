export const BROWSE_PLUGIN_FIELDS = [
  'id',
  'name',
  'owner',
  'description',
  'category',
  'stars',
  'forks',
  'language',
  'license',
  'latestRelease',
  'pushedAt',
  'addedAt',
  'source',
  'trustLevel',
  'verification',
  'profile',
  'packageName',
  'verifiedCommit',
  'topics',
  'icon',
  'special',
  'recommendationSource',
  'origin',
]

export function toBrowseDocument(registry) {
  return {
    schemaVersion: 1,
    generatedAt: registry.generatedAt ?? null,
    categories: registry.categories || {},
    stats: registry.stats || {},
    fields: BROWSE_PLUGIN_FIELDS,
    plugins: (registry.plugins || []).map(plugin => BROWSE_PLUGIN_FIELDS.map(field => plugin[field] ?? null)),
  }
}

export function fromBrowseDocument(document) {
  if (!document || document.schemaVersion !== 1 || !Array.isArray(document.fields) || !Array.isArray(document.plugins)) {
    throw new Error('Invalid browse snapshot')
  }
  const fields = document.fields
  const plugins = document.plugins.map(row => {
    if (!Array.isArray(row)) throw new Error('Invalid browse plugin row')
    return Object.fromEntries(fields.map((field, index) => [field, row[index]]))
  })
  return {
    schemaVersion: 2,
    generatedAt: document.generatedAt,
    categories: document.categories || {},
    stats: document.stats || {},
    plugins,
  }
}

// Legacy small snapshots remain schema 1. Only return a schema-1 document
// after every ordered part is fetched, authenticated by its name and decoded.
export async function loadBrowseDocument(url, fetcher = fetch) {
  const response = await fetcher(url, { cache: 'force-cache' })
  if (!response.ok) throw new Error('Browse snapshot HTTP ' + response.status)
  const doc = await response.json()
  if (doc?.schemaVersion !== 2) return doc
  if (!Array.isArray(doc.fields) || !Array.isArray(doc.parts) || !doc.parts.length
      || !Number.isSafeInteger(doc.count) || doc.count <= 0) {
    throw new Error('Invalid browse manifest')
  }
  const plugins = []
  for (const part of doc.parts) {
    const match = /^browse-part-([a-f0-9]{64})\.json$/.exec(part?.filename)
    if (!match || !Number.isSafeInteger(part.count) || part.count <= 0 || plugins.length + part.count > doc.count) {
      throw new Error('Invalid browse part reference')
    }
    const result = await fetcher(new URL(part.filename, url), { cache: 'force-cache' })
    if (!result.ok) throw new Error('Browse part HTTP ' + result.status)
    const bytes = await result.arrayBuffer()
    const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
    const digest = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
    if (digest !== match[1]) throw new Error('Browse part checksum mismatch')
    const rows = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!Array.isArray(rows) || rows.length !== part.count
        || rows.some(row => !Array.isArray(row) || row.length !== doc.fields.length)) {
      throw new Error('Invalid browse part rows')
    }
    for (const row of rows) plugins.push(row)
  }
  if (plugins.length !== doc.count) throw new Error('Incomplete browse snapshot')
  return {
    schemaVersion: 1, generatedAt: doc.generatedAt, categories: doc.categories,
    stats: doc.stats, fields: doc.fields, plugins,
  }
}
