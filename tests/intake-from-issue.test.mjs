import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { buildIssueBody } from '../functions/api/submissions.js'
import {
  REPORT_MARKER,
  addIssueOrigin,
  appendCuratedEntry,
  buildCuratedEntry,
  buildReport,
  normalizeRepository,
  parseSubmission,
  runCheck,
  safeMarkdown,
} from '../scripts/intake-from-issue.mjs'

const SHA = '0123456789abcdef0123456789abcdef01234567'

const TEMPLATE_BODY = `### Plugin repository

https://github.com/Acme/dsh-demo

### Request type

New plugin listing

### What does this plugin add?

This plugin helps Harness users   keep notes.
Second line.

### Submission checklist

- [X] I am the repository owner

### Additional context

_No response_`

test('reads the site form body that the submission function writes', () => {
  const body = buildIssueBody(
    { repository: 'Acme/dsh-demo', submitter: 'octocat', summary: '把会话导出成 Markdown，方便归档和分享给同事。', notes: '' },
    { repositoryPublic: true, discoveryTopic: true, bundleManifest: true, bundlePatch: true, repositoryStatus: true },
  )
  assert.deepEqual(parseSubmission(body), { repository: 'Acme/dsh-demo', summary: '把会话导出成 Markdown，方便归档和分享给同事。' })
})

test('reads the GitHub issue template body', () => {
  assert.deepEqual(parseSubmission(TEMPLATE_BODY), {
    repository: 'Acme/dsh-demo',
    summary: 'This plugin helps Harness users keep notes. Second line.',
  })
  assert.deepEqual(parseSubmission(TEMPLATE_BODY.replace('\n', '\r\n')).repository, 'Acme/dsh-demo')
})

test('the visible repository field wins over a typed marker', () => {
  const body = `${TEMPLATE_BODY}\n<!-- submission-repository: evil/other -->`
  assert.equal(parseSubmission(body).repository, 'Acme/dsh-demo')
  assert.equal(parseSubmission('<!-- submission-repository: acme/dsh-demo -->').repository, 'acme/dsh-demo')
})

test('repository normalization keeps to public github.com repositories', () => {
  assert.equal(normalizeRepository('https://github.com/acme/dsh-demo/tree/main/sub'), 'acme/dsh-demo')
  assert.equal(normalizeRepository('see [repo](https://github.com/acme/dsh-demo.git)'), 'acme/dsh-demo')
  assert.equal(normalizeRepository('acme/dsh-demo'), 'acme/dsh-demo')
  assert.equal(normalizeRepository('http://github.com/acme/dsh-demo'), null)
  assert.equal(normalizeRepository('https://gitlab.com/acme/dsh-demo'), null)
  assert.equal(normalizeRepository('https://github.com/acme'), null)
  assert.equal(normalizeRepository('acme/..'), null)
  assert.equal(normalizeRepository(''), null)
})

test('a curated entry is appended at the end and duplicates are refused', () => {
  const text = `${JSON.stringify({ updated: '2026-08-15T00:00:00.000Z', plugins: [{ id: 'old/one', url: 'https://github.com/old/one' }] }, null, 2)}\n`
  const entry = buildCuratedEntry({ fullName: 'Acme/dsh-demo', summary: 'Demo.', category: 'tools', profile: 'tui', today: '2026-12-07' })
  const next = appendCuratedEntry(text, entry)
  assert.ok(next.startsWith(text.slice(0, text.lastIndexOf('}\n  ]'))))
  assert.equal(JSON.parse(next).plugins.at(-1).install, 'dsh plugin --profile tui add github:Acme/dsh-demo')
  assert.equal(JSON.parse(next).plugins.at(-1).icon, 'https://github.com/Acme.png?size=96')
  assert.equal(appendCuratedEntry(next, { ...entry, url: 'https://github.com/acme/DSH-demo' }), null)
})

test('the issue origin is keyed by lowercase owner/repo so governance applies it', () => {
  const text = `${JSON.stringify({ schemaVersion: 1, plugins: { 'acme/dsh-demo': { category: 'tools' } } }, null, 2)}\n`
  assert.deepEqual(JSON.parse(addIssueOrigin(text, 'Acme/DSH-Demo')).plugins, { 'acme/dsh-demo': { category: 'tools', origin: 'issue' } })
})

test('the report neutralizes mentions and markup from untrusted fields', () => {
  const report = buildReport({
    repository: 'acme/dsh-demo',
    commit: SHA,
    metadata: { topics: [], private: false, archived: false, fork: false },
    check: { manifest: { valid: false, reason_code: 'invalid_json', reason: 'ping @everyone <!-- x -->' }, patch: null },
    license: '',
    outcome: 'failed',
  })
  assert.ok(report.startsWith(REPORT_MARKER))
  assert.ok(!report.includes('@everyone'))
  assert.ok(!report.includes('<!-- x'))
  assert.match(report, /`0123456789ab`/)
})

async function fixtureRoot({ curated = [], blocklist = [], discovered = [] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-intake-'))
  await mkdir(join(root, 'sources'))
  await mkdir(join(root, 'public/data'), { recursive: true })
  await writeFile(join(root, 'sources/curated.json'), `${JSON.stringify({ updated: '2026-08-15T00:00:00.000Z', plugins: curated }, null, 2)}\n`)
  await writeFile(join(root, 'sources/overrides.json'), `${JSON.stringify({ schemaVersion: 1, plugins: {} }, null, 2)}\n`)
  await writeFile(join(root, 'sources/blocklist.json'), `${JSON.stringify({ schemaVersion: 1, repositories: blocklist }, null, 2)}\n`)
  await writeFile(join(root, 'public/data/plugins.json'), JSON.stringify({ plugins: discovered }))
  return root
}

function fakeGitHub({ body = TEMPLATE_BODY, packageJson = { name: 'dsh-demo', dsh: { bundle: { patch: './cordis.patch.yml' } } }, branchCommits = null, repo = {}, sha = SHA, branch = 'main', tag = 'v0.1.3' } = {}) {
  return async (input, init = {}) => {
    const url = new URL(String(input))
    const path = decodeURIComponent(url.pathname)
    if (path === '/repos/majiayu000/dsh-plugin-registry/issues/7') return Response.json({ number: 7, body })
    if (path.startsWith('/repos/majiayu000/dsh-plugin-registry/compare/')) {
      return branchCommits ? Response.json({ commits: branchCommits }) : new Response('{}', { status: 404 })
    }
    if (path === '/repos/Acme/dsh-demo') {
      return Response.json({
        full_name: 'Acme/dsh-demo', name: 'dsh-demo', default_branch: branch, private: false, archived: false, fork: false,
        topics: ['dsh-plugin'], license: { spdx_id: 'MIT' }, description: 'Repo description.', ...repo,
      })
    }
    if (path === `/repos/Acme/dsh-demo/branches/${branch}`) return Response.json({ commit: { sha } })
    if (path === '/repos/Acme/dsh-demo/contents/package.json') {
      assert.equal(url.searchParams.get('ref'), sha)
      return new Response(JSON.stringify(packageJson))
    }
    if (path === '/repos/Acme/dsh-demo/contents/cordis.patch.yml') return new Response('- insert:\n    - id: demo\n')
    if (path === '/repos/Acme/dsh-demo/releases/latest') return Response.json({ tag_name: tag })
    throw new Error(`Unexpected request: ${init.method || 'GET'} ${url}`)
  }
}

async function withFetch(fetcher, run) {
  const original = globalThis.fetch
  globalThis.fetch = fetcher
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

async function check(root, fetcher) {
  const reportOut = join(root, 'report.md')
  const bodyOut = join(root, 'pr.md')
  const code = await withFetch(fetcher, () => runCheck({
    registry: 'majiayu000/dsh-plugin-registry', issue: 7, reportOut, bodyOut, root, today: '2026-12-07',
  }))
  return { code, report: await readFile(reportOut, 'utf8'), reportOut, bodyOut }
}

test('a passing submission becomes a curated entry, an issue origin and a pull request body', async () => {
  const root = await fixtureRoot({ discovered: [{ id: 'Acme/dsh-demo', url: 'https://github.com/Acme/dsh-demo', category: 'session' }] })
  const { code, report, bodyOut } = await check(root, fakeGitHub())
  assert.equal(code, 0)
  const curated = JSON.parse(await readFile(join(root, 'sources/curated.json'), 'utf8')).plugins
  assert.deepEqual(curated, [{
    id: 'Acme/dsh-demo',
    name: 'dsh-demo',
    url: 'https://github.com/Acme/dsh-demo',
    description: { zh: 'This plugin helps Harness users keep notes. Second line.', en: 'This plugin helps Harness users keep notes. Second line.' },
    category: 'session',
    install: 'dsh plugin --profile web add github:Acme/dsh-demo',
    icon: 'https://github.com/Acme.png?size=96',
    added: '2026-12-07',
  }])
  assert.deepEqual(JSON.parse(await readFile(join(root, 'sources/overrides.json'), 'utf8')).plugins, { 'acme/dsh-demo': { origin: 'issue' } })
  const body = await readFile(bodyOut, 'utf8')
  assert.match(body, new RegExp(`at \`${SHA}\``))
  assert.match(body, /Latest GitHub Release: `v0\.1\.3`/)
  assert.match(body, /Closes #7/)
  assert.match(report, /- \[x\] 根目录 package\.json/)
  assert.match(report, /License: `MIT`/)
  // The plugin was already listed by automatic discovery: link its page.
  assert.match(report, /已收录的插件[^\n]*\n- https:\/\/plugin\.dshdesk\.com\/plugins\/Acme\/dsh-demo\/\n/)
})

test('a subdirectory submission is sent for manual review without listing the website root', async () => {
  const root = await fixtureRoot()
  const packageJson = { name: 'website', dsh: { bundles: ['connectors/dsh'] } }
  const { code, report } = await check(root, fakeGitHub({ packageJson }))
  assert.equal(code, 3)
  assert.match(report, /dsh\.bundles/)
  assert.match(report, /manual review/)
  assert.doesNotMatch(report, /bundle_not_object|not ready to list|patch files exist/)
  assert.deepEqual(JSON.parse(await readFile(join(root, 'sources/curated.json'), 'utf8')).plugins, [])
})

test('a failing manifest, an existing entry, a blocked repository or maintainer edits leave the sources alone', async () => {
  const cases = [
    { name: 'manifest', root: await fixtureRoot(), fetcher: fakeGitHub({ packageJson: { name: 'dsh-demo' } }), text: /还不能收录/ },
    { name: 'fork', root: await fixtureRoot(), fetcher: fakeGitHub({ repo: { fork: true } }), text: /还不能收录/ },
    { name: 'curated', root: await fixtureRoot({ curated: [{ id: 'acme/dsh-demo', url: 'https://github.com/acme/dsh-demo' }] }), fetcher: fakeGitHub(), text: /已经在精选目录/ },
    { name: 'blocked', root: await fixtureRoot({ blocklist: [{ repo: 'acme/dsh-demo', reason: 'duplicate' }] }), fetcher: fakeGitHub(), text: /排除列表/ },
    { name: 'held', root: await fixtureRoot(), fetcher: fakeGitHub({ branchCommits: [{ author: { login: 'github-actions[bot]' } }, { author: { login: 'majiayu000' } }] }), text: /维护者的修改/ },
    { name: 'unreadable', root: await fixtureRoot(), fetcher: fakeGitHub({ body: '### Plugin repository\n\nhttps://example.com/acme/dsh-demo' }), text: /没找到有效的公开 GitHub 仓库/ },
  ]
  for (const { name, root, fetcher, text } of cases) {
    const before = await readFile(join(root, 'sources/curated.json'), 'utf8')
    const { code, report } = await check(root, fetcher)
    assert.equal(code, 3, name)
    assert.match(report, text, name)
    assert.equal(await readFile(join(root, 'sources/curated.json'), 'utf8'), before, name)
  }
})

test('a report links every plugin already listed from the repository, and only those', async () => {
  const discovered = [
    { id: 'Acme/dsh-demo#packages/a', url: 'https://github.com/Acme/dsh-demo/tree/main/packages/a', category: 'tools' },
    { id: 'Acme/other', url: 'https://github.com/Acme/other', category: 'tools' },
  ]
  const { code, report } = await check(await fixtureRoot({ discovered }), fakeGitHub({ packageJson: { name: 'dsh-demo' } }))
  assert.equal(code, 3)
  assert.match(report, /https:\/\/plugin\.dshdesk\.com\/plugins\/Acme\/dsh-demo\/packages\/a\//)
  assert.doesNotMatch(report, /Acme\/other/)
  assert.doesNotMatch((await check(await fixtureRoot(), fakeGitHub())).report, /已收录的插件/)
})

test('the report names a pull request only when there is one', { skip: process.platform === 'win32' }, async () => {
  const workflow = await readFile('.github/workflows/submission-intake.yml', 'utf8')
  const stepScript = name => {
    const step = workflow.slice(workflow.indexOf(`- name: ${name}`)).split('\n\n')[0]
    return step.slice(step.indexOf('run: |\n') + 'run: |\n'.length).replace(/^ {10}/gm, '')
  }
  const stubs = `node() { :; }
git() { [ "$1" != "$FAILING" ]; }
gh() {
  [ "$1 $2" != "$FAILING" ] || return 1
  case "$1 $2" in
    "pr list") printf '%s' "$EXISTING_PR" ;;
    "pr edit") : ;;
    "pr create") echo https://github.com/acme/registry/pull/9 ;;
    *) return 97 ;;
  esac
}
`
  const report = async (FAILING, EXISTING_PR = '') => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-intake-step-'))
    await writeFile(join(temp, 'report.md'), buildReport({ repository: 'acme/dsh-demo', outcome: 'pr' }))
    const run = (name, env) => spawnSync('bash', ['-e', '-c', stubs + stepScript(name)], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, RUNNER_TEMP: temp, ISSUE: '7', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/registry', GITHUB_RUN_ID: '55', ...env },
    })
    const step = run('Open or refresh the draft pull request', { FAILING, EXISTING_PR })
    const post = run('Post the result on the issue', { PULL_REQUEST: step.status ? 'failure' : 'success' })
    assert.equal(post.status, 0, post.stderr)
    return { status: step.status, text: await readFile(join(temp, 'report.md'), 'utf8') }
  }
  for (const [failing, existing, expected] of [
    ['', '', /等维护者审核[^\n]*https:\/\/github\.com\/acme\/registry\/pull\/9\n$/],
    ['pr create', 'https://github.com/acme/registry/pull/8', /等维护者审核[^\n]*https:\/\/github\.com\/acme\/registry\/pull\/8\n$/],
    ['pr create', '', /由维护者手动创建[^\n]*https:\/\/github\.com\/acme\/registry\/compare\/main\.\.\.intake\/issue-7\?expand=1\n$/],
  ]) {
    const { status, text } = await report(failing, existing)
    assert.equal(status, 0, failing)
    assert.match(text, /检查通过/)
    assert.match(text, expected)
  }
  // The author still gets the check result, without a claim that the change is waiting for review.
  for (const [failing, existing] of [['push', ''], ['pr list', ''], ['pr edit', 'https://github.com/acme/registry/pull/8']]) {
    const { status, text } = await report(failing, existing)
    assert.notEqual(status, 0, failing)
    assert.match(text, /检查通过[\s\S]*没有准备好[^\n]*https:\/\/github\.com\/acme\/registry\/actions\/runs\/55\n$/, failing)
    assert.doesNotMatch(text, /已备好|is ready/, failing)
  }
  assert.match(workflow, /id: pull_request\n/)
  assert.match(workflow, /PULL_REQUEST: \$\{\{ steps\.pull_request\.outcome \}\}/)
  assert.match(workflow, /id: report\n\s+if: \$\{\{ !cancelled\(\) && \(steps\.check\.outputs\.rc == '0' \|\| steps\.check\.outputs\.rc == '3'\) \}\}/)
  assert.match(workflow, /if: \$\{\{ failure\(\) && steps\.report\.outcome != 'success' \}\}/)
})

test('a SHA-256 repository is checked like any other', async () => {
  const sha = '0123456789abcdef'.repeat(4)
  const { code, bodyOut } = await check(await fixtureRoot(), fakeGitHub({ sha }))
  assert.equal(code, 0)
  const body = await readFile(bodyOut, 'utf8')
  assert.match(body, new RegExp(`at \`${sha}\``))
  assert.match(body, /the sync cannot pin/)
})

test('a branch without a readable commit is reported as not checked', async () => {
  const { code, report } = await check(await fixtureRoot(), fakeGitHub({ sha: null }))
  assert.equal(code, 3)
  assert.match(report, /没有给出默认分支的最新提交/)
  assert.doesNotMatch(report, /还不能收录|not ready to list|修好|- \[ \]/)
})

test('names from the submitted repository cannot leave their code span', async () => {
  const { code, bodyOut } = await check(await fixtureRoot(), fakeGitHub({ tag: 'v1`@octocat`<!--', branch: 'main`@octocat' }))
  assert.equal(code, 0)
  const body = await readFile(bodyOut, 'utf8')
  assert.match(body, /Latest GitHub Release: `v1'@octocat'<!--`\./)
  assert.match(body, /default branch `main'@octocat`/)
  // Outside code spans nothing is left that GitHub could read as a mention.
  assert.doesNotMatch(body.replace(/`[^`\n]*`/g, ''), /@/)
})

test('an encoded at sign is neutralized too', () => {
  for (const value of ['&#64;octocat', '&#x40;octocat', '&commat;octocat']) assert.equal(safeMarkdown(value), value.replace('&', '&amp;'))
  assert.equal(safeMarkdown('R&D & notes'), 'R&D & notes')
})
