/* 把用户输入解析成可匹配的词：规整文字、识别仓库地址、套同义词、切开连写的中文。 */
import { FILLER_WORDS, SYNONYM_GROUPS } from './search-synonyms.js'

const CJK = '\\u2e80-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff'
// 除 +（c++）外的标点一律视为空格，所以 better-sidebar、better_sidebar 与 better sidebar 等价。
const SEPARATORS = /[\u0000-*,-/:-@[-`{-\u00bf\u2000-\u206f\u3000-\u303f\uff00-\uff0f\uff1a-\uff20]+/g
const SCRIPT_BOUNDARY = new RegExp(`[${CJK}](?=[a-z0-9])|[a-z0-9](?=[${CJK}])`, 'g')
const HAS_CJK = new RegExp(`[${CJK}]`)
const LATIN_START = /[a-z0-9]/

/* 索引与查询共用：小写，标点变空格，中英文相接处补空格。 */
export function normalizeText(value) {
  return String(value ?? '').toLowerCase().replace(SEPARATORS, ' ').replace(SCRIPT_BOUNDARY, '$& ').trim()
}

export function compactText(value) {
  return normalizeText(value).replaceAll(' ', '')
}

// 按词头还是整词匹配由 prefix 决定；中文没有词界，直接按包含匹配。
function needle(word) {
  const prefix = word.endsWith('*')
  const text = normalizeText(prefix ? word.slice(0, -1) : word)
  return { text, latin: LATIN_START.test(text), prefix }
}

const ALIASES = new Map()
let longestAlias = 0
for (const group of SYNONYM_GROUPS) {
  const compiled = { strong: group.words.map(needle), weak: (group.also || []).map(needle) }
  for (const word of group.words) {
    const key = normalizeText(word)
    if (!ALIASES.has(key)) ALIASES.set(key, compiled)
    longestAlias = Math.max(longestAlias, key.length)
  }
}
const FILLERS_ZH = [...FILLER_WORDS.zh].sort((a, b) => b.length - a.length)
const FILLERS_EN = new Set(FILLER_WORDS.en)
const PARTICLES = new Set(['的', '了', '把', '和', '与', '跟'])

function term(text, group) {
  const latin = LATIN_START.test(text)
  const compact = text.replaceAll(' ', '')
  return {
    text,
    latin,
    // 正在输入的英文按词头匹配；名称里还允许少打连字符（bettersidebar）。
    typed: { text, latin, prefix: true },
    compact: latin && compact.length > 2 ? compact : '',
    strong: group ? group.strong.filter(item => item.text !== text) : [],
    weak: group ? group.weak : [],
  }
}

/* 从左到右取最长的已知词；其余中文连成一段，英文按用户写的整块保留。 */
export function parseTerms(query) {
  const tokens = String(query ?? '').normalize('NFKC').trim().split(/\s+/).map(normalizeText).filter(Boolean)
  const text = tokens.join(' ')
  const edges = new Set([0])
  for (let i = 0, at = 0; i < tokens.length; i += 1) { at += tokens[i].length; edges.add(at); edges.add(at + 1); at += 1 }

  const terms = []
  let rest = ''
  const flush = () => {
    // 夹在词之间的单字（“手机上远程”的“上”）没有检索意义。
    if (rest.length > 1) terms.push(term(rest))
    rest = ''
  }
  const aliasAt = at => {
    for (let length = Math.min(longestAlias, text.length - at); length > 1; length -= 1) {
      const candidate = text.slice(at, at + length)
      if (!ALIASES.has(candidate)) continue
      // 英文词必须占满用户输入的整块，dsh-memory-lite 不会被拆出 memory。
      const end = at + length
      if (LATIN_START.test(candidate) && !HAS_CJK.test(candidate) && !((edges.has(at) || HAS_CJK.test(text[at - 2] || '')) && (edges.has(end) || HAS_CJK.test(text[end + 1] || '')))) continue
      if (LATIN_START.test(candidate[length - 1]) && LATIN_START.test(text[end] || '')) continue
      return candidate
    }
    return ''
  }
  for (let at = 0; at < text.length;) {
    if (text[at] === ' ') { flush(); at += 1; continue }
    const alias = aliasAt(at)
    if (alias) { flush(); terms.push(term(alias, ALIASES.get(alias))); at += alias.length; continue }
    if (!HAS_CJK.test(text[at])) {
      flush()
      let end = at
      while (end < text.length && !HAS_CJK.test(text[end]) && !(text[end] === ' ' && (edges.has(end) || HAS_CJK.test(text[end + 1] || '')))) end += 1
      const word = text.slice(at, end)
      if (!FILLERS_EN.has(word)) terms.push(term(word))
      at = end
      continue
    }
    const filler = FILLERS_ZH.find(word => text.startsWith(word, at))
    if (filler) { flush(); at += filler.length; continue }
    if (PARTICLES.has(text[at]) && rest.length !== 1) { flush(); at += 1; continue }
    rest += text[at]
    at += 1
  }
  flush()
  const unique = terms.filter((item, index) => terms.findIndex(other => other.text === item.text) === index)
  // 整句都是虚词（例如只搜“插件”）时，按原样匹配。
  return unique.length || !text ? unique : [term(text)]
}

/* 放宽匹配时使用：长段中文切成相邻两字，英文短语切成单词。 */
export function splitTerm(item) {
  if (item.strong.length) return [item]
  if (item.latin) {
    const words = item.text.split(' ').filter(word => word.length > 1 && !FILLERS_EN.has(word))
    return words.length > 1 ? words.map(word => term(word, ALIASES.get(word))) : [item]
  }
  if (item.text.length < 3) return [item]
  return Array.from({ length: item.text.length - 1 }, (_, i) => term(item.text.slice(i, i + 2)))
}

const REPOSITORY = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9._-]+?)(?:\.git)?$/i
const GITHUB_PAGES = new Set(['topics', 'search', 'orgs', 'marketplace', 'explore', 'settings', 'trending', 'collections', 'features'])
const COMMIT = /^[0-9a-f]{7,40}$/i

function repository(path, qualifier = '') {
  const match = REPOSITORY.exec(path)
  return match && !GITHUB_PAGES.has(match[1].toLowerCase())
    ? { id: `${match[1]}/${match[2]}`, qualifier: qualifier.replace(/^\/+|\/+$/g, '') }
    : null
}

/*
 * 识别用户粘贴的仓库地址或安装命令。返回 { id, qualifier }、{ owner }、{ packageName } 或 null。
 * explicit 为 false 表示只是形如 owner/repo 的文字，也可能是 ui/ux 这样的普通搜索词。
 */
export function parseReference(input) {
  let text = String(input ?? '').trim().replace(/^\$\s*/, '')
  const command = /^dsh\s+plugin\b.*?\sadd\s+(\S+)/i.exec(text)
  if (command) text = command[1]
  text = text.replace(/^["'<]+|["'>]+$/g, '')
  if (!text || /\s/.test(text)) return null
  const url = /^(?:git\+)?(?:https?:\/\/|ssh:\/\/)?(?:git@)?(?:www\.)?github\.com[/:]([^?#]*)/i.exec(text)
  if (url) {
    const [owner, name, kind, , ...path] = url[1].split('/').filter(Boolean)
    if (!name) return owner && !GITHUB_PAGES.has(owner.toLowerCase()) ? { owner: owner.toLowerCase(), explicit: true } : null
    const found = repository(`${owner}/${name}`, kind === 'tree' || kind === 'blob' ? path.join('/') : '')
    return found && { ...found, explicit: true }
  }
  const page = /^(?:https?:\/\/)?plugin\.dshdesk\.com\/plugins\/([^/?#]+\/[^/?#]+)\/?([^?#]*)/i.exec(text)
  if (page) {
    const found = repository(page[1], page[2])
    return found && { ...found, explicit: true }
  }
  const npm = /^(?:https?:\/\/)?(?:www\.)?npmjs\.com\/package\/((?:@[^/?#]+\/)?[^/?#@]+)/i.exec(text)
  if (npm) return { packageName: npm[1].toLowerCase(), explicit: true }
  const [, prefix, path, fragment = ''] = /^(github:)?([^#]+)(?:#(.*))?$/i.exec(text) || []
  // # 后可能是提交号、&path: 子目录，也可能是条目自带的子插件名。
  const qualifier = /(?:^|&)path:([^&]+)/i.exec(fragment)?.[1] ?? (COMMIT.test(fragment) || fragment.includes('&') ? '' : fragment)
  const found = path && repository(path, qualifier)
  if (found) return { ...found, explicit: Boolean(prefix || command) }
  if (command) return { packageName: text.replace(/(.)@.*$/, '$1').toLowerCase(), explicit: true }
  return null
}

/* 限定上限的编辑距离，相邻字母写反算一次。超过上限返回 limit + 1。 */
export function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous2 = []
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1]
      let cost = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (same ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, previous2[j - 2] + 1)
      current.push(cost)
      if (cost < best) best = cost
    }
    if (best > limit) return limit + 1
    previous2 = previous
    previous = current
  }
  return previous[b.length]
}
