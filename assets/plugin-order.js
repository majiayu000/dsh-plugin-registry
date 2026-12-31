import { rankPlugins } from './registry-ranking.js'

const newest = value => String(value || '')
const manifestChecked = plugin => Number(plugin.verification?.manifest === 'shape_validated')
const byStars = (a, b) => (b.stars || 0) - (a.stars || 0)

const ORDERS = {
  stars: byStars,
  forks: (a, b) => b.forks - a.forks,
  new: (a, b) => newest(b.pushedAt).localeCompare(newest(a.pushedAt)),
  added: (a, b) => newest(b.addedAt || b.firstSeenAt).localeCompare(newest(a.addedAt || a.firstSeenAt)),
  manifest: (a, b) => manifestChecked(b) - manifestChecked(a) || byStars(a, b),
}

export const PLUGIN_SORTS = ['relevance', ...Object.keys(ORDERS)]

// The build uses the same order for the static first screen of each category,
// so the list does not reshuffle when the complete data takes over.
export function orderPlugins(plugins, sort, options) {
  return sort === 'relevance' ? rankPlugins(plugins, options) : [...plugins].sort(ORDERS[sort] || byStars)
}
