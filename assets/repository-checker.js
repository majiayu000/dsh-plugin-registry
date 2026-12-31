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

function resultSignal(signalType, passed, reason) {
  return {
    signal_type: signalType,
    signal: { passed: Boolean(passed) },
    reason,
  }
}

export function evaluateRepository({ repository, bundleCheck, patchCheck = null, registryEntry = null, listingKnown = true }) {
  const topics = Array.isArray(repository?.topics) ? repository.topics : []
  const patchPassed = patchCheck ? Boolean(patchCheck.valid) : Boolean(bundleCheck?.valid)
  const signals = [
    resultSignal('repository_public', Boolean(repository), repository ? 'repository metadata is public' : 'repository metadata is unavailable'),
    resultSignal('discovery_topic', topics.includes('dsh-plugin'), topics.includes('dsh-plugin') ? 'dsh-plugin topic is present' : 'dsh-plugin topic is missing'),
    resultSignal('bundle_manifest', Boolean(bundleCheck?.valid), bundleCheck?.reason || 'package.json does not declare a valid dsh.bundle'),
    resultSignal('bundle_patch', patchPassed, patchCheck?.reason || (bundleCheck?.valid ? 'patch file was not checked' : 'patch file cannot be checked until dsh.bundle is valid')),
    resultSignal('repository_status', Boolean(repository && !repository.archived && !repository.fork), repository?.archived ? 'repository is archived' : repository?.fork ? 'repository is a fork' : 'repository is active and is not a fork'),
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
    pending: '待检查', passed: '通过', failed: '未通过', checking: '检查中…', checkAgain: '重新检查',
    invalidInput: '请输入 owner/repo 或完整的 GitHub 仓库地址。',
    treeInput: '这个地址指向仓库里的分支或子目录，网页只检查默认分支的根目录。要检查根目录，请填 {repository}。子目录里的插件请先在本地运行 npm run check:plugin，再用 GitHub 提交并写明目录。',
    ready: '检查通过，目前还没有收录。符合条件的仓库会自动收录，不需要提交；数据每天同步数次，通常一天内会出现。想让维护者看一眼，也可以填写下面的资料。',
    readyUnknown: '检查通过。暂时查不到这个仓库是否已经收录，可以先到插件库搜索。符合条件的仓库会自动收录，不需要提交。',
    listed: '检查通过。这个仓库已经收录，不需要再提交。',
    listedFailing: '这个仓库已经收录，但现在的代码有检查没通过。请先修好，否则之后的同步可能会把它移出列表。',
    curated: '这个仓库已被社区目录收录，但还不符合自动发现契约；现有收录不会受影响。',
    incomplete: '还有项目未通过。请对照自动发现条件修复后重新检查。',
    manifestPrefix: 'Manifest 未通过：',
    packageMissing: '根目录中没有 package.json。',
    invalid_json: 'package.json 不是有效的 JSON。',
    bundle_not_object: 'dsh.bundle 必须是对象。',
    patch_missing: 'dsh.bundle.patch 必须是非空字符串或非空字符串列表。',
    patch_unsafe: 'dsh.bundle.patch 必须是以“./”开头的安全相对路径。',
    ref_unpinned: '无法把默认分支固定到一次提交。',
    profile_invalid: 'dsh.bundle.profile 必须是 web、tui 或 headless。',
    patch_empty: 'Patch 文件是空的。',
    patch_not_array: 'Patch 文件必须是顶层 YAML 数组。',
    patch_file_missing: '引用的 Patch 文件在仓库中不存在。',
    repositoryMissing: '找不到这个公开仓库。请检查地址，或确认仓库不是私有仓库。',
    rateLimited: 'GitHub 暂时限制了检查频率，请稍后再试。',
    unavailable: '暂时无法读取 GitHub 仓库，请稍后再试。',
  },
  'en-US': {
    pending: 'Pending', passed: 'Passed', failed: 'Failed', checking: 'Checking…', checkAgain: 'Check again',
    invalidInput: 'Enter owner/repository or a complete GitHub repository URL.',
    treeInput: 'This address points to a branch or directory. This page only checks the root of the default branch. To check the root, enter {repository}. For a plugin in a subdirectory, run npm run check:plugin locally first, then submit on GitHub and name the directory.',
    ready: 'Checks passed, but this repository is not listed yet. Eligible repositories are listed automatically, with no submission needed. Data syncs several times a day, so it usually appears within a day. You can also fill in the details below to ask a maintainer to look at it.',
    readyUnknown: 'Checks passed. We could not tell whether this repository is already listed, so try searching the registry first. Eligible repositories are listed automatically, with no submission needed.',
    listed: 'Checks passed. This repository is already listed, so there is nothing to submit.',
    listedFailing: 'This repository is already listed, but its current code fails some checks. Fix them first, or a later sync may remove it from the list.',
    curated: 'This repository is already listed in the community catalog, but it does not yet meet the auto-discovery contract. Its current listing is unaffected.',
    incomplete: 'Some checks failed. Fix the auto-discovery requirements and check again.',
    manifestPrefix: 'Manifest failed: ',
    packageMissing: 'No package.json was found in the repository root.',
    invalid_json: 'package.json is not valid JSON.',
    bundle_not_object: 'dsh.bundle must be an object.',
    patch_missing: 'dsh.bundle.patch must be a non-empty string or list of non-empty strings.',
    patch_unsafe: 'dsh.bundle.patch must be a safe relative path beginning with "./".',
    ref_unpinned: 'The default branch could not be pinned to a commit.',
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

/** Say what the check means for the author: already listed, on its way, or what to fix. */
export function checkOutcomeMessage(check, bundleCheck, locale) {
  const copy = repositoryCheckerCopy(locale)
  if (check.auto_discoverable) {
    if (check.listing.listed) return copy.listed
    return check.listing.listed === null ? copy.readyUnknown : copy.ready
  }
  if (check.listing.listed) return check.listing.source === 'curated' ? copy.curated : copy.listedFailing
  return bundleCheck.valid ? copy.incomplete : manifestFailureMessage(bundleCheck, locale)
}

export function manifestFailureMessage(bundleCheck, locale) {
  const copy = repositoryCheckerCopy(locale)
  const reason = copy[bundleCheck?.reason_code] || bundleCheck?.reason || copy.packageMissing
  return copy.manifestPrefix + reason
}

export function githubFailureMessage(status, locale) {
  const copy = repositoryCheckerCopy(locale)
  if (status === 404) return copy.repositoryMissing
  if (status === 403 || status === 429) return copy.rateLimited
  return copy.unavailable
}
