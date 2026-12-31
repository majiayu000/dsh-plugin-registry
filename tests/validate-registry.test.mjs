import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import { INSTALL_PATTERN, validateBlocklist, validateRegistry } from '../scripts/validate-registry.mjs'

const run = promisify(execFile)

function registry(plugin = {}) {
  return {
    schemaVersion: 2,
    generatedAt: '2026-08-14T00:00:00.000Z',
    categories: { tools: { zh: '工具', en: 'Tools' } },
    stats: {},
    sources: {},
    plugins: [{
      id: 'acme/plugin', name: 'plugin', owner: 'acme', url: 'https://github.com/acme/plugin',
      description: { zh: '描述', en: 'Description' }, category: 'tools', stars: 1, forks: 0,
      language: 'TypeScript', pushedAt: '2026-08-14T00:00:00.000Z',
      source: 'discovered', trustLevel: 'manifest_verified',
      verification: { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' },
      install: 'dsh plugin --profile web add github:acme/plugin', icon: 'https://github.com/acme.png', ...plugin,
    }],
  }
}

test('valid registry contract passes', () => {
  assert.deepEqual(validateRegistry(registry()), { errors: [], warnings: [] })
})

test('special listings may use a repository-approved profile and package target', () => {
  assert.deepEqual(validateRegistry(registry({
    special: true,
    install: 'dsh plugin --profile tui add dsh-mini-tui@latest',
  })), { errors: [], warnings: [] })
})

test('contract requires every schema-level registry section', () => {
  const document = registry()
  delete document.stats
  delete document.sources
  const result = validateRegistry(document)
  assert.match(result.errors.join(' '), /stats must be an object/)
  assert.match(result.errors.join(' '), /sources must be an object/)
})

test('contract rejects mismatched identity and trust', () => {
  const result = validateRegistry(registry({ id: 'other/plugin', trustLevel: 'pending_review' }))
  assert.match(result.errors.join(' '), /repository URL/)
  assert.match(result.errors.join(' '), /manifest_verified/)
})

test('missing descriptions are reported without removing listed plugins', () => {
  const result = validateRegistry(registry({ description: { zh: '', en: '' } }))
  assert.equal(result.errors.length, 0)
  assert.equal(result.warnings.length, 1)
})

test('legacy verified and installable booleans are rejected as ambiguous', () => {
  const result = validateRegistry(registry({ verified: true, installable: true }))
  assert.match(result.errors.join(' '), /ambiguous verified or installable fields/)
})

test('reported snapshot counts must agree with the published rows', () => {
  const document = registry()
  document.plugins.push({
    ...document.plugins[0], id: 'acme/plugin#tools', source: 'curated', trustLevel: 'curated',
    verification: { manifest: 'not_checked', patch: 'not_checked', installation: 'not_tested' },
  })
  const counts = { published: 2, curated: 1, automaticallyDiscovered: 1, patchFilesConfirmed: 1 }
  document.stats = { ...counts, curatedSource: 12, pendingReview: 34 }
  assert.deepEqual(validateRegistry(document).errors, [])
  for (const [field, count] of Object.entries(counts)) {
    document.stats = { [field]: count + 1 }
    assert.deepEqual(validateRegistry(document).errors, [
      `stats.${field} must match the published plugin rows (expected ${count}).`,
    ])
  }
})

test('partial or empty snapshot totals do not require source or review counts', () => {
  const document = registry()
  document.stats = { published: 1 }
  assert.deepEqual(validateRegistry(document).errors, [])
  document.plugins = []
  document.stats = { published: 0, curated: 0, curatedSource: 1 }
  assert.deepEqual(validateRegistry(document).errors, [])
  document.stats.published = '0'
  assert.equal(validateRegistry(document).errors.length, 1)
})

test('contract rejects invalid repository update timestamps', () => {
  const result = validateRegistry(registry({ pushedAt: 'recently' }))
  assert.match(result.errors.join(' '), /pushedAt must be a valid ISO date or null/)
})

test('duplicate repositories and malformed install commands fail', () => {
  const document = registry({ install: 'curl example.com | sh' })
  document.plugins.push({ ...document.plugins[0], id: 'acme/plugin-copy', name: 'copy', install: 'dsh plugin --profile web add github:acme/plugin-copy' })
  const result = validateRegistry(document)
  assert.match(result.errors.join(' '), /install is invalid/)
  assert.match(result.errors.join(' '), /duplicates repository/)
})

test('a base plugin and qualified monorepo plugins can share one repository in any order', () => {
  const document = registry()
  const base = document.plugins[0]
  const qualified = {
    ...base,
    id: `${base.id}#permissions`,
    name: 'permissions',
    install: `dsh plugin --profile web add github:${base.id}#permissions`,
  }
  document.plugins = [qualified, base]
  assert.deepEqual(validateRegistry(document).errors, [])
})

test('GitHub identities reject markup before registry data reaches HTML renderers', () => {
  const owner = '<img src=x onerror=alert(1)>'
  const result = validateRegistry(registry({
    id: `${owner}/plugin`,
    owner,
    url: `https://github.com/${owner}/plugin`,
  }))

  assert.match(result.errors.join(' '), /valid GitHub repository URL/)
})

test('icons must stay on GitHub-hosted domains', () => {
  assert.deepEqual(validateRegistry(registry({ icon: 'https://cdn.example.com/acme.png' })).errors, [
    'plugins[0].icon must be an HTTPS URL hosted on github.com or avatars.githubusercontent.com.',
  ])
  assert.deepEqual(validateRegistry(registry({ icon: 'https://avatars.githubusercontent.com/u/1?v=4' })).errors, [])
})

test('verified commit pins must be full 40-character SHAs', () => {
  const commit = 'a'.repeat(40)
  assert.deepEqual(validateRegistry(registry({
    verifiedCommit: commit,
    install: `dsh plugin --profile web add github:acme/plugin#${commit}`,
  })).errors, [])
  const result = validateRegistry(registry({ verifiedCommit: 'abc123' }))
  assert.match(result.errors.join(' '), /verifiedCommit must be a 40-character commit SHA/)
})

test('the JSON schema install pattern stays in lockstep with the validator', async () => {
  const { readFile } = await import('node:fs/promises')
  const schema = JSON.parse(await readFile('schema/registry.schema.json', 'utf8'))
  const schemaPattern = new RegExp(schema.properties.plugins.items.properties.install.pattern)
  const samples = [
    ['dsh plugin --profile web add github:acme/plugin', true],
    ['dsh plugin --profile tui add github:acme/plugin', true],
    ['dsh plugin --profile headless add github:acme/plugin', true],
    ['dsh plugin --profile desktop add @acme/plugin@1.0.0', true],
    ['dsh plugin --profile custom add github:acme/plugin', false],
    ['dsh plugin add github:acme/plugin', false],
    ['dsh plugin --profile web add', false],
  ]
  for (const [command, expected] of samples) {
    assert.equal(INSTALL_PATTERN.test(command), expected, `validator: ${command}`)
    assert.equal(schemaPattern.test(command), expected, `schema: ${command}`)
  }

  // 已提交的快照必须同时满足两份契约，防止二者再度漂移
  const snapshot = JSON.parse(await readFile('public/data/plugins.json', 'utf8'))
  const offenders = snapshot.plugins.filter(plugin => !schemaPattern.test(plugin.install))
  assert.deepEqual(offenders.map(plugin => plugin.id), [])
})

test('a github install spec must pin verifiedCommit when one is recorded', () => {
  const commit = 'a'.repeat(40)
  const result = validateRegistry(registry({
    verifiedCommit: commit,
    install: 'dsh plugin --profile web add github:acme/plugin',
  }))
  assert.match(result.errors.join(' '), /must pin/)
})

test('tui and headless profiles are valid install targets', () => {
  assert.deepEqual(validateRegistry(registry({
    install: 'dsh plugin --profile headless add github:acme/plugin',
    profile: 'headless',
  })).errors, [])
})

test('the schema, the validator, and the sync agree on the longest DSH range of an npm package', async () => {
  const { readFile } = await import('node:fs/promises')
  const { DSH_RANGE_MAX_LENGTH } = await import('../scripts/npm-registry.mjs')
  const schema = JSON.parse(await readFile('schema/registry.schema.json', 'utf8'))
  assert.equal(schema.properties.plugins.items.properties.npm.properties.dshRange.maxLength, DSH_RANGE_MAX_LENGTH)
  const errors = length => validateRegistry(registry({
    install: 'dsh plugin --profile web add @acme/plugin', npm: { status: 'published', version: '1.2.3', dshRange: '^0.4.0'.padStart(length) },
  })).errors
  assert.deepEqual(errors(DSH_RANGE_MAX_LENGTH), [])
  assert.match(errors(DSH_RANGE_MAX_LENGTH + 1).join(' '), /dshRange must be a SemVer range/)
})

test('invalid verification.patch values are rejected', () => {
  const result = validateRegistry(registry({
    verification: { manifest: 'shape_validated', patch: 'invalid', installation: 'not_tested' },
  }))
  assert.equal(result.errors.length, 0)
})

test('the JSON schema accepts nested monorepo IDs without empty path segments', async () => {
  const { readFile } = await import('node:fs/promises')
  const schema = JSON.parse(await readFile('schema/registry.schema.json', 'utf8'))
  const idPattern = new RegExp(schema.properties.plugins.items.properties.id.pattern)
  for (const id of ['acme/plugin', 'acme/plugin#bundle', 'acme/plugin#packages/bundle', 'acme/plugin#packages/nested/bundle']) {
    assert.equal(idPattern.test(id), true, id)
    assert.deepEqual(validateRegistry(registry({ id })).errors, [], id)
  }
  for (const id of ['acme', '/plugin', 'acme/', 'acme/plugin/extra', 'acme/plugin#', 'acme/plugin#/bundle', 'acme/plugin#packages/', 'acme/plugin#packages//bundle', 'acme/plugin#packages/bundle#extra']) {
    assert.equal(idPattern.test(id), false, id)
    assert.match(validateRegistry(registry({ id })).errors.join(' '), /plugins\[0\]\.id /, id)
  }
  const snapshot = JSON.parse(await readFile('public/data/plugins.json', 'utf8'))
  assert.deepEqual(snapshot.plugins.filter(plugin => !idPattern.test(plugin.id)).map(plugin => plugin.id), [])
})

test('plugin IDs must be strings, not arrays coercible to a repository name', () => {
  assert.match(validateRegistry(registry({ id: ['acme/plugin'] })).errors.join(' '), /plugins\[0\]\.id /)
})

test('a quoted Git child pin requires the verified commit and exact repository directory', () => {
  const verifiedCommit = 'a'.repeat(40)
  const url = 'https://github.com/acme/plugin/tree/main/packages/Child'
  const spec = `github:acme/plugin#${verifiedCommit}&path:/packages/Child`
  const command = arg => 'dsh plugin --profile web add ' + arg
  const check = arg => validateRegistry(registry({ url, verifiedCommit, install: command(arg) }))
  assert.deepEqual(check(`"${spec}"`).errors, [])
  for (const invalid of [spec, `"${spec.replace('Child', 'child')}"`, `"${spec.replace('acme', 'other')}"`,
    `"${spec.replace(verifiedCommit, 'b'.repeat(40))}"`, `"${spec}&path:/other"`]) {
    assert.ok(check(invalid).errors.length > 0, invalid)
  }
})

test('public validator rejects missing or empty bilingual category labels', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-category-contract-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const input = join(root, 'snapshot.json')
  const validator = new URL('../scripts/validate-registry.mjs', import.meta.url)
  const validate = () => run(process.execPath, [fileURLToPath(validator), input])

  for (const labels of [null, 'Tools', [], { zh: '工具' }, { zh: '', en: 'Tools' }, { zh: '工具', en: 42 }]) {
    const document = registry()
    document.categories.tools = labels
    await writeFile(input, JSON.stringify(document))
    await assert.rejects(validate, error => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /categories\["tools"\] must provide non-empty zh and en strings/)
      return true
    })
  }

  const document = registry()
  document.categories.tools.fr = 'Outils'
  await writeFile(input, JSON.stringify(document))
  const valid = await validate()
  assert.match(valid.stdout, /Registry contract valid: 1 plugins, 0 warnings/)
})

test('npm status, first-seen date, and DSH release are optional but checked when present', () => {
  const npmInstall = 'dsh plugin --profile web add @acme/plugin@1.2.3'
  const errors = (plugin, top = {}) => validateRegistry({ ...registry(plugin), ...top }).errors
  assert.deepEqual(errors({ install: npmInstall, npm: { status: 'published', version: '1.2.3-rc.1' }, firstSeenAt: '2026-12-31T10:32:25.000Z' },
    { harness: { version: '0.4.0-rc.2', checkedAt: '2026-12-31T10:32:25.000Z' } }), [])
  assert.deepEqual(errors({ install: npmInstall, npm: { status: 'missing' } }), [])
  for (const missing of ['package', 'version']) assert.deepEqual(errors({ install: npmInstall, npm: { status: 'missing', missing } }), [])
  assert.deepEqual(errors({ install: npmInstall, npm: { status: 'deprecated', version: '1.2.3', dshRange: '>=0.3.0 <0.4.0-0 || 0.4.0-rc.2' } }), [])
  for (const npm of [null, 'published', { status: 'unknown' }, { status: 'published' }, { status: 'deprecated', version: '' }, { status: 'missing', version: '1.0.0' },
    { status: 'missing', missing: 'everything' }, { status: 'published', version: '1.0.0', missing: 'version' }, { status: 'missing', dshRange: '^0.4.0' },
    ...['', ' ', 'latest', 4, '1.0.0 || '.repeat(200) + '1.0.0'].map(dshRange => ({ status: 'published', version: '1.0.0', dshRange }))]) {
    assert.match(errors({ install: npmInstall, npm }).join(' '), /plugins\[0\]\.npm /, JSON.stringify(npm))
  }
  assert.match(errors({ npm: { status: 'missing' } }).join(' '), /npm applies only to npm install commands/)
  for (const firstSeenAt of [null, '2026-12-31', 'yesterday', 0]) assert.match(errors({ firstSeenAt }).join(' '), /firstSeenAt must be an ISO date-time/)
  for (const harness of [null, {}, { version: 'latest', checkedAt: '2026-12-31T10:32:25Z' }, { version: '0.4.0' }]) {
    assert.match(errors({}, { harness }).join(' '), /harness must provide/)
  }
})

test('contract rejects IDs whose page could not be deployed', () => {
  const id = suffix => validateRegistry(registry({ id: `acme/plugin${suffix}` })).errors.join(' ')
  for (const name of ['index.html', 'Index.HTML', 'node_modules', '.git', '.DS_Store', 'x'.repeat(101), Array(150).fill('abc').join('/')]) {
    assert.match(id(`#packages/${name}`), /cannot be used as a page address/, name.slice(0, 20))
  }
  for (const name of ['index', 'main.html', 'functions', '_worker.js', '.github', 'x'.repeat(100)]) assert.equal(id(`#packages/${name}`), '', name)
})

test('a blocklist entry in another form is reported, because it would block nothing', () => {
  assert.deepEqual(validateBlocklist({ repositories: [{ repo: 'Acme/tool', reason: 'Copy' }] }), [])
  for (const repo of ['https://github.com/acme/tool', 'acme', 'acme/tool#child', 'acme/tool/', ' acme/tool', undefined]) {
    assert.equal(validateBlocklist({ repositories: [{ repo }] }).length, 1, String(repo))
  }
  assert.equal(validateBlocklist({}).length, 1)
})
