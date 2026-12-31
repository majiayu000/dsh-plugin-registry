import { createHash } from 'node:crypto'
import { bundleDirectoryFromUrl } from './registry-core.mjs'

// Entries drop out for hours or days when a repository is private, a manifest is
// briefly broken, or GitHub answers incompletely. Remember them long enough that
// their return is not reported as a new plugin.
export const REMOVED_RETENTION_DAYS = 30
const DAY_MS = 86_400_000

// The list of removed entries is public and some of those repositories are private
// now, so it holds digests instead of names.
function digest(...parts) {
  return createHash('sha256').update(parts.join('\n').toLowerCase()).digest('hex').slice(0, 20)
}

function keysOf(plugin) {
  const directory = bundleDirectoryFromUrl(plugin.url)
  return {
    id: digest(plugin.id),
    // The same bundle directory at the same commit is the same plugin, whatever the repository is called now.
    ...(plugin.verifiedCommit ? { commit: digest(plugin.verifiedCommit, directory) } : {}),
    ...(plugin.packageName ? { package: digest(String(plugin.id).split('/')[0], plugin.packageName, directory) } : {}),
  }
}

function indexBy(rows, field) {
  const index = new Map()
  for (const row of rows) {
    if (row[field] && !index.has(row[field])) index.set(row[field], row)
  }
  return index
}

/**
 * Date plugins that the previous complete snapshot did not list. Entries that were
 * already listed keep what they had, including no date at all: when they first
 * appeared is unknown. `removed` describes recently dropped entries for the next run.
 */
export function trackFirstSeen(plugins, { previous, previousRemoved = [], complete = true, seenAt }) {
  const listed = (previous?.plugins || []).map(plugin => ({ ...keysOf(plugin), firstSeenAt: plugin.firstSeenAt }))
  const comparable = complete && previous?.stats?.discoveryMode === 'complete' && listed.length > 0
  const rows = plugins.map(keysOf)
  const current = new Set(rows.map(row => row.id))
  const oldest = Date.parse(seenAt) - REMOVED_RETENTION_DAYS * DAY_MS
  const remembered = previousRemoved.filter(row => row?.id && !current.has(row.id) && Date.parse(row.removedAt) >= oldest)
  const returned = previousRemoved.filter(row => row?.id && current.has(row.id))
  const dropped = listed.filter(row => !current.has(row.id))

  // Prefer the row that was listed last over an older removal of the same plugin.
  const known = [...listed, ...returned, ...remembered]
  const byId = indexBy(known, 'id')
  const byCommit = indexBy(known, 'commit')
  // A rename followed by a push changes the commit. Match the package name only
  // against entries that are gone, so a second plugin by the same owner stays new.
  const byPackage = indexBy([...dropped, ...remembered], 'package')
  // A curated entry keeps the old name of a renamed repository, so after such a push
  // the new name shares its commit with an entry of this run instead.
  const continued = indexBy(rows.filter(row => byId.has(row.id)), 'commit')

  const dated = plugins.map((plugin, index) => {
    const row = rows[index]
    const earlier = byId.get(row.id) || byCommit.get(row.commit)
      || byId.get(continued.get(row.commit)?.id) || byPackage.get(row.package)
    const firstSeenAt = earlier ? earlier.firstSeenAt : (comparable ? seenAt : undefined)
    return firstSeenAt ? { ...plugin, firstSeenAt } : plugin
  })
  if (!comparable) return { plugins: dated, removed: previousRemoved }

  const droppedIds = new Set(dropped.map(row => row.id))
  const removed = [
    ...dropped.map(row => ({ ...row, removedAt: seenAt })),
    ...remembered.filter(row => !droppedIds.has(row.id)),
  ].sort((a, b) => a.id.localeCompare(b.id))
  return { plugins: dated, removed }
}
