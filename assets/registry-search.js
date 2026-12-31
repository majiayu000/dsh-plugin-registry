import { blendSearchQuality, compareByRankingScore, computeRankingScore } from './registry-ranking.js'
import { compactText, editDistance, normalizeText, parseReference, parseTerms, splitTerm } from './search-query.js'

/*
 * 每条索引只存一个规整后的字符串，字段按重要性依次排列，ends 记录各段结尾的空格，
 * 它同时是下一段的开头，英文词头匹配靠它判断。
 * 这样“有没有出现”只需一次 indexOf，命中后再看落在哪一段给分。
 */
const FIELD_WEIGHTS = [40, 10, 8, 30, 8]
const CORE_NAME_BONUS = 20
const SATURATION = 15
const PHRASE_BONUS = 0.25
// 完全匹配少于一屏时补相近结果；至少要命中查询信息量的四成。
const ENOUGH_RESULTS = 20
const SIMILAR_LIMIT = 40
const SIMILAR_COVERAGE = 0.4

// dsh- 之类的前缀几乎人人都有，去掉后剩下的才是插件自己的名字。
function coreName(name) {
  return name.replace(/^(?:dsh|deepseek harness|harness)(?: plugin)?(?= )/, '').trim() || name
}

// EasyRewrite 这类写法按大小写拆开，英文整词匹配才认得出 rewrite。
function splitCamelCase(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
}

/* 简介和插件自身字段之外的可搜索文字：分类名、语言。profile 几乎全是 web，写进去会让 web 命中全部条目。 */
export function searchContext(plugin, categories = {}) {
  const category = Object.values(categories[plugin.category] || {}).join(' ') || plugin.category || ''
  return category + ' ' + (plugin.language || '') + ' ' + (plugin.profile && plugin.profile !== 'web' ? plugin.profile : '')
}

export function createPluginSearchIndex(plugins, contextText) {
  // 话题和分类高度重复，规整一次即可复用。
  const known = new Map()
  const reuse = function (value) {
    let text = known.get(value)
    if (text === undefined) known.set(value, text = normalizeText(value))
    return text
  }
  return plugins.map(function (plugin) {
    const id = String(plugin.id || '')
    const slash = id.indexOf('/')
    const display = String(plugin.name || id.slice(slash + 1))
    const name = normalizeText(display)
    const core = coreName(name)
    const names = new Set([core, name])
    if (/[a-z][A-Z]/.test(display)) names.add(normalizeText(splitCamelCase(display)))
    const identities = new Set([name])
    for (const other of [id.slice(slash + 1), String(plugin.packageName || '').replace(/^@[^/]+\//, '')]) {
      if (other && other.toLowerCase() !== display.toLowerCase()) identities.add(normalizeText(other))
    }
    for (const identity of identities) names.add(identity)
    // 少打连字符也能找到（bettersidebar），但只能从名字里某个词的开头算起。
    const full = []
    let compact = ''
    for (const identity of identities) {
      const parts = identity.split(' ')
      let suffix = ''
      for (let i = parts.length - 1; i >= 0; i -= 1) { suffix = parts[i] + suffix; compact += ' ' + suffix }
      full.push(suffix)
    }
    const descriptions = plugin.description && typeof plugin.description === 'object' ? Object.values(plugin.description) : [plugin.description]
    const fields = [[...names].join(' \n '), (plugin.topics || []).map(reuse).join(' '), reuse(contextText(plugin)),
      [...new Set(descriptions)].map(normalizeText).join(' \n '), normalizeText(plugin.owner || id.slice(0, Math.max(0, slash)))]
    let text = ' '
    const ends = fields.map(function (field) { text += field + ' \n '; return text.length - 1 })
    return {
      plugin,
      score: computeRankingScore(plugin).score,
      id: id.toLowerCase(),
      core,
      full,
      compact,
      text,
      ends,
    }
  })
}

/* 英文从词头开始匹配；非 prefix 的还要求到词尾，允许复数 s。
   不把前面的空格写进 needle：以空格开头的查找会在每个词上停一次，慢三倍。 */
function indexOfNeedle(text, needle, from) {
  const word = needle.text
  let at = text.indexOf(word, from)
  if (!needle.latin) return at
  while (at !== -1) {
    const end = at + word.length
    if (text[at - 1] === ' ' && (needle.prefix || text[end] === ' ' || (text[end] === 's' && text[end + 1] === ' '))) return at
    at = text.indexOf(word, at + 1)
  }
  return -1
}

function hasCompactName(entry, term) {
  return term.compact !== '' && entry.compact.includes(' ' + term.compact)
}

function hasTerm(entry, term) {
  return indexOfNeedle(entry.text, term.typed, 0) !== -1
    || hasCompactName(entry, term)
    || term.strong.some(function (needle) { return indexOfNeedle(entry.text, needle, 0) !== -1 })
    || term.weak.some(function (needle) { return indexOfNeedle(entry.text, needle, 0) !== -1 })
}

const TYPED = 1, SYNONYM = 0.8, RELATED = 0.25
const fieldHits = [0, 0, 0, 0, 0]

function collectHits(entry, needle, worth) {
  let at = indexOfNeedle(entry.text, needle, 0)
  while (at !== -1) {
    const field = entry.ends.findIndex(function (end) { return at < end })
    if (worth > fieldHits[field]) fieldHits[field] = worth
    at = indexOfNeedle(entry.text, needle, entry.ends[field])
  }
}

/* 单个词的相关度，0–1。各段取同义词里最好的一次命中再相加，逐渐饱和：
   名字、话题、简介都重复同一个词，也不会盖过受欢迎程度。 */
function termRelevance(entry, term) {
  fieldHits.fill(0)
  collectHits(entry, term.typed, TYPED)
  if (hasCompactName(entry, term)) fieldHits[0] = TYPED
  for (const needle of term.strong) collectHits(entry, needle, SYNONYM)
  for (const needle of term.weak) collectHits(entry, needle, RELATED)
  let score = 0
  for (let field = 0; field < fieldHits.length; field += 1) score += fieldHits[field] * FIELD_WEIGHTS[field]
  // 去掉 dsh- 后名字正好就是这个词
  if (entry.core === term.text || entry.full.includes(term.compact)) score += CORE_NAME_BONUS
  else if (term.strong.some(function (needle) { return needle.text === entry.core })) score += CORE_NAME_BONUS * SYNONYM
  return score / (score + SATURATION)
}

function relevance(entry, query) {
  let total = 0
  let named = 0
  for (const term of query.terms) {
    total += termRelevance(entry, term)
    if (fieldHits[0]) named += 1
  }
  const score = total / query.terms.length
  // 多个词都在名字里，或连在一起出现，比散落各处更像用户要找的东西。单个通用词则看是否正好是全名。
  const together = query.terms.length > 1
    ? named === query.terms.length || entry.text.includes(query.phrase)
    : query.generic && entry.full.includes(query.compact)
  return together ? score + PHRASE_BONUS : score
}

// 输入的就是某个插件的全名：无论热度如何都排最前。terminal 这类通用词更可能是在找一类插件，只加分。
function isExactName(entry, query) {
  return query.compact !== '' && !query.generic && entry.full.includes(query.compact)
}

function compareScored(a, b) {
  return b.exact - a.exact || b.score - a.score
    || (b.entry.plugin.stars || 0) - (a.entry.plugin.stars || 0)
    || (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0)
}

function rank(entries, query) {
  return entries.map(function (entry) {
    return { entry, exact: Number(isExactName(entry, query)), score: blendSearchQuality(relevance(entry, query), entry.score) }
  }).sort(compareScored).map(function (row) { return row.entry.plugin })
}

function parseQuery(text) {
  const terms = parseTerms(text)
  return {
    terms,
    phrase: normalizeText(String(text).normalize('NFKC')),
    compact: compactText(String(text).normalize('NFKC')),
    generic: terms.length === 1 && terms[0].strong.length > 0,
  }
}

function defaultTier(plugin) {
  return plugin.trustLevel === 'pending_review' ? 1 : 0
}

export function compareDefaultPluginOrder(a, b) {
  return defaultTier(a) - defaultTier(b)
    || compareByRankingScore(a, b)
    || String(a.id || '').localeCompare(String(b.id || ''))
}

function passesFilters(options) {
  const { category = 'all', source = 'all', manifest = 'all', language = 'all', only } = options
  return function ({ plugin }) {
    return (category === 'all' || plugin.category === category)
      && (!options.curatedOnly || plugin.source === 'curated')
      && (source === 'all' || plugin.source === source)
      && (language === 'all' || plugin.language === language)
      && (!only || only(plugin))
      && (manifest === 'all' || Boolean(plugin.verification && plugin.verification.manifest === manifest))
  }
}

function matchesAll(entry, terms) {
  return terms.every(function (term) { return hasTerm(entry, term) })
}

/* 只返回每个词都命中的条目。 */
export function filterPluginSearchIndex(index, options = {}) {
  const entries = index.filter(passesFilters(options))
  const query = parseQuery(options.query || '')
  if (!query.terms.length) return entries.map(function (entry) { return entry.plugin })
  return rank(entries.filter(function (entry) { return matchesAll(entry, query.terms) }), query)
}

// 仓库地址只认同一仓库；同仓库有多个子插件时，地址里指到的那个排最前。
function findReferenced(index, reference) {
  if (reference.packageName) {
    return index.filter(function ({ plugin }) { return String(plugin.packageName || '').toLowerCase() === reference.packageName })
  }
  if (reference.owner) {
    return index.filter(function ({ plugin }) { return String(plugin.owner || '').toLowerCase() === reference.owner })
      .sort(function (a, b) { return b.score - a.score })
  }
  const repository = reference.id.toLowerCase()
  const child = reference.qualifier.toLowerCase().split('/').pop()
  const pointed = function ({ id }) { return Number(child !== '' && id.split('#')[1]?.split('/').pop() === child) }
  return index.filter(function ({ id }) { return id === repository || id.startsWith(repository + '#') })
    .sort(function (a, b) { return pointed(b) - pointed(a) || b.score - a.score || (a.id < b.id ? -1 : 1) })
}

// 只修正全目录都没有的英文词，用插件名里最接近、出现最多的词替换。
function correctSpelling(index, terms) {
  const wanted = terms.filter(function (term) {
    return term.latin && !term.strong.length && term.compact.length > 3 && !index.some(function (entry) { return hasTerm(entry, term) })
  })
  if (!wanted.length) return ''
  const vocabulary = new Map()
  for (const entry of index) {
    for (const word of new Set([...entry.core.split(' '), entry.core.replaceAll(' ', '')])) vocabulary.set(word, (vocabulary.get(word) || 0) + 1)
  }
  let corrected = false
  const words = terms.map(function (term) {
    if (!wanted.includes(term)) return term.text
    let best = null
    let distance = term.compact.length > 7 ? 2 : 1
    for (const [word, count] of vocabulary) {
      if (word.length < 3) continue
      const found = editDistance(term.compact, word, distance)
      if (found < distance || (found === distance && (!best || count > vocabulary.get(best)))) { best = word; distance = found }
    }
    if (!best) return term.text
    corrected = true
    return best
  })
  return corrected ? words.join(' ') : ''
}

/* 只命中一部分词的条目，按命中的词有多少见、命中得多好来排。
   长词切成小段时按命中的比例算，只沾到常见词的不算相近。 */
function findSimilar(index, passes, query, known) {
  const concepts = query.terms.map(function (term) { return { parts: splitTerm(term), count: 0 } })
  const hits = []
  for (const entry of index) {
    let matched = null
    concepts.forEach(function (concept, i) {
      const parts = concept.parts.filter(function (part) { return hasTerm(entry, part) })
      if (!parts.length) return
      concept.count += 1
      if (!matched) matched = []
      matched.push({ i, parts })
    })
    if (matched) hits.push({ entry, matched })
  }
  const rarity = concepts.map(function (concept) { return concept.count ? Math.log(1 + index.length / concept.count) : 0 })
  const possible = rarity.reduce(function (sum, value) { return sum + value }, 0)
  const rows = []
  for (const { entry, matched } of hits) {
    if (known.has(entry.plugin) || !passes(entry)) continue
    let covered = 0, score = 0
    for (const { i, parts } of matched) {
      const share = parts.length / concepts[i].parts.length
      covered += rarity[i] * share
      score += rarity[i] * share * parts.reduce(function (sum, part) { return sum + termRelevance(entry, part) }, 0) / parts.length
    }
    if (covered >= possible * SIMILAR_COVERAGE) rows.push({ entry, exact: 0, score: blendSearchQuality(score, entry.score) })
  }
  return rows.sort(compareScored).slice(0, SIMILAR_LIMIT).map(function (row) { return row.entry.plugin })
}

/*
 * 页面用的搜索入口。match 说明结果是怎么来的：
 *   all        每个词都命中（被筛选条件挡住时 plugins 为空，match 仍是 all）
 *   repository 输入是仓库地址或安装命令，结果就是它指向的条目
 *   corrected  原词查不到，按 corrected 里的拼写重新查的
 *   similar    没有完全匹配，只命中了一部分词
 *   none       什么都没有
 * plugins 的前 exact 个是完全匹配，之后是相近结果；完全匹配足够多时不附相近结果。
 * options.hide 命中的条目不进结果，完全匹配里被它挡掉的数目记在 hidden；直接粘贴地址时不隐藏。
 * unlisted 是输入里明确指向、但目录没有收录的仓库。
 */
export function searchPlugins(index, options = {}) {
  const passes = passesFilters(options)
  const hide = options.hide || function () { return false }
  const text = String(options.query || '').trim()
  const reference = parseReference(text)
  let unlisted = null
  if (reference) {
    const found = findReferenced(index, reference)
    if (found.length) {
      const plugins = found.filter(passes).map(function (entry) { return entry.plugin })
      return { match: 'repository', plugins, exact: plugins.length, hidden: 0, unlisted }
    }
    unlisted = reference.id || null
  }
  // 查不到地址时退回仓库名，可能是改名或换了作者。
  const renamed = Boolean(reference?.explicit)
  const words = renamed ? reference.id?.split('/')[1] || reference.packageName || reference.owner : text
  const query = parseQuery(words)
  let match = 'all'
  let corrected
  let matched = filterPluginSearchIndex(index, { ...options, query: words })
  if (text && !matched.length) {
    // 目录里有、只是被筛选条件挡住：如实返回空，由页面提示放宽筛选。
    if (!renamed && index.some(function (entry) { return matchesAll(entry, query.terms) })) return { match, plugins: [], exact: 0, hidden: 0, unlisted: null }
    corrected = correctSpelling(index, query.terms)
    matched = corrected ? filterPluginSearchIndex(index, { ...options, query: corrected }) : []
    if (matched.length) match = 'corrected'
  }
  const shown = matched.filter(function (plugin) { return !hide(plugin) })
  const hidden = matched.length - shown.length
  if (match === 'corrected') return { match, corrected, plugins: shown, exact: shown.length, hidden, unlisted }

  // 输入的就是某个插件的名字时已经找到了，不再附相近结果。
  const named = !query.generic && index.some(function (entry) { return query.compact === entry.full[0] || query.compact === entry.core.replaceAll(' ', '') })
  const similar = text && !named && matched.length < ENOUGH_RESULTS
    ? findSimilar(index, function (entry) { return passes(entry) && !hide(entry.plugin) }, query, new Set(matched)) : []
  const plugins = shown.concat(similar)
  if (renamed || (!shown.length && similar.length)) match = plugins.length ? 'similar' : 'none'
  else if (text && !matched.length) match = 'none'
  return { match, plugins, exact: match === 'similar' ? 0 : shown.length, hidden, unlisted: match === 'all' ? null : unlisted }
}
