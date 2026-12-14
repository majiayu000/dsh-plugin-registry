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
