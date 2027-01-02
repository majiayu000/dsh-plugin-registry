import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const repoRoot = resolve(import.meta.dirname, '..')

test('importing the sync module does not run the pipeline', async () => {
  // OUTPUT 在模块加载时解析；导入本身不发起网络请求、不写文件即证明 main() 有直接执行守卫
  process.env.DSH_REGISTRY_OUTPUT = join(await mkdtemp(join(tmpdir(), 'hr-sync-')), 'plugins.json')
  await import('../scripts/sync-plugins.mjs')
  delete process.env.DSH_REGISTRY_OUTPUT
})

test('a corrupt previous snapshot refuses to disable the health gate silently', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hr-sync-'))
  const output = join(root, 'plugins.json')
  await writeFile(output, '{ this is not json')
  const execution = run(process.execPath, ['scripts/sync-plugins.mjs'], {
    cwd: repoRoot,
    env: { ...process.env, DSH_REGISTRY_OUTPUT: output, DSH_REGISTRY_AUDIT_OUTPUT: join(root, 'audit.json') },
  })
  await assert.rejects(execution, error => {
    assert.match(String(error.stderr), /refusing to sync without a health baseline/)
    assert.equal(error.code, 1)
    return true
  })
})

async function syncFixture(t, { count = 400, bundle = false, curatedDirectory = '', curatedInstall = 'github:acme/dsh-plugin-0',
  authenticated = true, unrelated = [] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'hr-sync-partial-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'sources'))
  const curated = {
    id: 'acme/dsh-plugin-0', name: 'dsh-plugin-0', owner: 'acme',
    url: 'https://github.com/acme/dsh-plugin-0', category: 'tools',
    description: { en: 'DeepSeek Harness plugin' },
    install: 'dsh plugin --profile web add ' + curatedInstall,
  }
  if (curatedDirectory) {
    curated.id += '#sample'
    curated.name += '#sample'
    curated.url += '/tree/main/' + curatedDirectory
  }
  for (const [file, value] of Object.entries({
    'curated.json': { plugins: [curated] },
    'blocklist.json': { repositories: [] },
    'overrides.json': { plugins: {} },
  })) await writeFile(join(root, 'sources', file), JSON.stringify(value))
  const mock = join(root, 'mock.mjs')
  await writeFile(mock, String.raw`
    import { appendFileSync, readFileSync } from 'node:fs'
    const scenario = JSON.parse(readFileSync('scenario.json', 'utf8'))
    const repositories = Array.from({ length: scenario.count }, (_, index) => ({
      nameWithOwner: 'acme/' + (scenario.unrelated.includes(index) ? 'generic-' : 'dsh-plugin-') + index,
      url: 'https://github.com/acme/' + (scenario.unrelated.includes(index) ? 'generic-' : 'dsh-plugin-') + index,
      description: scenario.unrelated.includes(index) ? 'Other tool' : 'DeepSeek Harness plugin',
      isPrivate: false,
      pushedAt: scenario.pushedAt || '2026-09-01T00:00:00Z',
      repositoryTopics: { nodes: [{ topic: { name: 'dsh-plugin' } }, ...(scenario.unrelated.includes(index) ? [] : [{ topic: { name: 'dsh' } }])] },
    }))
    globalThis.fetch = async (url, options) => {
        if (url === 'https://awesome-dsh-plugin.com/plugins.json') return { ok: true, json: async () => ({ updated: '2026-11-07', count: 0, plugins: [] }) }
      if (url.startsWith('https://api.github.com/search/repositories?')) {
        appendFileSync('requests.jsonl', JSON.stringify({ kind: 'rest', key: 'search' }) + '\n')
        return { ok: true, json: async () => ({ items: repositories.map(repository => ({
          full_name: repository.nameWithOwner, html_url: repository.url, description: repository.description, private: false,
          pushed_at: repository.pushedAt, topics: repository.repositoryTopics.nodes.map(node => node.topic.name),
        })) }) }
      }
      if (url.startsWith('https://registry.npmjs.org/')) {
        if (scenario.npm === 'down') throw new TypeError('fetch failed')
        if (url.endsWith('/-/package/@deepseek-ai%2fdsh/dist-tags')) return { ok: true, status: 200, json: async () => ({ latest: scenario.dsh || '0.4.0' }) }
        const name = decodeURIComponent(url.slice('https://registry.npmjs.org/'.length))
        const version = scenario.npm === 'deprecated' ? { deprecated: 'Renamed' } : {}
        return scenario.npm === 'missing' ? { ok: false, status: 404 }
          : { ok: true, status: 200, json: async () => ({ name, 'dist-tags': { latest: '1.2.3' }, versions: { '1.2.3': version } }) }
      }
      if (url !== 'https://api.github.com/graphql') throw new Error('Unexpected network request: ' + url)
      const { query, variables } = JSON.parse(options.body)
      if (query.includes('RegistryRepositoryDiscovery')) {
        const offset = Number(variables.cursor || 0)
        const end = Math.min(offset + 100, repositories.length)
        return { ok: true, json: async () => ({ data: { search: {
          repositoryCount: repositories.length, nodes: repositories.slice(offset, end),
          pageInfo: { hasNextPage: end < repositories.length, endCursor: String(end) },
        } } }) }
      }
      if (query.includes('RegistryRepositoryMetadata')) {
        if (scenario.metadataFailure) return { ok: true, json: async () => ({
          data: {}, errors: [{ message: 'Repository metadata unavailable' }],
        }) }
        const data = {}
        const errors = []
        for (const [, index, owner, name] of query.matchAll(/r(\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
          const repository = repositories.find(repository => repository.nameWithOwner === owner + '/' + name)
          if (scenario.partialmetadata?.includes(owner + '/' + name)) {
            data['r' + index] = null
            errors.push({ message: 'Repository metadata unavailable', path: ['r' + index] })
            continue
          }
          if (scenario.goneRepositories?.includes(owner + '/' + name)) {
            data['r' + index] = null
            errors.push({ type: 'NOT_FOUND', path: ['r' + index],
              message: "Could not resolve to a Repository with the name '" + owner + '/' + name + "'." })
            continue
          }
          data['r' + index] = repository && scenario.renamedCurated && name === 'dsh-plugin-0'
            ? { ...repository, nameWithOwner: 'new-owner/moved', url: 'https://github.com/new-owner/moved',
              stargazerCount: 41, isArchived: Boolean(scenario.archivedCurated) }
            : repository || null
        }
        return { ok: true, json: async () => ({ data, ...(errors.length ? { errors } : {}) }) }
      }
      const kind = query.includes('defaultBranchRef') ? 'manifest' : 'patch'
      // GitHub's answer to a request that contains one unpaired surrogate.
      if (/\\ud[89a-f]/i.test(query)) return { ok: true, json: async () => ({ errors: [{ message: 'Bad unicode escape' }] }) }
      if (scenario.limited === kind) {
        scenario.limited = ''
        return { ok: true, headers: new Headers({ 'retry-after': '1' }), json: async () => ({ message: 'You have exceeded a secondary rate limit.' }) }
      }
      const data = {}
      const errors = []
      for (const match of query.matchAll(/r(\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ object\(expression: "([^"]+)"/g)) {
        const [, index, owner, name, expression] = match
        const directory = expression.slice(5).split('/').slice(0, -1).join('/')
        const key = owner + '/' + name + (directory ? '#' + directory : '')
        appendFileSync('requests.jsonl', JSON.stringify({ kind, key }) + '\n')
        const secondPatch = kind === 'patch' && expression === 'HEAD:second.yaml' && name === 'dsh-plugin-1'
        const partial = scenario['partial' + kind]?.includes(key) || (secondPatch && scenario.secondPatch === 'partial')
        const missing = scenario['missing' + kind]?.includes(key) || (secondPatch && scenario.secondPatch === 'missing')
        const invalid = scenario['invalid' + kind]?.includes(key) || (secondPatch && scenario.secondPatch === 'invalid')
        const manifest = { name: directory && scenario.distinctChildNames ? 'dsh-' + directory.replaceAll('/', '-').toLowerCase() : directory && scenario.childName ? scenario.childName : name, dsh: { bundle: { patch: scenario.patches && name === 'dsh-plugin-1' ? scenario.patches : scenario.multiPatch && name === 'dsh-plugin-1' ? ['./bundle.yaml', './second.yaml'] : './bundle.yaml', profile: 'web' },
          ...(scenario.bundle && name === 'dsh-plugin-2' && !directory ? { bundles: scenario.childDirectories || ['./bundles/sample'] } : {}),
          ...(scenario.curatedDirectory && name === 'dsh-plugin-0' && !directory ? { bundles: ['./' + scenario.curatedDirectory] } : {}),
        } }
        const text = kind === 'manifest'
          ? (invalid ? '{}' : JSON.stringify(manifest))
          : (invalid ? 'key: value' : '[]')
        data['r' + index] = {
          object: partial || missing ? null : { text },
          defaultBranchRef: { target: { oid: (scenario.ownCommits ? name.at(-1) : 'a').repeat(40) } },
        }
        if (partial) errors.push({ message: 'Temporary blob failure',
          ...(scenario.unattributedError ? {} : { path: ['r' + index, 'object'] }),
        })
      }
      return { ok: true, json: async () => ({ data, ...(errors.length ? { errors } : {}) }) }
    }
  `)
  const output = join(root, 'plugins.json')
  const audit = join(root, 'audit.json')
  return {
    root, output, audit,
    async sync(scenario = {}) {
      await writeFile(join(root, 'scenario.json'), JSON.stringify({ count, bundle, curatedDirectory, unrelated, ...scenario }))
      await writeFile(join(root, 'requests.jsonl'), '')
      const execution = await run(process.execPath, ['--import', mock, join(repoRoot, 'scripts/sync-plugins.mjs')], {
        cwd: root,
        env: { ...process.env, GITHUB_TOKEN: authenticated ? 'fixture-only' : '', GH_TOKEN: '', DSH_MAX_PARTIAL_RATIO: '0.05',
          DSH_SYNC_ALLOW_UNSAFE: '', DSH_REGISTRY_OUTPUT: output, DSH_REGISTRY_AUDIT_OUTPUT: audit,
          DSH_REGISTRY_VERSION_OUTPUT: join(root, 'version.json') },
      })
      return {
        ...execution,
        document: JSON.parse(await readFile(output, 'utf8')),
        audit: JSON.parse(await readFile(audit, 'utf8')),
        requests: (await readFile(join(root, 'requests.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse),
      }
    },
  }
}

test('repository metadata failures cannot replace an accepted snapshot with incomplete fields', async t => {
  const fixture = await syncFixture(t, { count: 3 })
  await fixture.sync()
  const baseline = await readFile(fixture.output, 'utf8')
  await assert.rejects(fixture.sync({ metadataFailure: true }), /Repository metadata unavailable/)
  assert.equal(await readFile(fixture.output, 'utf8'), baseline)
})

test('partial repository metadata preserves resolved plugins and hides an unresolved curated root', async t => {
  const fixture = await syncFixture(t)
  await fixture.sync()
  const result = await fixture.sync({ partialmetadata: ['acme/dsh-plugin-0'] })
  assert.match(result.stderr, /^Curated entries withheld from public output: 1$/m)
  assert.doesNotMatch(result.stderr, /acme\/dsh-plugin-0/)
  assert.equal(result.document.plugins.length, 399)
  assert.ok(result.document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-1'))
  assert.equal(result.document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-0'), false)
  assert.equal(result.audit.pendingReview.some(plugin => plugin.id === 'acme/dsh-plugin-0'), false)
  assert.equal(result.audit.quarantined.some(plugin => plugin.id === 'acme/dsh-plugin-0'), false)
  assert.equal(result.document.stats.curatedSource, 1)
})

test('curated metadata retains its requested key when GitHub resolves a renamed repository', async t => {
  const fixture = await syncFixture(t, { count: 3 })
  const result = await fixture.sync({ renamedCurated: true })
  const curated = result.document.plugins.find(plugin => plugin.id === 'acme/dsh-plugin-0')
  assert.equal(curated.stars, 41)
  assert.equal(curated.pushedAt, '2026-09-01T00:00:00Z')
  assert.equal(result.document.plugins.some(plugin => plugin.id === 'new-owner/moved'), false)
})

test('a curated npm install does not suppress the renamed repository Git install', async t => {
  const fixture = await syncFixture(t, { count: 3, curatedInstall: 'dsh-fixture-plugin' })
  const result = await fixture.sync({ renamedCurated: true })
  assert.match(result.document.plugins.find(plugin => plugin.id === 'acme/dsh-plugin-0').install, /dsh-fixture-plugin$/)
  assert.match(result.document.plugins.find(plugin => plugin.id === 'new-owner/moved').install, /github:new-owner\/moved#/)
})

test('a renamed archived curated repository cannot remain published under its old slug', async t => {
  const fixture = await syncFixture(t, { count: 3 })
  const result = await fixture.sync({ renamedCurated: true, archivedCurated: true })
  assert.equal(result.document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-0'), false)
})

test('deleted repositories do not count toward the partial-data limit', async t => {
  const fixture = await syncFixture(t)
  await fixture.sync()
  // One deleted repository in every metadata batch: 10 of the 30-odd requests
  // carry errors, far above the 5% limit that guards genuinely partial data.
  const gone = Array.from({ length: 10 }, (_, batch) => `acme/dsh-plugin-${batch * 40 + 1}`)
  const result = await fixture.sync({ goneRepositories: gone })
  assert.equal(result.document.plugins.length, 390)
  for (const id of gone) assert.ok(!result.document.plugins.some(plugin => plugin.id === id))
  assert.match(result.stderr, /could not resolve 1 missing repositories: Could not resolve to a Repository/)
  assert.doesNotMatch(result.stderr, /returned partial data/)
})

test('the same share of real metadata errors still refuses to publish', async t => {
  const fixture = await syncFixture(t)
  await fixture.sync()
  const baseline = await readFile(fixture.output, 'utf8')
  const failing = Array.from({ length: 10 }, (_, batch) => `acme/dsh-plugin-${batch * 40 + 1}`)
  await assert.rejects(fixture.sync({ partialmetadata: failing }), /refusing to publish a partially validated snapshot/)
  assert.equal(await readFile(fixture.output, 'utf8'), baseline)
  // A real failure must not hide behind a deleted repository in the same batch.
  await assert.rejects(fixture.sync({ partialmetadata: failing, goneRepositories: ['acme/dsh-plugin-2'] }), /refusing to publish a partially validated snapshot/)
})

test('partial data close to the limit is reported before it blocks a sync', async t => {
  // 320 repositories take about 28 requests, so one failure sits between 3% and 5%.
  const fixture = await syncFixture(t, { count: 320 })
  const quiet = await fixture.sync()
  assert.doesNotMatch(quiet.stderr, /::warning/)
  const near = await fixture.sync({ partialmetadata: ['acme/dsh-plugin-1'], pushedAt: '2026-09-02T00:00:00Z' })
  assert.match(near.stderr, /::warning title=GitHub GraphQL partial data::1\/\d+ requests/)
})

test('sync requires every patch and keeps partial second-patch evidence unknown', async t => {
  const fixture = await syncFixture(t)
  const accepted = await fixture.sync({ multiPatch: true })
  assert.equal(accepted.document.plugins.find(p => p.id === 'acme/dsh-plugin-1').verification.patch, 'exists')
  const mixed = await fixture.sync({ multiPatch: true, secondPatch: 'partial', missingpatch: ['acme/dsh-plugin-1'] })
  assert.equal(mixed.document.plugins.some(p => p.id === 'acme/dsh-plugin-1'), false)
  assert.match(mixed.audit.pendingReview.find(p => p.id === 'acme/dsh-plugin-1').reason, /patch does not resolve/)
  for (const secondPatch of ['missing', 'invalid', 'partial']) {
    const result = await fixture.sync({ multiPatch: true, secondPatch, pushedAt: '2026-10-11T00:00:00Z' })
    assert.equal(result.document.plugins.some(p => p.id === 'acme/dsh-plugin-1'), false)
    assert.equal(result.audit.pendingReview.some(p => p.id === 'acme/dsh-plugin-1'), secondPatch !== 'partial')
  }
})

test('unauthenticated discovery retains pending and quarantined candidates and cannot replace a complete snapshot', async t => {
  const fixture = await syncFixture(t, { count: 3, authenticated: false, unrelated: [2] })
  for (let run = 0; run < 2; run += 1) {
    const recent = await fixture.sync()
    assert.equal(recent.document.stats.discoveryMode, 'recent')
    assert.deepEqual(recent.audit.pendingReview.map(plugin => plugin.id), ['acme/dsh-plugin-1'])
    assert.deepEqual(recent.audit.quarantined.map(plugin => plugin.id), ['acme/generic-2'])
    assert.deepEqual(recent.requests, [{ kind: 'rest', key: 'search' }])
  }
  const complete = JSON.parse(await readFile(fixture.output, 'utf8'))
  complete.stats.discoveryMode = 'complete'
  const baseline = JSON.stringify(complete)
  await writeFile(fixture.output, baseline)
  await assert.rejects(fixture.sync(), error => {
    assert.equal(error.code, 1)
    assert.match(error.stderr, /partial discovery run cannot overwrite a complete registry snapshot/)
    return true
  })
  assert.equal(await readFile(fixture.output, 'utf8'), baseline)
})

for (const kind of ['manifest', 'patch']) {
  test(`positive root evidence survives an incomplete ${kind} recheck only while pushedAt is unchanged`, async t => {
    const fixture = await syncFixture(t)
    await fixture.sync()
    const affected = ['acme/dsh-plugin-0', 'acme/dsh-plugin-1']
    const partial = await fixture.sync({ ['partial' + kind]: affected })
    assert.equal(partial.document.plugins.length, 400)
    assert.equal(partial.audit.pendingReview.length, 0)
    for (const id of affected) assert.equal(partial.document.plugins.find(plugin => plugin.id === id).verification.patch, 'exists')
    const missing = await fixture.sync({ ['missing' + kind]: [affected[1]] })
    assert.deepEqual(missing.audit.pendingReview.map(plugin => plugin.id), [affected[1]])
    await fixture.sync()
    const changed = await fixture.sync({ ['partial' + kind]: affected, pushedAt: '2026-09-02T00:00:00Z' })
    assert.ok(!changed.document.plugins.some(plugin => plugin.id === affected[1]))
    assert.equal(changed.document.plugins.find(plugin => plugin.id === affected[0]).verification.patch, 'not_checked')
    assert.equal(changed.audit.pendingReview.length, 0)
  })

  test(`partial ${kind} blobs stay unchecked and recover without a repository push`, async t => {
    const fixture = await syncFixture(t)
    const affected = ['acme/dsh-plugin-0', 'acme/dsh-plugin-1']
    const partial = await fixture.sync({ ['partial' + kind]: affected, ['missing' + kind]: ['acme/dsh-plugin-3'] })
    assert.match(partial.stderr, /GraphQL returned partial data/)
    assert.deepEqual(partial.audit.pendingReview.map(plugin => plugin.id), ['acme/dsh-plugin-3'])
    assert.match(partial.audit.pendingReview[0].reason, kind === 'manifest' ? /package.json/ : /patch does not resolve/)
    assert.ok(partial.document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-2'))
    assert.equal(partial.document.plugins.find(plugin => plugin.id === affected[0]).verification.manifest, 'not_checked')
    assert.ok(!partial.document.plugins.some(plugin => plugin.id === affected[1]))
    const recovered = await fixture.sync()
    assert.equal(recovered.document.plugins.length, 400)
    for (const key of affected) {
      assert.ok(recovered.requests.some(request => request.kind === kind && request.key === key))
      assert.equal(recovered.document.plugins.find(plugin => plugin.id === key).verification.patch, 'exists')
    }
  })

  test(`partial ${kind} blobs for discovered bundle directories are not audited as failures`, async t => {
    const fixture = await syncFixture(t, { bundle: true })
    const key = 'acme/dsh-plugin-2#bundles/sample'
    const partial = await fixture.sync({ ['partial' + kind]: [key] })
    assert.equal(partial.audit.pendingReview.length, 0)
    assert.ok(!partial.document.plugins.some(plugin => plugin.id.endsWith('#sample')))
    const recovered = await fixture.sync()
    assert.ok(recovered.requests.some(request => request.kind === kind && request.key === key))
    assert.ok(recovered.document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-2#sample'))
  })

  test(`unattributed GraphQL errors leave all null ${kind} blobs unchecked`, async t => {
    const fixture = await syncFixture(t)
    const partial = await fixture.sync({
      ['partial' + kind]: ['acme/dsh-plugin-1'], ['missing' + kind]: ['acme/dsh-plugin-3'],
      unattributedError: true,
    })
    assert.equal(partial.audit.pendingReview.length, 0)
    assert.ok(partial.document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-2'))
    assert.equal((await fixture.sync()).document.plugins.length, 400)
  })
}

test('definitive missing and invalid evidence is audited and rechecked with unchanged pushedAt', async t => {
  const fixture = await syncFixture(t)
  const rejected = ['acme/dsh-plugin-0', 'acme/dsh-plugin-1', 'acme/dsh-plugin-2', 'acme/dsh-plugin-3']
  const first = await fixture.sync({
    missingmanifest: [rejected[0]], invalidmanifest: [rejected[1]],
    missingpatch: [rejected[2]], invalidpatch: [rejected[3]],
  })
  assert.equal(first.audit.pendingReview.length, 4)
  assert.equal(first.document.stats.manifestRejected, 2)
  assert.equal(first.document.stats.patchRejected, 2)
  const recovered = await fixture.sync()
  assert.equal(recovered.document.plugins.length, 400)
  assert.equal(recovered.audit.pendingReview.length, 0)
  for (const key of rejected) assert.ok(recovered.requests.some(request => request.kind === 'manifest' && request.key === key))
})

for (const rejection of ['missingmanifest', 'invalidmanifest', 'missingpatch', 'invalidpatch']) {
  test(`cached ${rejection} in a curated directory is retried, while positive directory evidence is reused`, async t => {
    const fixture = await syncFixture(t, { count: 2, curatedDirectory: 'bundles/sample' })
    const key = 'acme/dsh-plugin-0#bundles/sample'
    const rejected = await fixture.sync({ [rejection]: [key] })
    assert.equal(rejected.audit.pendingReview.length, 1)
    const recovered = await fixture.sync()
    assert.ok(recovered.requests.some(request => request.kind === 'manifest' && request.key === key))
    assert.equal(recovered.document.plugins.find(plugin => plugin.id === 'acme/dsh-plugin-0#sample').verification.patch, 'exists')
    const unchanged = await fixture.sync()
    assert.ok(!unchanged.requests.some(request => request.key === key))
    assert.equal(unchanged.document.plugins.length, 2)
  })
}

test('a stable curated listing moving into a bundle never borrows its root package identity', async t => {
  const id = 'acme/dsh-plugin-0'
  const directory = 'plugins/muse-frame'
  const name = 'muse-frame-shot-planner'
  const pin = 'a'.repeat(40)
  const install = `github:${id}#${pin}`
  const fixture = await syncFixture(t, { count: 1, curatedInstall: install })
  const baseline = await fixture.sync()
  const curatedFile = join(fixture.root, 'sources/curated.json')
  const curated = JSON.parse(await readFile(curatedFile, 'utf8'))
  curated.plugins[0].url += '/tree/main/' + directory
  await writeFile(curatedFile, JSON.stringify(curated))

  // No upstream push: only the curated target changed, not the listing ID.
  const scenario = { childName: name, curatedDirectory: directory }
  const moved = await fixture.sync(scenario)
  assert.ok(moved.requests.some(r => r.kind === 'manifest' && r.key === id + '#' + directory))
  assert.equal(moved.document.plugins[0].packageName, name)

  // Older syncs could persist the wrong root evidence under the new child URL.
  const legacy = baseline.document
  legacy.stats.manifestValidationVersion = 2
  legacy.plugins[0].url = curated.plugins[0].url
  await writeFile(fixture.output, JSON.stringify(legacy))
  const refreshed = await fixture.sync(scenario)
  assert.ok(refreshed.requests.some(r => r.kind === 'patch' && r.key === id + '#' + directory))
  const [listing] = refreshed.document.plugins
  assert.equal(listing.id, id)
  assert.equal(listing.install, 'dsh plugin --profile web add ' + install)
  assert.equal(listing.packageName, name)
  assert.equal(listing.verifiedCommit, pin)

  // Discover gets one pinned child; the website keeps its original root command.
  const { exportPluginIndex } = await import('../scripts/export-plugin-index.mjs')
  const manifest = { name, version: '0.8.0', dsh: { bundle: { patch: './bundle.yaml' } } }
  const { index, stats } = await exportPluginIndex({ snapshot: refreshed.document, token: 'fixture', fetchImpl: async (_, options) => {
    const { query } = JSON.parse(options.body)
    assert.ok(query.includes(`"${pin}:${directory}/package.json"`))
    return { ok: true, json: async () => ({ data: { r0: {
      commit: { oid: pin, committedDate: '2026-09-01T00:00:00Z' }, manifest: { text: JSON.stringify(manifest) },
    } } }) }
  } })
  assert.equal(stats.exported, 1)
  const [record] = index.plugins
  assert.equal(record.name, name)
  assert.equal(record.versions[0].version, '0.8.0')
  assert.equal(record.versions[0].source.path, directory)
  assert.equal(record.versions[0].source.commit, pin)
})

test('excess partial responses still fail without replacing the previous snapshot or audit', async t => {
  const fixture = await syncFixture(t, { count: 2 })
  await fixture.sync({ missingmanifest: ['acme/dsh-plugin-1'] })
  const before = await Promise.all([readFile(fixture.output, 'utf8'), readFile(fixture.audit, 'utf8')])
  await assert.rejects(fixture.sync({ partialmanifest: ['acme/dsh-plugin-1'] }), error => {
    assert.equal(error.code, 1)
    assert.match(error.stderr, /refusing to publish a partially validated snapshot/)
    return true
  })
  assert.deepEqual(await Promise.all([readFile(fixture.output, 'utf8'), readFile(fixture.audit, 'utf8')]), before)
})

test('cached discovered bundles survive partial root manifests only while unchanged', async t => {
  const fixture = await syncFixture(t, { bundle: true })
  const complete = await fixture.sync()
  const child = complete.document.plugins.find(plugin => plugin.id.endsWith('#sample'))
  assert.ok(child)
  const partial = await fixture.sync({ partialmanifest: ['acme/dsh-plugin-2'] })
  assert.ok(partial.document.plugins.some(plugin => plugin.id === child.id))
  assert.equal(partial.audit.pendingReview.length, 0)
  const removed = await fixture.sync({ bundle: false })
  assert.ok(!removed.document.plugins.some(plugin => plugin.id === child.id))
  await fixture.sync()
  const changed = await fixture.sync({ partialmanifest: ['acme/dsh-plugin-2'], pushedAt: '2026-09-02T00:00:00Z' })
  assert.ok(!changed.document.plugins.some(plugin => plugin.id === child.id))
  await fixture.sync()
  const missing = await fixture.sync({ missingmanifest: ['acme/dsh-plugin-2'] })
  assert.ok(!missing.document.plugins.some(plugin => plugin.id === child.id))
  await fixture.sync()
  const childMissing = await fixture.sync({ missingpatch: ['acme/dsh-plugin-2#bundles/sample'] })
  assert.ok(!childMissing.document.plugins.some(plugin => plugin.id === child.id))
  assert.equal(childMissing.audit.pendingReview.length, 1)
  assert.ok(childMissing.requests.some(request => request.kind === 'patch' && request.key === 'acme/dsh-plugin-2#bundles/sample'))
  const incompatible = await fixture.sync()
  incompatible.document.stats.manifestValidationVersion = 0
  await writeFile(fixture.output, JSON.stringify(incompatible.document))
  const invalidated = await fixture.sync({ partialmanifest: ['acme/dsh-plugin-2'] })
  assert.ok(!invalidated.document.plugins.some(plugin => plugin.id === child.id))
  const unauthenticated = await syncFixture(t, { bundle: true, authenticated: false })
  complete.document.stats.discoveryMode = 'recent'
  await writeFile(unauthenticated.output, JSON.stringify(complete.document))
  const recent = await unauthenticated.sync()
  assert.ok(!recent.document.plugins.some(plugin => plugin.id === child.id))
})

test('discovered child copies retain exact directories and pins on fresh and cached sync', async t => {
  const fixture = await syncFixture(t, { bundle: true })
  const scenario = { childDirectories: ['./plugins/one', './plugins/two'], distinctChildNames: true }
  const { document } = await fixture.sync(scenario)
  const root = document.plugins.find(p => p.id === 'acme/dsh-plugin-2')
  const children = document.plugins.filter(p => p.id.startsWith(root.id + '#'))
  assert.equal(children.length, 2)
  for (const child of children) {
    const dir = 'plugins/' + child.id.split('#')[1]
    assert.equal(child.url, root.url + '/tree/' + child.verifiedCommit + '/' + dir)
    assert.equal(child.install, 'dsh plugin --profile web add "github:' + root.id + '#' + child.verifiedCommit + '&path:/' + dir + '"')
  }
  const { exportPluginIndex } = await import('../scripts/export-plugin-index.mjs')
  const { renderPluginPage } = await import('../scripts/render-plugin-page.mjs')
  const template = await readFile(join(repoRoot, 'plugin-detail.html'), 'utf8')
  for (const child of children) {
    const page = renderPluginPage(template, child, 'https://example.com/')
    assert.ok(page.includes(child.install.replaceAll('"', '&quot;').replaceAll('&path:', '&amp;path:')))
  }
  for (const privateBundle of [false, true]) {
    const result = await exportPluginIndex({ snapshot: { categories: document.categories, plugins: children }, token: 'fixture', fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.github.com/graphql')
      const { query } = JSON.parse(options.body)
      const data = {}
      for (const [alias, pin, dir] of [...query.matchAll(/(r\d+): repository[\s\S]*?manifest: object\(expression: "([a-f0-9]+):([^"]+)\/package\.json"/g)].map(m => m.slice(1))) {
        const child = children.find(p => p.url.endsWith('/' + dir))
        assert.ok(child)
        assert.equal(pin, child.verifiedCommit)
        data[alias] = { commit: { oid: pin, committedDate: '2026-09-01T00:00:00Z' }, manifest: { text: JSON.stringify({
          name: child.packageName, version: '1.2.3', private: privateBundle, dsh: { bundle: { patch: './bundle.yaml', profile: 'web' } },
        }) } }
      }
      assert.equal(Object.keys(data).length, children.length)
      return { ok: true, json: async () => ({ data }) }
    } })
    if (privateBundle) {
      assert.equal(result.stats.exported, 0)
      assert.deepEqual(result.stats.skipped, { package_private: 2 })
    } else {
      assert.equal(result.stats.exported, 2)
      for (const record of result.index.plugins) {
        const child = children.find(p => p.packageName === record.name)
        assert.equal(record.repository.directory, record.versions[0].source.path)
        assert.ok(child.url.endsWith('/' + record.repository.directory))
        assert.equal(record.versions[0].source.commit, child.verifiedCommit)
      }
    }
  }
  const warm = await fixture.sync({ ...scenario, partialmanifest: [root.id] })
  assert.deepEqual(warm.document.plugins.filter(p => p.id.startsWith(root.id + '#')), children)
  assert.deepEqual(warm.document.plugins.find(p => p.id === root.id), root)
  const mixed = structuredClone(warm.document)
  const invalid = mixed.plugins.find(p => p.id === children[0].id)
  invalid.url = root.url
  invalid.install = root.install
  await writeFile(fixture.output, JSON.stringify(mixed))
  const mixedRecovery = await fixture.sync({ ...scenario, partialmanifest: [root.id] })
  assert.deepEqual(mixedRecovery.document.plugins.filter(p => p.id.startsWith(root.id + '#')), [children[1]])
  // Legacy root-only child snapshots cannot prove a directory even when pushedAt matches.
  for (const p of warm.document.plugins.filter(p => p.id.startsWith(root.id + '#'))) {
    p.url = root.url
    p.install = root.install
  }
  await writeFile(fixture.output, JSON.stringify(warm.document))
  const legacy = await fixture.sync({ ...scenario, partialmanifest: [root.id] })
  assert.equal(legacy.document.plugins.filter(p => p.id.startsWith(root.id + '#')).length, 0)
  const recovered = await fixture.sync(scenario)
  assert.deepEqual(recovered.document.plugins.filter(p => p.id.startsWith(root.id + '#')), children)
})

test('same basename discovered children use distinct full qualifiers and unsafe paths fail closed', async t => {
  const fixture = await syncFixture(t, { bundle: true })
  const scenario = { childDirectories: ['./one/sample', './two/sample', './bad/%20dir', './bad/../sample', './Foo/unique', './foo/unique', './top', './other/top'], distinctChildNames: true }
  const { document } = await fixture.sync(scenario)
  const children = document.plugins.filter(p => p.id.startsWith('acme/dsh-plugin-2#'))
  assert.deepEqual(children.map(p => p.id), ['acme/dsh-plugin-2#one/sample', 'acme/dsh-plugin-2#two/sample'])
  const warm = await fixture.sync({ ...scenario, partialmanifest: ['acme/dsh-plugin-2'] })
  assert.deepEqual(warm.document.plugins.filter(p => p.id.startsWith('acme/dsh-plugin-2#')), children)
})

test('names chosen by strangers cannot stop the sync or crowd out other plugins', async t => {
  const fixture = await syncFixture(t, { bundle: true, count: 4 })
  for (const name of ['\ud800', 'index.html', 'NODE_MODULES', 'packages/node_modules', '.git', 'a'.repeat(260), Array(300).fill('ab').join('/')]) {
    const { document, requests } = await fixture.sync({ childDirectories: ['./good', `./${name}`, `./${name}/child`], distinctChildNames: true })
    assert.deepEqual(document.plugins.map(plugin => plugin.id).sort(),
      ['acme/dsh-plugin-0', 'acme/dsh-plugin-1', 'acme/dsh-plugin-2', 'acme/dsh-plugin-2#good', 'acme/dsh-plugin-3'], name.slice(0, 20))
    assert.equal(requests.filter(request => request.key.includes('#')).length, 2, 'only the usable directory is requested')
  }
  for (const patches of [['./\ud800.yaml'], ['./' + 'a'.repeat(5_000)], Array(5_000).fill('./bundle.yaml')]) {
    const { document, requests } = await fixture.sync({ patches, pushedAt: '2026-09-02T00:00:00Z' })
    assert.ok(!document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-1'))
    assert.ok(document.plugins.some(plugin => plugin.id === 'acme/dsh-plugin-3'))
    assert.ok(requests.length < 20)
  }
  // Removing thousands of children at once would later trip the health gate as well.
  const childDirectories = Array.from({ length: 80 }, (_, i) => `./many/child-${i}`)
  const crowded = await fixture.sync({ childDirectories, distinctChildNames: true })
  assert.equal(crowded.document.plugins.length, 54)
})

for (const limited of ['manifest', 'patch']) {
  test(`a rate limit answered as HTTP 200 without data does not remove plugins from the ${limited} check`, async t => {
    const fixture = await syncFixture(t)
    await fixture.sync()
    const { document, audit, stderr } = await fixture.sync({ limited, pushedAt: '2026-09-02T00:00:00Z' })
    assert.match(stderr, /GitHub rate limit \(429\); waiting 1s/)
    assert.equal(document.plugins.length, 400)
    assert.equal(audit.pendingReview.length, 0)
  })
}

test('sync records npm package states and the DSH release, and an npm outage keeps the last ones', async t => {
  const fixture = await syncFixture(t, { count: 3, curatedInstall: 'dsh-fixture-plugin' })
  const row = result => result.document.plugins.find(plugin => plugin.id === 'acme/dsh-plugin-0')
  const first = await fixture.sync()
  assert.deepEqual(row(first).npm, { status: 'published', version: '1.2.3' })
  assert.equal(first.document.harness.version, '0.4.0')
  assert.equal(first.document.harness.checkedAt, first.document.generatedAt)
  assert.equal(first.document.plugins.filter(plugin => plugin.npm).length, 1)

  const deprecated = await fixture.sync({ npm: 'deprecated', dsh: '0.5.0-rc.1' })
  assert.deepEqual(row(deprecated).npm, { status: 'deprecated', version: '1.2.3' })
  assert.match(deprecated.stderr, /::warning title=npm install commands need review::missing: none; deprecated: acme\/dsh-plugin-0/)

  const outage = await fixture.sync({ npm: 'down' })
  assert.deepEqual(row(outage).npm, row(deprecated).npm)
  assert.deepEqual(outage.document.harness, deprecated.document.harness)

  const missing = await fixture.sync({ npm: 'missing' })
  assert.deepEqual(row(missing).npm, { status: 'missing', missing: 'package' })
})

test('sync dates a plugin when it first appears and keeps the date after a short absence', async t => {
  const fixture = await syncFixture(t, { count: 10 })
  const sync = scenario => fixture.sync({ ownCommits: true, ...scenario })
  const dates = result => Object.fromEntries(result.document.plugins.filter(plugin => plugin.firstSeenAt).map(plugin => [plugin.id, plugin.firstSeenAt]))
  const initial = await sync({ missingmanifest: ['acme/dsh-plugin-9'] })
  assert.equal(initial.document.plugins.length, 9)
  assert.deepEqual(dates(initial), {})

  const added = await sync()
  assert.deepEqual(dates(added), { 'acme/dsh-plugin-9': added.document.generatedAt })
  assert.deepEqual(added.audit.recentlyRemoved, [])

  const gone = await sync({ missingmanifest: ['acme/dsh-plugin-8', 'acme/dsh-plugin-9'], pushedAt: '2026-09-02T00:00:00Z' })
  assert.deepEqual(dates(gone), {})
  assert.equal(gone.audit.recentlyRemoved.length, 2)

  const back = await sync({ pushedAt: '2026-09-03T00:00:00Z' })
  assert.equal(back.document.plugins.length, 10)
  assert.deepEqual(dates(back), dates(added))
  assert.deepEqual(back.audit.recentlyRemoved, [])
})
