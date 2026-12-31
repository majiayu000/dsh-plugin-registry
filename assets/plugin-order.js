import { rankPlugins } from './registry-ranking.js'

// ISO 时间直接比较字符串；localeCompare 在几万条上要慢几十倍。
const newest = (a, b) => (a || '') < (b || '') ? 1 : (a || '') > (b || '') ? -1 : 0
const manifestChecked = plugin => Number(plugin.verification?.manifest === 'shape_validated')
const byStars = (a, b) => (b.stars || 0) - (a.stars || 0)

const ORDERS = {
  stars: byStars,
  forks: (a, b) => (b.forks || 0) - (a.forks || 0) || byStars(a, b),
  new: (a, b) => newest(a.pushedAt, b.pushedAt) || byStars(a, b),
  added: (a, b) => newest(a.addedAt || a.firstSeenAt, b.addedAt || b.firstSeenAt) || byStars(a, b),
  manifest: (a, b) => manifestChecked(b) - manifestChecked(a) || byStars(a, b),
}

export const PLUGIN_SORTS = ['relevance', ...Object.keys(ORDERS)]

// The build uses the same order for the static first screen of each category,
// so the list does not reshuffle when the complete data takes over.
export function orderPlugins(plugins, sort, options) {
  return sort === 'relevance' ? rankPlugins(plugins, options) : [...plugins].sort(ORDERS[sort] || byStars)
}
