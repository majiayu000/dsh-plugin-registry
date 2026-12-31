import assert from 'node:assert/strict'
import test from 'node:test'

import { buildGitHubSubmissionUrl, submissionQueueUrl } from '../assets/github-submission.js'
import { parseSubmission } from '../scripts/intake-from-issue.mjs'

const check = {
  signals: [
    { signal_type: 'repository_public', signal: { passed: true }, reason: 'public' },
    { signal_type: 'bundle_manifest', signal: { passed: false }, reason: 'missing' },
  ],
  listing: { listed: false, source: null },
}

test('GitHub submission URL carries the repository and structured pre-check results', () => {
  const url = new URL(buildGitHubSubmissionUrl({
    registryRepository: 'majiayu000/dsh-plugin-registry',
    repository: 'owner/plugin',
    check,
    locale: 'zh-CN',
  }))

  assert.equal(url.origin, 'https://github.com')
  assert.equal(url.pathname, '/majiayu000/dsh-plugin-registry/issues/new')
  assert.equal(url.searchParams.get('labels'), 'plugin-submission')
  assert.match(url.searchParams.get('title'), /owner\/plugin/)
  assert.match(url.searchParams.get('body'), /- \[x\] 公开仓库可访问/)
  assert.match(url.searchParams.get('body'), /- \[ \] 声明有效的 dsh\.bundle/)
})

test('GitHub submission has complete English copy and a trackable queue URL', () => {
  const url = new URL(buildGitHubSubmissionUrl({
    registryRepository: 'majiayu000/dsh-plugin-registry',
    repository: 'owner/plugin',
    check,
    locale: 'en-US',
  }))

  assert.doesNotMatch(url.searchParams.get('body'), /[\u4e00-\u9fff]/)
  assert.equal(
    submissionQueueUrl('majiayu000/dsh-plugin-registry'),
    'https://github.com/majiayu000/dsh-plugin-registry/issues?q=is%3Aissue+label%3Aplugin-submission',
  )
})

test('the GitHub fallback carries the summary in the form the intake check reads', () => {
  const summary = '把会话导出成 Markdown，方便归档和分享。'.repeat(20).slice(0, 300)
  for (const locale of ['zh-CN', 'en-US']) {
    const link = buildGitHubSubmissionUrl({ registryRepository: 'majiayu000/dsh-plugin-registry', repository: 'owner/plugin', check, summary, locale })
    assert.deepEqual(parseSubmission(new URL(link).searchParams.get('body')), { repository: 'owner/plugin', summary })
    // GitHub answers longer addresses with 414.
    assert.ok(link.length < 8000, `${locale}: ${link.length}`)
  }
})

test('a check that did not run is not reported as failed', () => {
  const skipped = { signals: [{ signal_type: 'bundle_manifest', signal: { passed: null } }], listing: { listed: false } }
  const body = locale => new URL(buildGitHubSubmissionUrl({ registryRepository: 'majiayu000/dsh-plugin-registry', repository: 'owner/plugin', check: skipped, locale })).searchParams.get('body')
  assert.match(body('zh-CN'), /- \[ \] 声明有效的 dsh\.bundle — 未检查/)
  assert.match(body('en-US'), /- \[ \] Declares a valid dsh\.bundle — not checked/)
})

test('an unknown listing status is not reported as unlisted', () => {
  const body = locale => new URL(buildGitHubSubmissionUrl({
    registryRepository: 'majiayu000/dsh-plugin-registry', repository: 'owner/plugin', check: { ...check, listing: { listed: null } }, locale,
  })).searchParams.get('body')
  assert.match(body('zh-CN'), /暂时没有查到/)
  assert.match(body('en-US'), /Could not be checked/)
})
