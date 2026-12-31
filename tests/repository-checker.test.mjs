import assert from 'node:assert/strict'
import test from 'node:test'

import { checkOutcomeMessage, evaluateRepository, findRegistryEntry, githubFailureMessage, manifestFailureMessage, parseGitHubRepository, parseGitHubTree, repositoryCheckerCopy } from '../assets/repository-checker.js'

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
    assert.equal(typeof item.signal.passed, 'boolean')
    assert.equal(typeof item.reason, 'string')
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
  assert.equal(manifestFailureMessage({ reason_code: 'bundle_not_object' }, 'zh-CN'), 'Manifest 未通过：dsh.bundle 必须是对象。')
  assert.match(manifestFailureMessage({ reason_code: 'patch_unsafe' }, 'en-US'), /^Manifest failed:/)
  assert.equal(manifestFailureMessage({ reason_code: 'ref_unpinned' }, 'zh-CN'), 'Manifest 未通过：无法把默认分支固定到一次提交。')
  assert.equal(manifestFailureMessage({ reason_code: 'ref_unpinned' }, 'en-US'), 'Manifest failed: The default branch could not be pinned to a commit.')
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

test('the outcome message separates listed, unlisted, unknown, and failing repositories', () => {
  const valid = { valid: true }, invalid = { valid: false, reason_code: 'bundle_not_object' }
  const message = (bundleCheck, options, locale = 'zh-CN') => checkOutcomeMessage(evaluateRepository({
    repository: { topics: ['dsh-plugin'], archived: false, fork: false }, bundleCheck, ...options,
  }), bundleCheck, locale)
  const discovered = { registryEntry: { id: 'acme/tool', source: 'discovered' } }
  assert.match(message(valid, discovered), /已经收录，不需要再提交/)
  assert.match(message(invalid, discovered), /已经收录，但现在的代码有检查没通过/)
  assert.match(message(invalid, { registryEntry: { id: 'acme/tool', source: 'curated' } }), /社区目录收录/)
  assert.match(message(valid, {}), /还没有收录/)
  assert.match(message(valid, {}, 'en-US'), /no submission needed/)
  assert.match(message(valid, { listingKnown: false }), /暂时查不到/)
  assert.match(message(invalid, {}), /^Manifest 未通过/)
  assert.match(message(valid, { repository: { topics: [], archived: false, fork: false } }), /还有项目未通过/)
})
