/*
 * Short notices about one plugin: which DSH versions it supports, the state of
 * its npm package, and what its install command really fetches. Pure functions,
 * shared by the browser and by scripts/prerender-pages.mjs. A field that the
 * registry does not have yet never produces a claim.
 */
import { githubSpecIsPinned, parseInstallCommand } from './install-command.js'

const STALE_DAYS = 90
const PILL_RANGE_LENGTH = 20
const COMMIT_SHA = /^[0-9a-f]{40}$/

/** The commit the registry read when it checked the plugin, or ''. */
export function verifiedCommit(plugin) {
  return typeof plugin?.verifiedCommit === 'string' && COMMIT_SHA.test(plugin.verifiedCommit) ? plugin.verifiedCommit : ''
}

/** A declared SemVer range for reading: "<0.3.0-0" only adds that 0.3.0 pre-releases are excluded too. */
export function readableRange(range, { english = false, limit = Infinity } = {}) {
  const text = String(range || '').trim()
    .replace(/>=\s*/g, '≥')
    .replace(/<=\s*/g, '≤')
    .replace(/(<\s*\d+\.\d+\.\d+)-0(?=\s|\||$)/g, '$1')
    .replace(/\s*\|\|\s*/g, english ? ' or ' : ' 或 ')
  return text.length > limit ? text.slice(0, limit).trimEnd() + '…' : text
}

/** 'incompatible' and 'compatible' compare with the current DSH release; 'declared' has a range but no comparison. */
export function dshSupport(plugin) {
  if (typeof plugin?.dshRange !== 'string' || !plugin.dshRange.trim()) return 'unknown'
  if (plugin.dshCompatible === false) return 'incompatible'
  return plugin.dshCompatible === true ? 'compatible' : 'declared'
}

/** One line for the "supported DSH" cells. */
export function dshSupportText(plugin, { english = false, harnessVersion = '' } = {}) {
  const support = dshSupport(plugin)
  if (support === 'unknown') return english ? 'Unknown' : '未知'
  if (support === 'declared') return readableRange(plugin.dshRange, { english, limit: 48 })
  const current = harnessVersion || (english ? 'the current version' : '当前版本')
  if (support === 'compatible') return english ? `Supports ${current}` : `支持 ${current}`
  return english ? `Does not support ${current}` : `不支持 ${current}`
}

function currentVersion(harnessVersion, english) {
  if (english) return harnessVersion ? `the current version ${harnessVersion}` : 'the current version'
  return harnessVersion ? `当前版本 ${harnessVersion}` : '当前版本'
}

function versionNotice(plugin, { english, harnessVersion }) {
  const support = dshSupport(plugin)
  if (support === 'compatible') return null
  if (support === 'unknown') {
    return { kind: 'version', tone: 'info', text: english
      ? 'The registry has no DSH version information for this plugin. Check its README before installing.'
      : '本站没有这个插件的 DSH 版本信息，安装前请看仓库说明。' }
  }
  const range = readableRange(plugin.dshRange, { english, limit: 120 })
  if (support === 'declared') {
    return { kind: 'version', tone: 'info', text: english
      ? `The author declares support for DSH ${range}.`
      : `作者声明支持 DSH ${range}。` }
  }
  return { kind: 'version', tone: 'warn', text: english
    ? `The author declares support for DSH ${range}, which does not include ${currentVersion(harnessVersion, true)}. DSH refuses to install it by default.`
    : `作者声明支持 DSH ${range}，不包含${currentVersion(harnessVersion, false)}。DSH 默认会拒绝安装。` }
}

function npmNotice(plugin, { english }) {
  if (plugin.npm?.status === 'missing') {
    const texts = {
      package: ['npm 上已经没有这个包，执行命令会失败。',
        'This package is not on npm any more, so the command will fail.'],
      version: ['npm 上有这个包，但没有这条命令要装的版本，执行会失败。请到仓库里看现在该用哪个版本。',
        'npm has this package but not the version this command installs, so the command will fail. Check the repository for the version to use.'],
    }
    // Snapshots from before the two cases were told apart do not say which one it is.
    const text = texts[plugin.npm.missing] || ['npm 上找不到这条命令要装的包或版本，执行会失败。',
      'npm does not have the package or version this command installs, so the command will fail.']
    return { kind: 'npm', tone: 'warn', text: text[english ? 1 : 0] }
  }
  if (plugin.npm?.status === 'deprecated') {
    return { kind: 'npm', tone: 'warn', text: english
      ? 'The author has deprecated this npm package. Look for a replacement in the repository first.'
      : '作者已经弃用这个 npm 包，请先到仓库里看有没有替代。' }
  }
  return null
}

/** What the command fetches when that is not the commit the registry checked, or null when it is. */
function sourceNotice(plugin, { english }) {
  const spec = parseInstallCommand(plugin.install)?.spec
  if (!spec || plugin.npm?.status === 'missing') return null
  const commit = verifiedCommit(plugin)
  const notice = (zh, en) => ({ kind: 'source', tone: 'info', text: english ? en : zh })
  if (/^github:/i.test(spec)) {
    if (githubSpecIsPinned(spec, commit, plugin.url)) return null
    return spec.includes('#')
      ? notice('命令没有锁定到本站检查过的那次提交。', 'The command is not pinned to the commit that the registry checked.')
      : notice('命令没有锁定到某次提交，会安装仓库里最新的代码。', 'The command is not pinned to a commit. It installs the latest code in the repository.')
  }
  if (/^https?:/i.test(spec)) {
    if (commit && spec.includes(commit)) return null
    return notice('命令安装的是一个压缩包，本站没有核对它和仓库代码是否一致。', 'The command installs an archive. The registry has not compared it with the code in the repository.')
  }
  const exact = /.@(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)$/.exec(spec)?.[1]
  if (exact) {
    return notice(`命令安装 npm 上的 ${exact} 版。本站检查的是 GitHub 上的代码，两者可能不同。`,
      `The command installs version ${exact} from npm. The registry checked the code on GitHub, which may differ.`)
  }
  const latest = plugin.npm?.version
  return notice(`命令没有锁定版本，会安装 npm 上最新的版本${latest ? `（目前是 ${latest}）` : ''}。本站检查的是 GitHub 上的代码，两者可能不同。`,
    `The command is not pinned to a version. It installs the latest one on npm${latest ? ` (currently ${latest})` : ''}. The registry checked the code on GitHub, which may differ.`)
}

/** Everything to know before running the command, the reasons it may fail first. */
export function installNotices(plugin, { english = false, harnessVersion = '' } = {}) {
  const options = { english, harnessVersion }
  const notices = [versionNotice(plugin, options), npmNotice(plugin, options), sourceNotice(plugin, options)].filter(Boolean)
  return notices.filter(notice => notice.tone === 'warn').concat(notices.filter(notice => notice.tone !== 'warn'))
}

/** The compact version pill of a list row with its explanation, or null when there is nothing definite to say. */
export function versionPill(plugin, { english = false, harnessVersion = '' } = {}) {
  const support = dshSupport(plugin)
  if (support === 'unknown') return null
  if (support === 'incompatible') {
    return { tone: 'warn', text: english ? 'Not for current DSH' : '不支持当前 DSH', tip: versionNotice(plugin, { english, harnessVersion }).text }
  }
  const range = readableRange(plugin.dshRange, { english })
  const compatible = support === 'compatible'
  // Measured in one language: a pill must exist in both or in neither.
  const long = readableRange(plugin.dshRange).length > PILL_RANGE_LENGTH
  if (long && !compatible) return null
  return {
    tone: 'info',
    text: long ? (english ? 'Supports current DSH' : '支持当前 DSH') : `DSH ${range}`,
    tip: (english ? `The author declares support for DSH ${readableRange(plugin.dshRange, { english, limit: 120 })}` : `作者声明支持 DSH ${readableRange(plugin.dshRange, { limit: 120 })}`)
      + (compatible ? (english ? `, which includes ${currentVersion(harnessVersion, true)}.` : `，包含${currentVersion(harnessVersion, false)}。`) : (english ? '.' : '。')),
  }
}

/** The date of the last push or release when it is more than 90 days old; '' for a recent or unknown date. */
export function staleSince(plugin, now = Date.now()) {
  const times = [plugin?.pushedAt, plugin?.latestRelease?.publishedAt].map(value => Date.parse(value)).filter(Number.isFinite)
  if (!times.length) return ''
  const last = Math.max(...times)
  return now - last > STALE_DAYS * 86_400_000 ? new Date(last).toISOString().slice(0, 10) : ''
}
