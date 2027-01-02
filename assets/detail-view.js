/*
 * Everything on a plugin page that depends on the plugin, as element ID → content.
 * scripts/prerender-pages.mjs writes it into the HTML and assets/page-detail.js
 * applies it in the browser, so a prerendered page has nothing left to change.
 */
import { pluginRoute } from './plugin-route.js'
import { dshSupport, dshSupportText, installNotices, readableRange, verifiedCommit } from './plugin-notices.js'
import { desktopInstallNote } from './install-guide.js'
import {
  avatarMarkup, categoryName, escapeHtml, fmtNumber, installActionLabel, listedAt, manifestLabel,
  manifestShapeValidated, pendingReview, pluginDescription, pluginPills, sourceName, starsLabel,
} from './plugin-markup.js'

/** Names repeat across authors, so the author belongs in every title. */
export function detailTitle(plugin, english = false) {
  return english
    ? `${plugin.name} (@${plugin.owner}) — DeepSeek Harness plugin`
    : `${plugin.name}（@${plugin.owner}）— DeepSeek Harness 插件`
}

/** The line under the install command, before and after it was copied. */
export function installCopyNote(plugin, { english = false, copied = false } = {}) {
  if (plugin.profile === 'desktop') return desktopInstallNote(copied, english)
  if (copied) {
    return english
      ? 'Command copied. The plugin is not installed yet. Paste and run it in your terminal.'
      : '命令已复制，插件尚未安装。请粘贴到终端并执行。'
  }
  return english
    ? 'Copying does not install the plugin; run the command in a terminal. For the desktop app or the full steps, open the install steps.'
    : '复制命令不会安装插件，要在终端里执行。桌面版用户和第一次安装的人，请看「安装步骤」。'
}

export function noticesMarkup(notices) {
  return notices.map(notice => `<li class="notice notice-${notice.tone}">${escapeHtml(notice.text)}</li>`).join('')
}

function patchLabel(plugin, english) {
  const state = plugin.verification?.patch
  if (state === 'exists') return english ? 'File confirmed' : '文件已确认'
  if (state === 'missing') return english ? 'File not found' : '未找到文件'
  return english ? 'Not checked' : '未检查'
}

function manifestDecision(plugin, english) {
  if (!manifestShapeValidated(plugin)) {
    return english
      ? 'The registry has not checked this repository manifest; confirm its installation instructions in the repository.'
      : '本站没有检查这个仓库的 Manifest，请先在仓库中确认安装说明。'
  }
  if (plugin.verification?.patch === 'exists') {
    return english
      ? 'The manifest matched dsh.bundle and its referenced patch file existed at synchronization time.'
      : '同步时，Manifest 符合 dsh.bundle 格式，且引用的 Patch 文件真实存在。'
  }
  return english
    ? 'The manifest matched dsh.bundle, but the referenced patch file was not confirmed.'
    : 'Manifest 符合 dsh.bundle 格式，但引用的 Patch 文件尚未确认。'
}

function dateField(value, fallback, title) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return { text: fallback }
  return { text: value.slice(0, 10), attributes: { datetime: value, ...(title ? { title } : {}) } }
}

function relatedMarkup(related) {
  return related.map(candidate => {
    const target = pendingReview(candidate)
      ? `href="${escapeHtml(candidate.url)}" target="_blank" rel="noopener"`
      : `href="${escapeHtml(pluginRoute(candidate))}"`
    return `<a class="related-item" ${target}><span><b>${escapeHtml(candidate.name)}</b><small>@${escapeHtml(candidate.owner)}</small></span><strong>${fmtNumber(candidate.stars)} ★</strong></a>`
  }).join('')
}

/** Topics lead to the directory search. The address resolves against <base>; to a crawler every search is the homepage. */
function topicsMarkup(topics, fallback) {
  if (!topics?.length) return `<span>${escapeHtml(fallback)}</span>`
  return topics.map(topic => `<a class="topic-chip" href="?q=${escapeHtml(encodeURIComponent(topic))}" rel="nofollow">${escapeHtml(topic)}</a>`).join('')
}

/** Fields: { text | html, attributes, hidden } per element ID. */
export function detailFields({ plugin, related, categories, harness }, { english = false, now = Date.now() } = {}) {
  const missing = english ? 'Not provided' : '未提供'
  const checked = manifestShapeValidated(plugin)
  const pending = pendingReview(plugin)
  const harnessVersion = harness?.version || ''
  const description = pluginDescription(plugin, english)
  const commit = verifiedCommit(plugin)
  const commitLink = {
    text: commit.slice(0, 7),
    attributes: commit ? { href: `https://github.com/${String(plugin.id).split('#')[0]}/commit/${commit}` } : {},
  }
  const manifest = checked
    ? (english ? 'Format checked' : '格式检查通过')
    : pending ? manifestLabel(plugin, english) : (english ? 'Not checked' : '未检查')
  const patch = patchLabel(plugin, english)
  const untested = english ? 'Not performed' : '未执行'
  const notices = pending ? [] : installNotices(plugin, { english, harnessVersion })
  const siblings = Array.isArray(related) ? related : []
  const range = readableRange(plugin.dshRange, { english, limit: 90 })
  return {
    'avatar-slot': { html: avatarMarkup(plugin, { large: true }) },
    'plugin-name': { text: plugin.name },
    'source-pill': { html: pluginPills(plugin, { english, harnessVersion, now }) },
    'plugin-owner': { text: `@${plugin.owner}` },
    'plugin-desc': { text: description },
    'repo-button': { attributes: { href: plugin.url, class: checked ? 'btn' : 'btn btn-primary' } },
    'install-btn': { text: installActionLabel(plugin, english), attributes: { class: checked ? 'btn btn-primary' : 'btn' }, hidden: pending },
    'evidence-dsh': { text: dshSupportText(plugin, { english, harnessVersion }), attributes: { class: dshSupport(plugin) === 'incompatible' ? 'is-warn' : '' } },
    'evidence-source': { text: sourceName(plugin, english) },
    'evidence-manifest': { text: manifest },
    'evidence-patch': { text: patch },
    'commit-cell': { hidden: !commit },
    'evidence-commit': commitLink,
    'evidence-installation': { text: untested },
    'install-box': { hidden: pending },
    'install-command': { text: plugin.install || '' },
    'install-notices': { html: noticesMarkup(notices), hidden: !notices.length },
    'install-copy-status': { text: installCopyNote(plugin, { english }), hidden: pending },
    'manifest-decision': { text: manifestDecision(plugin, english) },
    'evidence-title': { text: checked ? manifestLabel(plugin, english) : (english ? 'Source recorded as community catalog' : '来源记录为社区目录') },
    'evidence-copy': { text: checked
      ? (english ? 'At sync time, the plugin’s package.json matched the dsh.bundle format and the patch-file check is shown separately. The registry did not run the plugin, test installation, or audit security.' : '同步时，插件目录的 package.json 符合 dsh.bundle 格式，Patch 文件检查结果单独展示；本站没有运行插件、测试安装或审计安全性。')
      : (english ? 'The entry was synchronized from a public community catalog. The registry did not check its manifest, run the plugin, test installation, or audit security.' : '该条目同步自公开社区目录；本站没有检查 Manifest、运行插件、测试安装或审计安全性。') },
    'topic-list': { html: topicsMarkup(plugin.topics, missing) },
    'related-section': { hidden: !siblings.length },
    'related-list': { html: relatedMarkup(siblings) },
    'stars-label': { text: starsLabel(plugin, english) },
    'plugin-stars': { text: Number(plugin.stars || 0).toLocaleString('en-US') },
    'plugin-forks': { text: plugin.forks == null ? '—' : Number(plugin.forks).toLocaleString('en-US') },
    maintainer: { text: `@${plugin.owner}` },
    category: { text: categoryName(categories, plugin.category, english) },
    'dsh-range': { text: range || (english ? 'Unknown' : '未知') },
    'package-status': { text: plugin.packageName || missing },
    'profile-status': { text: plugin.profile || 'web' },
    'language-status': { text: String(plugin.language || '').trim() || missing },
    'license-status': { text: plugin.license || missing },
    'release-status': { text: plugin.latestRelease?.tag || missing },
    'updated-status': dateField(plugin.pushedAt, missing, english ? 'Last push to the GitHub repository' : 'GitHub 仓库最后推送时间'),
    'added-status': dateField(listedAt(plugin), missing),
    source: { text: sourceName(plugin, english) },
    'manifest-status': { text: manifest },
    'patch-status': { text: patch },
    'commit-row': { hidden: !commit },
    'commit-link': commitLink,
    'installation-test-status': { text: untested },
    'repo-link': { attributes: { href: plugin.url } },
  }
}

/** Write fields into the page. Unchanged elements are left alone so that nothing repaints or reloads. */
export function applyDetailFields(document, fields) {
  for (const [id, field] of Object.entries(fields)) {
    const element = document.getElementById(id)
    if (!element) continue
    if (field.text !== undefined && element.textContent !== field.text) element.textContent = field.text
    if (field.html !== undefined) {
      const wanted = document.createElement('template')
      wanted.innerHTML = field.html
      if (wanted.innerHTML !== element.innerHTML) element.replaceChildren(wanted.content)
    }
    for (const [name, value] of Object.entries(field.attributes || {})) {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
    if (field.hidden !== undefined && element.hidden !== field.hidden) element.hidden = field.hidden
  }
}
