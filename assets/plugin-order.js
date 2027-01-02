import { rankPlugins } from './registry-ranking.js'

// ISO 时间直接比较字符串；localeCompare 在几万条上要慢几十倍。
// 只比到分钟：浏览数据不存秒，构建时多比了秒，两边的顺序就不同。
const minute = value => (value || '').slice(0, 16)
const newest = (a, b) => minute(a) < minute(b) ? 1 : minute(a) > minute(b) ? -1 : 0
const byStars = (a, b) => (b.stars || 0) - (a.stars || 0)

const ORDERS = {
  stars: byStars,
  forks: (a, b) => (b.forks || 0) - (a.forks || 0) || byStars(a, b),
  new: (a, b) => newest(a.pushedAt, b.pushedAt) || byStars(a, b),
  added: (a, b) => newest(a.addedAt || a.firstSeenAt, b.addedAt || b.firstSeenAt) || byStars(a, b),
}

export const PLUGIN_SORTS = ['relevance', ...Object.keys(ORDERS)]

// The build writes the start of every list and the browser sorts the complete data
// later. Recommendations change with time, so both score at the time of the snapshot;
// otherwise the rows already on screen would move.
export function orderPlugins(plugins, sort, { generatedAt } = {}) {
  return sort === 'relevance'
    ? rankPlugins(plugins, { now: Date.parse(generatedAt) || Date.now() })
    : [...plugins].sort(ORDERS[sort] || byStars)
}
