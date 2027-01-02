import assert from 'node:assert/strict'
import test from 'node:test'
import { checkNpm, DSH_RANGE_MAX_LENGTH, harnessRelease, npmStatusFrom, parseNpmSpec, withNpmStatus } from '../scripts/npm-registry.mjs'

const REGISTRY = 'https://registry.npmjs.org/'
const plugin = (id, spec, extra = {}) => ({ id, install: `dsh plugin --profile web add ${spec}`, ...extra })
const packument = (name, versions = { '1.0.0': {} }, tags = { latest: '1.0.0' }) => ({ name, versions, 'dist-tags': tags })

function registry(packages) {
  const requests = []
  return {
    requests,
    async fetchImpl(url) {
      const name = decodeURIComponent(url.slice(REGISTRY.length))
      requests.push(name)
      const answer = packages[name]
      if (answer instanceof Error) throw answer
      if (typeof answer === 'number') return { ok: false, status: answer }
      return answer ? { ok: true, status: 200, json: async () => answer } : { ok: false, status: 404 }
    },
  }
}

test('only npm install specs name a package', () => {
  assert.deepEqual(parseNpmSpec('dsh-plugin'), { name: 'dsh-plugin' })
  assert.deepEqual(parseNpmSpec('@acme/dsh-plugin'), { name: '@acme/dsh-plugin' })
  assert.deepEqual(parseNpmSpec('@acme/dsh-plugin@0.1.0-rc.11'), { name: '@acme/dsh-plugin', selector: '0.1.0-rc.11' })
  assert.deepEqual(parseNpmSpec('dsh-plugin@latest'), { name: 'dsh-plugin', selector: 'latest' })
  for (const spec of ['github:acme/plugin', 'github:acme/plugin#path:/a', 'acme/plugin', './plugin', 'file:../plugin',
    'https://github.com/acme/plugin/archive/main.tar.gz', 'git+https://github.com/acme/plugin.git', '', undefined]) {
    assert.equal(parseNpmSpec(spec), null, String(spec))
  }
})

test('the status describes the version the command installs', () => {
  const body = packument('p', { '1.0.0': { deprecated: 'Use 2' }, '1.1.0': {}, '2.0.0': {} }, { latest: '2.0.0', old: '1.0.0' })
  assert.deepEqual(npmStatusFrom(body), { status: 'published', version: '2.0.0' })
  assert.deepEqual(npmStatusFrom(body, 'old'), { status: 'deprecated', version: '1.0.0' })
  assert.deepEqual(npmStatusFrom(body, '1.0.0'), { status: 'deprecated', version: '1.0.0' })
  assert.deepEqual(npmStatusFrom(body, '^1.0.0'), { status: 'published', version: '1.1.0' })
  assert.deepEqual(npmStatusFrom(body, '3.0.0'), { status: 'missing', missing: 'version' })
  assert.deepEqual(npmStatusFrom(body, 'next'), { status: 'missing', missing: 'version' })
  // npm keeps answering for a package whose versions were all withdrawn.
  assert.deepEqual(npmStatusFrom({ name: 'p' }), { status: 'missing', missing: 'package' })
})

test('the DSH range is the one the selected version declares', () => {
  const range = (manifest, selector) => npmStatusFrom(packument('p', { '1.0.0': { engines: { dsh: '^0.3.0' } }, '2.0.0': manifest }, { latest: '2.0.0' }), selector).dshRange
  assert.equal(range({ engines: { node: '>=22', dsh: ' >=0.4.0-rc.1 ' } }), '>=0.4.0-rc.1')
  assert.equal(range({ engines: { dsh: '^0.4.0' } }, '1.0.0'), '^0.3.0')
  assert.equal(range({ engines: { dsh: '^0.4.0' }, deprecated: 'Use 3' }), '^0.4.0')
  // Without engines.dsh, DSH goes by the peer dependencies on its own packages.
  assert.equal(range({ peerDependencies: { '@deepseek-ai/dsh-tools': '^0.4.0', react: '19' } }), '^0.4.0')
  const union = extra => '0.4.0 || '.repeat(Math.floor((DSH_RANGE_MAX_LENGTH - 5) / 9) + extra) + '0.4.0'
  assert.equal(range({ engines: { dsh: union(0) } }), union(0))
  for (const manifest of [{}, { engines: { node: '>=22' } }, { engines: ['node >= 0.6'] }, { engines: { dsh: 4 } },
    { engines: { dsh: '' } }, { engines: { dsh: '*' } }, { engines: { dsh: 'the newest' } }, { engines: { dsh: 'workspace:^' } }, { engines: { dsh: union(1) } }]) {
    assert.equal(range(manifest), undefined, JSON.stringify(manifest).slice(0, 80))
  }
})

test('one request per package, and other install sources are left alone', async () => {
  const { fetchImpl, requests } = registry({ 'dsh-one': packument('dsh-one'), '@acme/two': packument('@acme/two') })
  const git = plugin('a/git', 'github:a/git')
  const { plugins, stats } = await withNpmStatus([plugin('a/one', 'dsh-one'), plugin('b/one', 'dsh-one@1.0.0'), plugin('a/two', '@acme/two'), git], { fetchImpl })
  assert.deepEqual(requests.sort(), ['@acme/two', 'dsh-one'])
  assert.deepEqual(plugins.map(row => row.npm?.status), ['published', 'published', 'published', undefined])
  assert.equal(plugins[3], git)
  assert.equal(stats.packages, 3)
})

test('an unanswered package keeps its earlier status only while the command is unchanged', async () => {
  const npm = { status: 'deprecated', version: '1.0.0', dshRange: '^0.4.0-rc.1' }
  const previous = { plugins: [plugin('A/one', 'dsh-one', { npm }), plugin('a/two', 'dsh-two', { npm }), plugin('a/three', 'dsh-three')] }
  const { fetchImpl } = registry({ 'dsh-one': 503, 'dsh-new-two': new TypeError('fetch failed'), 'dsh-three': { name: 'another-package' } })
  const { plugins, stats } = await withNpmStatus(
    [plugin('a/one', 'dsh-one'), plugin('a/two', 'dsh-new-two'), plugin('a/three', 'dsh-three')], { previous, fetchImpl })
  assert.deepEqual(plugins.map(row => row.npm), [npm, undefined, undefined])
  assert.equal(stats.unanswered, 3)
})

test('an npm outage stops the checks early instead of trying every package', async () => {
  const rows = Array.from({ length: 200 }, (_, index) => plugin(`a/${index}`, `dsh-${index}`))
  let requests = 0
  const { stats } = await withNpmStatus(rows, { fetchImpl: async () => { requests += 1; throw new TypeError('fetch failed') } })
  assert.equal(stats.unanswered, 200)
  assert.ok(requests < 50, `${requests} requests`)
})

test('a slow npm cannot hold the sync beyond its time budget', async () => {
  const hang = (_, { signal }) => new Promise((resolve, reject) => {
    const keepAlive = setInterval(() => {}, 1_000)
    signal.addEventListener('abort', () => { clearInterval(keepAlive); reject(signal.reason) })
  })
  const { plugins } = await withNpmStatus([plugin('a/one', 'dsh-one'), plugin('a/two', 'dsh-two')], { fetchImpl: hang, budgetMs: 30 })
  assert.deepEqual(plugins.map(row => row.npm), [undefined, undefined])
})

test('many packages missing at once is not believed', async () => {
  const rows = Array.from({ length: 20 }, (_, index) => plugin(`a/${index}`, `dsh-${index}`))
  const published = Object.fromEntries(rows.map((_, index) => [`dsh-${index}`, packument(`dsh-${index}`)]))
  const npm = { status: 'published', version: '1.0.0' }
  const previous = { plugins: rows.map(row => ({ ...row, npm })) }
  const all = await withNpmStatus(rows, { previous, fetchImpl: registry({}).fetchImpl })
  assert.ok(all.plugins.every(row => row.npm.status === 'published'))
  const { 'dsh-3': withdrawn, ...rest } = published
  const one = await withNpmStatus(rows, { previous, fetchImpl: registry(rest).fetchImpl })
  assert.deepEqual(one.stats.missing, ['a/3'])
  assert.deepEqual(one.plugins[3].npm, { status: 'missing', missing: 'package' })
})

test('the sync log tells a vanished package from a vanished version', async t => {
  t.mock.method(console, 'log', () => {})
  const warn = t.mock.method(console, 'warn', () => {})
  const { fetchImpl } = registry({ 'dsh-old': packument('dsh-old'), '@deepseek-ai/dsh': 404, '-/package/@deepseek-ai/dsh/dist-tags': { latest: '0.4.0-rc.2' } })
  await checkNpm([plugin('a/gone', 'dsh-gone'), plugin('a/old', 'dsh-old@0.9.0')], { fetchImpl })
  assert.match(warn.mock.calls.at(-1).arguments[0], /missing: a\/gone, a\/old \(only this version\); deprecated: none/)
})

test('the DSH release falls back to the previous record', async t => {
  t.mock.method(console, 'warn', () => {})
  const previous = { harness: { version: '0.3.0', checkedAt: '2026-01-01T00:00:00.000Z' } }
  const answer = body => ({ previous, checkedAt: '2026-02-01T00:00:00.000Z', fetchImpl: async () => ({ ok: true, status: 200, json: async () => body }) })
  assert.deepEqual(await harnessRelease(answer({ latest: '0.4.0-rc.2', next: '0.5.0' })), { version: '0.4.0-rc.2', checkedAt: '2026-02-01T00:00:00.000Z' })
  assert.equal(await harnessRelease(answer({ latest: 'not-a-version' })), previous.harness)
  assert.equal(await harnessRelease({ previous, fetchImpl: async () => { throw new TypeError('fetch failed') } }), previous.harness)
  assert.equal(await harnessRelease({ fetchImpl: async () => ({ ok: false, status: 404 }) }), undefined)
})
