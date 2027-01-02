import { blendSearchQuality as blend, computeRankingScore } from '../../assets/registry-ranking.js'

/*
 * The literal substring search the site used when these experiments were
 * measured, kept verbatim. The D1 SQL and the in-memory index reproduce these
 * rules, so they are compared with this copy and not with the live search in
 * assets/registry-search.js, which has since gained synonyms and segmentation.
 */
const LITERAL_BLEND = { qualityFloor: 0.6, qualityWeight: 0.4 }

export function blendSearchQuality(relevance, score) {
  return blend(relevance, score, { search: LITERAL_BLEND, scoreCeiling: 1.85 })
}

export function createPluginSearchIndex(plugins, searchableText) {
  return plugins.map(function (plugin) {
    return {
      plugin,
      score: computeRankingScore(plugin).score,
      text: (String(searchableText(plugin)) + ' ' + String(plugin.name || '')).toLowerCase(),
      id: String(plugin.id || '').toLowerCase(),
      name: String(plugin.name || '').toLowerCase(),
      owner: String(plugin.owner || '').toLowerCase(),
      description: Object.values(plugin.description || {}).join(' ').toLowerCase(),
      topics: (plugin.topics || []).join(' ').toLowerCase(),
    }
  })
}

export function relevanceScore(entry, terms) {
  return terms.reduce(function (score, term) {
    if (entry.id === term || entry.name === term) return score + 120
    if (entry.name.startsWith(term)) score += 70
    else if (entry.name.includes(term)) score += 45
    if (entry.id.startsWith(term)) score += 35
    else if (entry.id.includes(term)) score += 24
    if (entry.topics.split(/\s+/).includes(term)) score += 20
    else if (entry.topics.includes(term)) score += 12
    if (entry.owner.includes(term)) score += 10
    if (entry.description.includes(term)) score += 8
    return score
  }, 0)
}

export function filterPluginSearchIndex(index, options = {}) {
  const category = options.category || 'all'
  const query = String(options.query || '').trim().toLowerCase()
  const queryTerms = query.split(/\s+/).filter(Boolean)
  const curatedOnly = Boolean(options.curatedOnly)
  const source = options.source || 'all'
  const manifest = options.manifest || 'all'

  return index.filter(function (entry) {
    const plugin = entry.plugin
    if (category !== 'all' && plugin.category !== category) return false
    if (curatedOnly && plugin.source !== 'curated') return false
    if (source !== 'all' && plugin.source !== source) return false
    if (manifest !== 'all' && (!plugin.verification || plugin.verification.manifest !== manifest)) return false
    return !queryTerms.length || queryTerms.every(function (term) { return entry.text.includes(term) })
  }).sort(function (a, b) {
    if (!queryTerms.length) return 0
    return blendSearchQuality(relevanceScore(b, queryTerms), b.score) - blendSearchQuality(relevanceScore(a, queryTerms), a.score)
      || (b.plugin.stars || 0) - (a.plugin.stars || 0)
      || a.plugin.id.localeCompare(b.plugin.id)
  }).map(function (entry) {
    return entry.plugin
  })
}
