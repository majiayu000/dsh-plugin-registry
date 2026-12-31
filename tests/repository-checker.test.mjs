import assert from 'node:assert/strict'
import test from 'node:test'

import { unpinnedRefCheck, validateBundleManifest } from '../assets/bundle-manifest.js'
import { checkOutcomeMessage, evaluateRepository, failureReason, findRegistryEntry, githubFailureMessage, parseGitHubRepository, parseGitHubTree, repositoryCheckerCopy } from '../assets/repository-checker.js'

test('repository input accepts only an owner/repository pair or canonical GitHub URL', () => {
  assert.equal(parseGitHubRepository('owner/repository'), 'owner/repository')
  assert.equal(parseGitHubRepository('https://github.com/owner/repository.git'), 'owner/repository')
  assert.equal(parseGitHubRepository('http://github.com/owner/repository'), null)
  assert.equal(parseGitHubRepository('https://example.com/owner/repository'), null)
  assert.equal(parseGitHubRepository('https://github.com/owner/repository/issues'), null)
  assert.equal(parseGitHubRepository('owner'), null)
})

test('repository evaluation returns structured signals for automatic discovery', () => {
  const result = evaluateRepository({
    repository: { topics: ['dsh-plugin'], archived: false, fork: false },
    bundleCheck: { valid: true, reason: 'valid bundle manifest' },
  })

  assert.equal(result.auto_discoverable, true)
  assert.deepEqual(result.signals.map(item => item.signal_type), [
    'repository_public',
    'discovery_topic',
    'bundle_manifest',
    'bundle_patch',
    'repository_status',
  ])
  result.signals.forEach(item => {
    assert.equal(item.signal.passed, true)
    assert.equal(item.reason_code, null)
  })
})

test('curated listing status stays distinct from automatic discovery eligibility', () => {
  const entry = { id: 'owner/repository', source: 'curated' }
  const result = evaluateRepository({
    repository: { topics: ['dsh-plugin'], archived: false, fork: false },
    bundleCheck: { valid: false, reason: 'dsh.bundle must be an object.' },
    registryEntry: entry,
  })

  assert.equal(result.auto_discoverable, false)
  assert.deepEqual(result.listing, { listed: true, source: 'curated', id: 'owner/repository' })
  assert.equal(findRegistryEntry({ plugins: [entry] }, 'OWNER/REPOSITORY'), entry)
})

test('registry lookup matches monorepo entries by repository key', () => {
  const entry = { id: 'vectorize-io/hindsight#coding-agents', source: 'curated' }
  assert.equal(findRegistryEntry({ plugins: [entry] }, 'vectorize-io/hindsight'), entry)
})

test('auto-discovery requires a valid patch file when one is checked', () => {
  const result = evaluateRepository({
    repository: { topics: ['dsh-plugin'], archived: false, fork: false },
    bundleCheck: { valid: true, reason: 'valid bundle manifest' },
    patchCheck: { valid: false, reason: 'The patch file is empty.' },
  })
  assert.equal(result.auto_discoverable, false)
  assert.equal(result.signals.find(item => item.signal_type === 'bundle_patch').signal.passed, false)
})

test('checker messages are complete and actionable in both locales', () => {
  assert.equal(repositoryCheckerCopy('en-US').pending, 'Pending')
  assert.equal(repositoryCheckerCopy('zh-CN').failed, '未通过')
  assert.equal(failureReason({ signal_type: 'bundle_manifest', reason_code: 'bundle_not_object' }, 'zh-CN'), 'Manifest 未通过：package.json 里没有 dsh.bundle，或者它不是对象。')
  assert.match(failureReason({ signal_type: 'bundle_manifest', reason_code: 'patch_unsafe' }, 'en-US'), /^Manifest failed:/)
  assert.deepEqual(Object.keys(repositoryCheckerCopy('en-US')), Object.keys(repositoryCheckerCopy('zh-CN')))
  assert.match(githubFailureMessage(404, 'zh-CN'), /找不到/)
  assert.match(githubFailureMessage(403, 'en-US'), /rate-limited/)
})

test('branch and directory addresses resolve to their repository', () => {
  assert.equal(parseGitHubTree('https://github.com/acme/mono/tree/main/packages/dsh'), 'acme/mono')
  assert.equal(parseGitHubTree('https://github.com/acme/mono/blob/main/package.json'), 'acme/mono')
  assert.equal(parseGitHubTree('https://github.com/acme/mono/issues/1'), null)
  assert.equal(parseGitHubTree('https://example.com/acme/mono/tree/main/a'), null)
  assert.equal(parseGitHubTree('acme/mono'), null)
})

const REPOSITORY = { topics: ['dsh-plugin'], archived: false, fork: false }
const DISCOVERED = { registryEntry: { id: 'acme/tool', source: 'discovered' } }
const CURATED = { registryEntry: { id: 'acme/tool', source: 'curated' } }
const CURATED_CHILD = { registryEntry: { id: 'acme/tool#dsh', source: 'curated' } }
const BROKEN = /修好|没通过|未通过|移出|[Ff]ix|fail|remove/

function outcome(bundleCheck, options = {}, locale = 'zh-CN') {
  return checkOutcomeMessage(evaluateRepository({ repository: REPOSITORY, bundleCheck, ...options }), locale)
}

test('the outcome message separates listed, unlisted, unknown, and failing repositories', () => {
  const valid = { valid: true }, invalid = { valid: false, reason_code: 'bundle_not_object' }
  assert.equal(outcome(valid, DISCOVERED), '检查通过。\n这个仓库已经收录，不需要再提交。')
  assert.equal(outcome(valid, DISCOVERED, 'en-US'), 'Checks passed.\nThis repository is already listed, so there is nothing to submit.')
  assert.match(outcome(invalid, DISCOVERED), /已经收录，但现在有检查没通过.*\nManifest 未通过：package\.json 里没有 dsh\.bundle/)
  assert.match(outcome(valid), /还没有收录/)
  assert.match(outcome(valid, {}, 'en-US'), /no submission needed/)
  assert.match(outcome(valid, { listingKnown: false }), /暂时查不到/)
  assert.match(outcome(invalid), /修好后请重新检查。\nManifest 未通过/)
})

test('a catalog listing is only at risk from checks that the sync applies to it', () => {
  const valid = { valid: true }, invalid = { valid: false, reason_code: 'bundle_not_object' }
  const noTopic = { ...REPOSITORY, topics: [] }
  assert.match(outcome(valid, { ...CURATED, repository: noTopic }), /不影响现有收录。\n仓库没有 dsh-plugin Topic/)
  assert.match(outcome(invalid, CURATED_CHILD), /不影响现有收录/)
  assert.match(outcome(invalid, CURATED), /移出列表/)
  assert.match(outcome(valid, { ...CURATED_CHILD, repository: { ...REPOSITORY, archived: true } }), /移出列表。\n仓库已归档/)
})

test('every failed check says why', () => {
  const patch = (reasonCode, locale) => outcome({ valid: true }, { patchCheck: { valid: false, reason_code: reasonCode, path: './cordis.patch.yml' } }, locale)
  assert.match(patch('patch_file_missing'), /Patch 未通过（\.\/cordis\.patch\.yml）：引用的 Patch 文件在仓库中不存在/)
  assert.match(patch('patch_empty'), /Patch 文件是空的/)
  assert.match(patch('patch_not_array', 'en-US'), /^Some checks failed\. .*\nPatch failed \(\.\/cordis\.patch\.yml\): The patch file must be a top-level YAML array\.$/)
  const repository = values => outcome({ valid: true }, { repository: { ...REPOSITORY, ...values } })
  assert.match(repository({ topics: [] }), /没有 dsh-plugin Topic/)
  assert.match(repository({ archived: true }), /已归档/)
  assert.match(repository({ fork: true }), /是 Fork/)
  assert.match(outcome({ valid: false, reason_code: 'package_missing' }, { repository: { ...REPOSITORY, topics: [] } }), /Topic.*\n.*没有 package\.json/)
})

test('a repository that only declares dsh.bundles is not told to fix its root', () => {
  const bundles = validateBundleManifest({ private: true, dsh: { bundles: ['./plugins/a', './plugins/b'] } })
  const check = evaluateRepository({ repository: REPOSITORY, bundleCheck: bundles })
  assert.deepEqual(check.signals.map(item => item.signal.passed), [true, true, null, null, true])
  for (const locale of ['zh-CN', 'en-US']) {
    for (const options of [{}, { listingKnown: false }, { registryEntry: { id: 'acme/tool#a', source: 'discovered' } }]) {
      const text = outcome(bundles, options, locale)
      assert.match(text, /dsh\.bundles/)
      assert.doesNotMatch(text, BROKEN)
    }
  }
  assert.match(outcome(bundles, DISCOVERED), /已经收录，不需要再提交/)
  // A real problem elsewhere is still reported.
  assert.match(outcome(bundles, { ...DISCOVERED, repository: { ...REPOSITORY, topics: [] } }), /没通过.*\n.*Topic.*\n.*dsh\.bundles/)
  // The sync skips every entry without "./", so nothing would be listed.
  assert.match(outcome(validateBundleManifest({ dsh: { bundles: ['connectors/dsh'] } })), /修好后.*\n.*以“\.\/”开头/)
})

test('a branch without a readable commit is not blamed on the code', () => {
  for (const locale of ['zh-CN', 'en-US']) {
    for (const options of [{}, DISCOVERED, CURATED]) {
      const text = outcome(unpinnedRefCheck(), options, locale)
      assert.match(text, /默认分支的最新提交|latest commit of the default branch/)
      assert.doesNotMatch(text, BROKEN)
    }
  }
})
