/*
 * Labels and markup for one plugin, shared by the browser and by
 * scripts/prerender-pages.mjs so that both always produce the same content.
 * Prerendered markup is Chinese; its data-en attributes carry the registry's
 * own words in English for assets/i18n.js.
 */
import { pluginRoute } from './plugin-route.js'
import { staleSince, versionPill } from './plugin-notices.js'

const STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z"/></svg>'
const FORK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2c0 3 2 4 6 4s6-1 6-4V7M12 13v4"/></svg>'
const NEW_LISTING_DAYS = 14

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

export function fmtNumber(value) {
  const number = Number(value) || 0
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`
  if (number >= 1_000) return `${(number / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return String(number)
}

export function manifestShapeValidated(plugin) {
  return plugin?.verification?.manifest === 'shape_validated'
}

export function pendingReview(plugin) {
  return plugin?.trustLevel === 'pending_review'
}

/** A label in both languages; the functions below pick or combine them. */
const both = (zh, en) => ({ zh, en })
const pick = (label, english) => english ? label.en : label.zh

const DESCRIPTION_MISSING = both('作者未提供简介；安装前请先查看 GitHub 源码。', 'No description provided. Review the GitHub source before installing.')
const DESCRIPTION_PENDING = both('GitHub 已发现该仓库，但它还没有可识别的插件安装入口。', 'GitHub found this repository, but it has no recognizable plugin install entry yet.')

function descriptionLabel(plugin) {
  const { zh, en } = plugin.description || {}
  if (zh || en) return both(zh || en, en || zh)
  return pendingReview(plugin) ? DESCRIPTION_PENDING : DESCRIPTION_MISSING
}

/** What the author wrote, or ''. */
export function authorDescription(plugin, english) {
  const { zh, en } = plugin.description || {}
  return (english ? en || zh : zh || en) || ''
}

function categoryLabel(categories, key) {
  if (!key) return both('分类待确认', 'Category pending')
  const { zh, en } = categories?.[key] || {}
  return both(zh || en || key, en || zh || key)
}

function sourceNames(plugin) {
  if (plugin.recommendationSource === 'x') return both('X 推荐', 'X recommendation')
  if (plugin.source === 'curated') return both('社区目录', 'Community catalog')
  if (pendingReview(plugin)) return both('GitHub 候选', 'GitHub candidate')
  return both('GitHub 自动发现', 'GitHub discovery')
}

function manifestLabels(plugin) {
  if (manifestShapeValidated(plugin)) return both('Manifest 格式检查通过', 'Manifest format checked')
  if (pendingReview(plugin)) return both('缺少有效 dsh.bundle', 'Valid dsh.bundle missing')
  return both('Manifest 未检查', 'Manifest not checked')
}

/** What the page shows: the author's words or a note that there are none. */
export const pluginDescription = (plugin, english) => pick(descriptionLabel(plugin), english)
export const categoryName = (categories, key, english) => pick(categoryLabel(categories, key), english)
export const sourceName = (plugin, english) => pick(sourceNames(plugin), english)
export const manifestLabel = (plugin, english) => pick(manifestLabels(plugin), english)

export function installActionLabel(plugin, english) {
  return manifestShapeValidated(plugin) ? (english ? 'Install steps' : '安装步骤') : (english ? 'View install method' : '查看安装方式')
}

/** GitHub counts stars per repository, so a plugin in a subdirectory shows those of the whole project. */
export function starsLabel(plugin, english) {
  if (!String(plugin.id).includes('#') && !/\/tree\//.test(plugin.url || '')) return 'Stars'
  return english ? 'Repo Stars' : '仓库 Stars'
}

/**
 * GitHub serves avatars at 460 px unless asked; 120 px covers the largest one here on a 2x screen.
 * u= only busts caches. The browse files leave it out, so keeping it would download the picture twice.
 */
export function avatarUrl(icon) {
  let url
  try { url = new URL(icon) } catch { return '' }
  if (url.hostname === 'avatars.githubusercontent.com') {
    url.searchParams.delete('u')
    url.searchParams.set('s', '120')
  }
  return url.href
}

/** The image stays transparent until settleAvatars() has seen it load; the letter shows meanwhile. */
export function avatarMarkup(plugin, { large = false } = {}) {
  const source = plugin.icon ? avatarUrl(plugin.icon) : ''
  const image = source
    ? `<img src="${escapeHtml(source)}" alt=""${large ? '' : ' loading="lazy"'} decoding="async" referrerpolicy="no-referrer">`
    : ''
  return `<span class="pavatar${plugin.source === 'curated' ? '' : ' alt'}${large ? ' lg' : ''}" aria-hidden="true"><span class="pavatar-fallback">${escapeHtml(String(plugin.name || '').charAt(0).toUpperCase())}</span>${image}</span>`
}

/** Attributes, the closing bracket and the text of an element that shows one of the registry's own labels. */
function labelled(label, { english, prerendered }, before = '') {
  const alternative = prerendered && label.en !== label.zh ? ` data-en="${escapeHtml(label.en)}"` : ''
  return `${alternative}>${before}${escapeHtml(pick(label, english))}`
}

/** A pill whose explanation opens on hover, keyboard focus and tap (assets/plugins.js). */
function explainedPill(kind, tone, label, tip, options) {
  const id = `tip-${kind}-${options.index ?? 'plugin'}`
  return `<button class="term pill-term" type="button" aria-describedby="${id}"><span class="pill ${tone}"${labelled(label, options)}</span><span class="term-tip" role="tooltip" id="${id}"${labelled(tip, options)}</span></button>`
}

/** When the registry listed the plugin: the reviewed date, or the first sync that saw it. */
export function listedAt(plugin) {
  return plugin.addedAt || plugin.firstSeenAt || null
}

function recentlyAdded(plugin, now) {
  const added = Date.parse(listedAt(plugin))
  return Number.isFinite(added) && now - added < NEW_LISTING_DAYS * 86_400_000
}

export function pluginPills(plugin, options) {
  const { harnessVersion = '', now = Date.now() } = options
  const pills = []
  if (plugin.special) pills.push(`<span class="pill pill-special"${labelled(both('特别收录', 'Special listing'), options)}</span>`)
  if (pendingReview(plugin)) {
    pills.push(`<span class="pill pill-source"${labelled(both(`来源：${sourceName(plugin)}`, `Source: ${sourceName(plugin, true)}`), options)}</span>`)
    pills.push(`<span class="pill pill-pending"${labelled(manifestLabels(plugin), options)}</span>`)
    return pills.join('')
  }
  if (plugin.origin === 'issue') pills.push(`<span class="pill pill-rank"${labelled(both('Issue 收录', 'Issue submitted'), options)}</span>`)
  if (recentlyAdded(plugin, now)) pills.push(`<span class="pill pill-new"${labelled(both('新收录', 'New listing'), options)}</span>`)
  const version = versionPill(plugin, { harnessVersion })
  if (version) {
    const english = versionPill(plugin, { harnessVersion, english: true })
    pills.push(explainedPill('version', version.tone === 'warn' ? 'pill-incompatible' : 'pill-version', both(version.text, english.text), both(version.tip, english.tip), options))
  }
  const stale = staleSince(plugin, now)
  if (stale) {
    pills.push(explainedPill('stale', 'pill-stale', both('超过 90 天未更新', 'No update for 90+ days'), both(
      `仓库最近一次推送或发版是在 ${stale}。不一定不能用，安装前可以先看看仓库。`,
      `The last push or release in this repository was on ${stale}. It may still work; look at the repository before installing.`,
    ), options))
  }
  pills.push(`<span class="pill pill-source"${labelled(both(`来源：${sourceName(plugin)}`, `Source: ${sourceName(plugin, true)}`), options)}</span>`)
  return pills.join('')
}

function pluginSignals(plugin, options) {
  const signals = (plugin.topics || []).filter(topic => !/^(dsh-plugin|deepseek-harness|dsh)$/i.test(topic)).slice(0, 2).map(topic => `#${topic}`)
  if (plugin.packageName) signals.push(plugin.packageName)
  if (plugin.profile && plugin.profile !== 'web') signals.push(plugin.profile)
  if (plugin.license) signals.push(plugin.license)
  if (plugin.latestRelease?.tag) signals.push(plugin.latestRelease.tag)
  const pushed = Date.parse(plugin.pushedAt)
  const updated = Number.isFinite(pushed) ? new Date(pushed).toISOString().slice(0, 10) : ''
  return signals.map(signal => `<span class="prow-topic">${escapeHtml(signal)}</span>`).join('')
    + (updated ? `<span class="prow-updated"${labelled(both(`更新于 ${updated}`, `Updated ${updated}`), options)}</span>` : '')
}

function rowAction(plugin, options) {
  if (pendingReview(plugin)) {
    return `<a class="btn btn-sm btn-repository" href="${escapeHtml(plugin.url)}" target="_blank" rel="noopener"${labelled(both('查看仓库', 'View repository'), options)}</a>`
  }
  const label = both(installActionLabel(plugin, false), installActionLabel(plugin, true))
  return `<button class="btn btn-sm" type="button" data-install-plugin="${escapeHtml(plugin.id)}"${labelled(label, options)}</button>`
}

/** One list row. Options: english, categories, harnessVersion, now, and prerendered for static HTML. */
export function pluginRowMarkup(plugin, index, options = {}) {
  const pending = pendingReview(plugin)
  const href = escapeHtml(pending ? plugin.url : pluginRoute(plugin))
  const target = pending ? ' target="_blank" rel="noopener"' : ''
  return `<div class="prow${pending ? ' prow-pending' : ''}" role="listitem"${options.prerendered ? ' data-prerendered-row' : ''}>`
    + `<span class="prow-idx">${String(index + 1).padStart(3, '0')}</span>`
    + `<span class="prow-av">${avatarMarkup(plugin)}</span>`
    + '<div class="prow-main">'
    + `<div class="prow-name" data-dyn><a href="${href}"${target}>${escapeHtml(plugin.name)}</a>${pluginPills(plugin, { ...options, index })}</div>`
    + `<div class="prow-desc" data-dyn${labelled(descriptionLabel(plugin), options)}</div>`
    + `<div class="prow-signals" data-dyn>${pluginSignals(plugin, options)}</div>`
    + '</div>'
    + `<div class="prow-meta"${labelled(categoryLabel(options.categories, plugin.category), options, `<b data-dyn>@${escapeHtml(plugin.owner)}</b><br>`)}</div>`
    + `<div class="prow-stars">${STAR}<b>${fmtNumber(plugin.stars)}</b><small${labelled(both(starsLabel(plugin), starsLabel(plugin, true)), options)}</small></div>`
    + `<div class="prow-forks">${plugin.forks == null ? '<b>—</b>' : `${FORK}<b>${fmtNumber(plugin.forks)}</b>`}<small>Forks</small></div>`
    + `<div class="prow-act">${rowAction(plugin, options)}</div>`
    + '</div>'
}
