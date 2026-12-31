import assert from 'node:assert/strict'
import test from 'node:test'
import { withDshCompatibility } from '../scripts/dsh-compatibility.mjs'

const commit = 'a'.repeat(40)
const plugin = (id, extra = {}) => ({
  id, name: id, owner: id.split('/')[0], url: `https://github.com/${id.split('#')[0]}`,
  packageName: `@${id.split('/')[0].toLowerCase()}/${id.split(/[/#]/).at(-1)}`, verifiedCommit: commit, ...extra,
})
const entry = (name, url, range, extra = {}) => ({
  name, versions: [{ version: '1.0.0', source: { type: 'git', url, commit, ...extra }, ...(range ? { engines: { dsh: range } } : {}) }],
})
const index = {
  format: 1,
  plugins: [
    entry('@acme/old', 'https://github.com/acme/old', '>=0.2.1-rc.2 <0.3.0'),
    entry('@acme/current', 'https://github.com/ACME/current', '>=0.4.0-rc.1'),
    entry('@acme/next', 'https://github.com/acme/next', '^0.4.0'),
    entry('@acme/silent', 'https://github.com/acme/silent'),
    entry('@acme/child', 'https://github.com/acme/mono', '^0.3.0', { path: 'packages/child' }),
    entry('@acme/moved', 'https://github.com/acme/moved', '^0.3.0', { commit: 'b'.repeat(40) }),
    entry('@acme/renamed', 'https://github.com/acme/other', '^0.3.0'),
  ],
}
const plugins = [
  plugin('acme/old'), plugin('Acme/current'), plugin('acme/next'), plugin('acme/silent'),
  plugin('acme/mono#child', { url: 'https://github.com/acme/mono/tree/main/packages/child' }),
  plugin('acme/moved'), plugin('acme/renamed'), plugin('acme/unlisted'), plugin('acme/bare', { packageName: undefined }),
]
const fields = registry => Object.fromEntries(registry.plugins.map(({ id, dshRange, dshCompatible }) => [id, [dshRange, dshCompatible]]))

test('ranges join only the same repository, directory, commit, and package', () => {
  const registry = { generatedAt: '2026-12-31T00:00:00Z', harness: { version: '0.4.0-rc.2' }, plugins }
  const before = structuredClone(registry)
  const joined = withDshCompatibility(registry, index)
  assert.deepEqual(fields(joined), {
    'acme/old': ['>=0.2.1-rc.2 <0.3.0', false],
    'Acme/current': ['>=0.4.0-rc.1', true],
    // A release candidate precedes its release, so it does not satisfy ^0.4.0.
    'acme/next': ['^0.4.0', false],
    'acme/silent': [undefined, undefined],
    'acme/mono#child': ['^0.3.0', false],
    'acme/moved': [undefined, undefined],
    'acme/renamed': [undefined, undefined],
    'acme/unlisted': [undefined, undefined],
    'acme/bare': [undefined, undefined],
  })
  assert.equal(joined.generatedAt, registry.generatedAt)
  // The published registry must not gain these fields.
  assert.deepEqual(registry, before)
})

test('an npm command is judged by the npm version it installs, not by the repository', () => {
  const npmInstall = 'dsh plugin --profile web add @acme/current@1.0.0'
  const rows = [
    // The index has >=0.4.0-rc.1 for this commit; npm still serves an older build.
    plugin('acme/current', { install: npmInstall, npm: { status: 'published', version: '1.0.0', dshRange: '^0.3.0' } }),
    plugin('acme/current', { install: npmInstall, npm: { status: 'published', version: '1.0.0' } }),
    plugin('acme/current', { install: npmInstall }),
    plugin('acme/current', { install: `dsh plugin --profile web add github:acme/current#${commit}` }),
  ]
  const registry = { harness: { version: '0.4.0-rc.2' }, plugins: rows }
  const before = structuredClone(registry)
  const joined = withDshCompatibility(registry, index)
  assert.deepEqual(joined.plugins.map(({ dshRange, dshCompatible }) => [dshRange, dshCompatible]),
    [['^0.3.0', false], [undefined, undefined], [undefined, undefined], ['>=0.4.0-rc.1', true]])
  // The npm record keeps what pages show and loses the second copy of the range.
  assert.deepEqual(joined.plugins.map(({ npm }) => npm), [{ status: 'published', version: '1.0.0' }, { status: 'published', version: '1.0.0' }, undefined, undefined])
  assert.deepEqual(registry, before)
  // npm commands do not depend on the native index.
  assert.equal(withDshCompatibility(registry, null).plugins[0].dshCompatible, false)
})

test('compatibility stays unknown without a usable harness version or index', () => {
  for (const harness of [undefined, {}, { version: 'latest' }]) {
    const joined = withDshCompatibility({ harness, plugins }, index)
    assert.deepEqual(fields(joined)['acme/old'], ['>=0.2.1-rc.2 <0.3.0', undefined])
    assert.equal(Object.hasOwn(joined.plugins[0], 'dshCompatible'), false)
  }
  for (const missing of [null, undefined, {}, { plugins: [entry('@acme/old', 'https://github.com/acme/old', 'not a range')] }]) {
    assert.deepEqual(withDshCompatibility({ harness: { version: '0.4.0-rc.2' }, plugins }, missing).plugins, plugins)
  }
})
