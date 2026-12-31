import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('the curated catalog is vendored into the repository as the sync source', async () => {
  const curated = JSON.parse(await readFile('sources/curated.json', 'utf8'))
  assert.ok(Array.isArray(curated.plugins) && curated.plugins.length > 0)
  const sync = await readFile('scripts/sync-plugins.mjs', 'utf8')
  assert.match(sync, /sources\/curated\.json/)
  const loadCurated = sync.slice(sync.indexOf('async function loadCurated()'), sync.indexOf('export function communityRepositoryCandidates'))
  assert.match(loadCurated, /readFile\(CURATED_SOURCE/)
  assert.doesNotMatch(loadCurated, /fetch/)
})

test('every vendored curated entry resolves to a GitHub repository with install data', async () => {
  const curated = JSON.parse(await readFile('sources/curated.json', 'utf8'))
  for (const plugin of curated.plugins) {
    assert.match(plugin.url, /^https:\/\/github\.com\/[^/]+\/[^/]+/)
    assert.equal(typeof plugin.name, 'string')
    assert.match(plugin.install, /^dsh plugin --profile /)
    assert.match(plugin.icon, /^https:\/\/(?:github\.com|avatars\.githubusercontent\.com)\//)
  }
})

test('vendored override keys match the lowercase IDs used by applyGovernance', async () => {
  const overrides = JSON.parse(await readFile('sources/overrides.json', 'utf8'))
  for (const key of Object.keys(overrides.plugins)) {
    assert.equal(key, key.toLowerCase(), `Unreachable override key: ${key}`)
  }
})

test('FinShield uses its Desktop package and license and stays out of Web Discover', async () => {
  const { normalizeCurated, applyGovernance, toPublicPlugin, bundleDirectoryFromUrl } = await import('../scripts/registry-core.mjs')
  const { exportPluginIndex } = await import('../scripts/export-plugin-index.mjs')
  const curated = JSON.parse(await readFile('sources/curated.json', 'utf8'))
  const overrides = JSON.parse(await readFile('sources/overrides.json', 'utf8'))
  const source = curated.plugins.find(row => row.id === 'finogeeks/finsafe#dsh')
  assert.equal(bundleDirectoryFromUrl(source.url), 'integrations/dsh')
  const child = normalizeCurated(source, { license: 'NOASSERTION' }, {
    checked: true, manifestShapeValid: true, patchExists: true, profile: 'web', verifiedCommit: 'a'.repeat(40),
  })
  const plugin = toPublicPlugin(applyGovernance([child], {}, overrides).plugins[0])
  assert.equal(plugin.origin, 'issue')
  assert.equal(plugin.license, 'SEE LICENSE IN LICENSE.rtf')
  assert.equal(plugin.profile, 'desktop')
  assert.equal(plugin.install, 'dsh plugin --profile desktop add @finogeeks2026/finshield-dsh@0.12.10')
  const result = await exportPluginIndex({ snapshot: { plugins: [plugin] }, fetchImpl: () => assert.fail('no Web export') })
  assert.deepEqual(result.stats.skipped, { not_web: 1 })
})

test('Presentation Coach uses its built Web package, not the source-only Git checkout', async () => {
  const { normalizeDiscovered, applyGovernance, toPublicPlugin } = await import('../scripts/registry-core.mjs')
  const { exportPluginIndex } = await import('../scripts/export-plugin-index.mjs')
  const overrides = JSON.parse(await readFile('sources/overrides.json', 'utf8'))
  const id = 'gqy20/dsh-presentation-coach'
  const repo = { full_name: id, html_url: 'https://github.com/' + id }
  const publish = rows => applyGovernance(rows, {}, overrides).plugins.map(toPublicPlugin)
  for (const sha of ['a'.repeat(40), 'b'.repeat(40)]) {
    const root = normalizeDiscovered(repo, true, true, sha, { packageName: '@' + id })
    const child = normalizeDiscovered(repo, true, true, sha, {
      directory: 'packages/other', url: repo.html_url + '/tree/main/packages/other',
      packageName: '@gqy20/other', spec: 'github:' + id + '#path:/packages/other',
    })
    const [plugin, sibling] = publish([root, child])
    assert.equal(plugin.install, 'dsh plugin --profile web add @gqy20/dsh-presentation-coach@0.5.5')
    assert.match(plugin.description.zh, /源码.*构建/)
    assert.match(plugin.description.en, /build.*source/i)
    assert.equal(plugin.verifiedCommit, sha)
    assert.deepEqual(plugin.verification, root.verification)
    assert.deepEqual(sibling, toPublicPlugin(child))
    const result = await exportPluginIndex({
      snapshot: { plugins: [plugin] },
      fetchImpl: () => assert.fail('do not export the Git checkout'),
    })
    assert.deepEqual(result.stats.skipped, { not_github: 1 })
    assert.deepEqual(result.index.plugins, [])
  }
})
