import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { applyGovernance, repositoryKey } from './registry-core.mjs'

const BLOCKLIST = new URL('../sources/blocklist.json', import.meta.url)

/** _redirects compares letter case, so prefer the spelling of the published address. */
function publishedSpellings(blocklist, rows) {
  const spellings = new Map(rows.map(({ id }) => String(id).split('#')[0]).map(name => [name.toLowerCase(), name]))
  return (blocklist.repositories || []).map(({ repo }) => spellings.get(repo.toLowerCase()) || repo)
}

function adjustStats(stats, changes) {
  return Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, Number.isInteger(value) ? value + (changes[key] || 0) : value]))
}

/**
 * Take blocked repositories out of a snapshot that was synced before they were
 * blocked, with the rows and counts that the next sync would write. `blocked` lists
 * them all as their addresses spell them.
 */
export function withoutBlocked({ registry, index, audit }, blocklist) {
  const listed = applyGovernance(registry.plugins || [], blocklist)
  const waiting = applyGovernance(audit?.pendingReview || [], blocklist)
  const removed = [...waiting.quarantined, ...listed.quarantined]
  const blocked = publishedSpellings(blocklist, [...(audit?.quarantined || []), ...removed])
  if (!removed.length) return { registry, index, audit, blocked }

  const gone = new Set(removed.map(({ id }) => id))
  const removedRows = (registry.plugins || []).filter(({ id }) => gone.has(id))
  const removedCandidates = (audit?.pendingReview || []).filter(({ id }) => gone.has(id))
  const less = (rows, test = () => true) => -rows.filter(test).length
  const patchRejected = ({ reason }) => String(reason).startsWith('dsh.bundle.patch')
  const changes = {
    published: less(removedRows),
    curated: less(removedRows, ({ source }) => source === 'curated'),
    curatedSource: less(removedRows, ({ source }) => source === 'curated'),
    automaticallyDiscovered: less(removedRows, ({ source }) => source === 'discovered'),
    patchFilesConfirmed: less(removedRows, ({ verification }) => verification?.patch === 'exists'),
    pendingReview: less(removedCandidates),
    patchRejected: less(removedCandidates, patchRejected),
    manifestRejected: less(removedCandidates, row => !patchRejected(row)),
    quarantined: removed.length,
  }
  const repositories = new Set(removed.map(repositoryKey))
  return {
    blocked,
    registry: { ...registry, plugins: listed.plugins, ...(registry.stats && { stats: adjustStats(registry.stats, changes) }) },
    index: index && { ...index, plugins: index.plugins.filter(({ repository }) => !repositories.has(repositoryKey(repository))) },
    audit: audit && {
      ...audit, pendingReview: waiting.plugins, quarantined: [...(audit.quarantined || []), ...removed],
      ...(audit.stats && { stats: adjustStats(audit.stats, changes) }),
    },
  }
}

export async function readBlocklist(path = BLOCKLIST) {
  return JSON.parse(await readFile(path, 'utf8'))
}

/** The committed snapshot as a build publishes it. */
export async function readPublishedSnapshot(directory = 'public/data') {
  const [blocklist, registry, index, audit] = await Promise.all([
    readBlocklist(),
    ...['plugins', 'plugin-index', 'registry-audit'].map(name => readFile(join(directory, `${name}.json`), 'utf8').then(JSON.parse)),
  ])
  return withoutBlocked({ registry, index, audit }, blocklist)
}
