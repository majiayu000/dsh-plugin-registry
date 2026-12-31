import { isSkippedCheck } from './bundle-manifest.js'

const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const GITHUB_REPOSITORY = /^[A-Za-z0-9._-]{1,100}$/

export function parseGitHubRepository(value) {
  let candidate = String(value || '').trim()
  if (!candidate) return null

  if (/^https?:\/\//i.test(candidate)) {
    let url
    try {
      url = new URL(candidate)
    } catch {
      return null
    }
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') return null
    const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/')
    if (parts.length !== 2) return null
    candidate = parts.join('/')
  }

  const parts = candidate.replace(/\.git$/i, '').split('/')
  if (parts.length !== 2 || !GITHUB_OWNER.test(parts[0]) || !GITHUB_REPOSITORY.test(parts[1])) return null
  return `${parts[0]}/${parts[1]}`
}

/** The repository behind a GitHub address that points at a branch or directory inside it. */
export function parseGitHubTree(value) {
  const match = /^https:\/\/github\.com\/([^/?#]+\/[^/?#]+)\/(?:tree|blob)\/[^/?#]/i.exec(String(value || '').trim())
  return match ? parseGitHubRepository(match[1]) : null
}

/** `passed` is null when the check did not run: that must not read as something to fix. */
function resultSignal(signalType, passed, reasonCode, path) {
  return {
    signal_type: signalType,
    signal: { passed },
    reason_code: passed ? null : reasonCode,
    ...(path && !passed ? { path } : {}),
  }
}

export function evaluateRepository({ repository, bundleCheck, patchCheck = null, registryEntry = null, listingKnown = true }) {
  const topics = Array.isArray(repository?.topics) ? repository.topics : []
  const bundlePassed = isSkippedCheck(bundleCheck) ? null : Boolean(bundleCheck?.valid)
  const patchPassed = bundlePassed ? !patchCheck || Boolean(patchCheck.valid) : null
  const signals = [
    resultSignal('repository_public', Boolean(repository), 'repository_missing'),
    resultSignal('discovery_topic', topics.includes('dsh-plugin'), 'topic_missing'),
    resultSignal('bundle_manifest', bundlePassed, bundleCheck?.reason_code || 'package_missing'),
    resultSignal('bundle_patch', patchPassed, patchCheck?.reason_code || null, patchCheck?.path),
    resultSignal('repository_status', Boolean(repository && !repository.archived && !repository.fork), repository?.fork ? 'fork' : 'archived'),
  ]

  return {
    signals,
    auto_discoverable: signals.every(item => item.signal.passed),
    listing: registryEntry
      ? { listed: true, source: registryEntry.source || 'unknown', id: registryEntry.id }
      : { listed: listingKnown ? false : null, source: null, id: null },
  }
}

export function findRegistryEntry(registry, repository) {
  const key = String(repository || '').toLowerCase()
  const plugins = registry?.plugins || []
  return plugins.find(plugin => String(plugin.id || '').toLowerCase() === key)
    || plugins.find(plugin => String(plugin.id || '').toLowerCase().split('#')[0] === key)
    || null
}

const CHECKER_COPY = {
  'zh-CN': {
    pending: '待检查', passed: '通过', failed: '未通过', notChecked: '未检查', checking: '检查中…', checkAgain: '重新检查',
    invalidInput: '请输入 owner/repo 或完整的 GitHub 仓库地址。',
    treeInput: '这个地址指向仓库里的分支或子目录，网页只检查默认分支的根目录。要检查根目录，请填 {repository}。子目录里的插件请先在本地运行 npm run check:plugin，再用 GitHub 提交并写明目录。',
    ready: '检查通过，目前还没有收录。符合条件的仓库会自动收录，不需要提交；数据每天同步数次，通常一天内会出现。想让维护者看一眼，也可以填写下面的资料。',
    readyUnknown: '检查通过。暂时查不到这个仓库是否已经收录，可以先到插件库搜索。符合条件的仓库会自动收录，不需要提交。',
    allPassed: '检查通过。',
    listed: '这个仓库已经收录，不需要再提交。',
    listedFailing: '这个仓库已经收录，但现在有检查没通过。请先修好，否则之后的同步可能会把它移出列表。',
    listedUnaffected: '这个仓库已被社区目录收录。下面没通过的项目只影响自动发现，不影响现有收录。',
    unlisted: '这个仓库还没有收录。',
    unknown: '暂时查不到这个仓库是否已经收录，可以先到插件库搜索。',
    incomplete: '还有项目没通过，修好后请重新检查。',
    topic_missing: '仓库没有 dsh-plugin Topic。请在 GitHub 仓库首页点 About 旁的齿轮添加。',
    archived: '仓库已归档，本站不收录已归档的仓库。',
    fork: '仓库是 Fork，本站不会自动收录 Fork。',
    manifestPrefix: 'Manifest 未通过：',
    patchPrefix: 'Patch 未通过（{path}）：',
    package_missing: '根目录中没有 package.json。',
    bundles_only: '根目录的 dsh.bundles 声明了子目录里的插件。网页只检查根目录；同步任务会逐个检查子目录，符合条件的会自动收录。',
    bundles_unsafe: 'dsh.bundles 里没有可用的目录。目录要以“./”开头，并且在仓库内。',
    invalid_json: 'package.json 不是有效的 JSON。',
    bundle_not_object: 'package.json 里没有 dsh.bundle，或者它不是对象。',
    patch_missing: 'dsh.bundle.patch 必须是非空字符串或非空字符串列表。',
    patch_unsafe: 'dsh.bundle.patch 必须是以“./”开头的安全相对路径。',
    ref_unpinned: 'GitHub 没有给出默认分支的最新提交，所以这次没有检查 package.json 和 Patch 文件。如果仓库还是空的，请先推送代码；否则请稍后再试。',
    profile_invalid: 'dsh.bundle.profile 必须是 web、tui 或 headless。',
    patch_empty: 'Patch 文件是空的。',
    patch_not_array: 'Patch 文件必须是顶层 YAML 数组。',
    patch_file_missing: '引用的 Patch 文件在仓库中不存在。',
    repositoryMissing: '找不到这个公开仓库。请检查地址，或确认仓库不是私有仓库。',
    rateLimited: 'GitHub 暂时限制了检查频率，请稍后再试。',
    unavailable: '暂时无法读取 GitHub 仓库，请稍后再试。',
  },
  'en-US': {
    pending: 'Pending', passed: 'Passed', failed: 'Failed', notChecked: 'Not checked', checking: 'Checking…', checkAgain: 'Check again',
    invalidInput: 'Enter owner/repository or a complete GitHub repository URL.',
    treeInput: 'This address points to a branch or directory. This page only checks the root of the default branch. To check the root, enter {repository}. For a plugin in a subdirectory, run npm run check:plugin locally first, then submit on GitHub and name the directory.',
    ready: 'Checks passed, but this repository is not listed yet. Eligible repositories are listed automatically, with no submission needed. Data syncs several times a day, so it usually appears within a day. You can also fill in the details below to ask a maintainer to look at it.',
    readyUnknown: 'Checks passed. We could not tell whether this repository is already listed, so try searching the registry first. Eligible repositories are listed automatically, with no submission needed.',
    allPassed: 'Checks passed.',
    listed: 'This repository is already listed, so there is nothing to submit.',
    listedFailing: 'This repository is already listed, but it now fails some checks. Fix them first, or a later sync may remove it from the list.',
    listedUnaffected: 'This repository is already listed through the community catalog. The failed checks below only affect automatic discovery, not the current listing.',
    unlisted: 'This repository is not listed yet.',
    unknown: 'We could not tell whether this repository is already listed, so try searching the registry first.',
    incomplete: 'Some checks failed. Fix them and check again.',
    topic_missing: 'The repository has no dsh-plugin topic. Add it on the GitHub repository page with the gear next to About.',
    archived: 'The repository is archived, and archived repositories are not listed.',
    fork: 'The repository is a fork, and forks are not listed automatically.',
    manifestPrefix: 'Manifest failed: ',
    patchPrefix: 'Patch failed ({path}): ',
    package_missing: 'No package.json was found in the repository root.',
    bundles_only: 'The root declares plugins in subdirectories with dsh.bundles. This page only checks the root. The sync job checks each subdirectory and lists the ones that qualify.',
    bundles_unsafe: 'dsh.bundles lists no usable directory. Each one must begin with "./" and stay inside the repository.',
    invalid_json: 'package.json is not valid JSON.',
    bundle_not_object: 'package.json has no dsh.bundle, or it is not an object.',
    patch_missing: 'dsh.bundle.patch must be a non-empty string or list of non-empty strings.',
    patch_unsafe: 'dsh.bundle.patch must be a safe relative path beginning with "./".',
    ref_unpinned: 'GitHub did not return the latest commit of the default branch, so package.json and the patch files were not checked. If the repository is still empty, push your code first. Otherwise, try again later.',
    profile_invalid: 'dsh.bundle.profile must be web, tui, or headless.',
    patch_empty: 'The patch file is empty.',
    patch_not_array: 'The patch file must be a top-level YAML array.',
    patch_file_missing: 'The referenced patch file does not exist in the repository.',
    repositoryMissing: 'This public repository could not be found. Check the URL or confirm that the repository is not private.',
    rateLimited: 'GitHub has temporarily rate-limited checks. Try again later.',
    unavailable: 'The GitHub repository cannot be read right now. Try again later.',
  },
}

export function repositoryCheckerCopy(locale) {
  return CHECKER_COPY[locale === 'en-US' ? 'en-US' : 'zh-CN']
}

/** A failed check threatens a listing only if the sync applies that check to it. */
function listingAtRisk({ source, id }, failed) {
  if (source !== 'curated') return true
  return failed.some(item => item.reason_code === 'archived'
    || (['bundle_manifest', 'bundle_patch'].includes(item.signal_type) && !id.includes('#')))
}

export function failureReason({ signal_type: signalType, reason_code: reasonCode, path }, locale) {
  const copy = repositoryCheckerCopy(locale)
  if (signalType === 'bundle_manifest') return copy.manifestPrefix + copy[reasonCode]
  if (signalType === 'bundle_patch') return copy.patchPrefix.replace('{path}', () => path) + copy[reasonCode]
  return copy[reasonCode]
}

/** Say what the check means for the author: already listed, on its way, or what to fix and why, one point per line. */
export function checkOutcomeMessage(check, locale) {
  const copy = repositoryCheckerCopy(locale)
  const { listing, signals } = check
  const failed = signals.filter(item => item.signal.passed === false)
  const skipped = signals.find(item => item.signal_type === 'bundle_manifest' && item.signal.passed === null)
  const sentences = []
  if (failed.length) {
    if (!listing.listed) sentences.push(copy.incomplete)
    else sentences.push(listingAtRisk(listing, failed) ? copy.listedFailing : copy.listedUnaffected)
    sentences.push(...failed.map(item => failureReason(item, locale)))
  } else if (skipped) {
    sentences.push(listing.listed ? copy.listed : listing.listed === null ? copy.unknown : copy.unlisted)
  } else if (listing.listed) sentences.push(copy.allPassed, copy.listed)
  else sentences.push(listing.listed === null ? copy.readyUnknown : copy.ready)
  if (skipped) sentences.push(copy[skipped.reason_code])
  return sentences.join('\n')
}

export function githubFailureMessage(status, locale) {
  const copy = repositoryCheckerCopy(locale)
  if (status === 404) return copy.repositoryMissing
  if (status === 403 || status === 429) return copy.rateLimited
  return copy.unavailable
}
