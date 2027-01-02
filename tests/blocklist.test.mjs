import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pluginShardFilename } from '../assets/plugin-route.js'
import { withoutBlocked } from '../scripts/blocklist.mjs'
import { generateSeoFiles } from '../scripts/generate-seo.mjs'
import { applyGovernance } from '../scripts/registry-core.mjs'

const plugin = (id, overrides = {}) => ({
  id, name: id.split(/[/#]/).at(-1), owner: id.split('/')[0], url: `https://github.com/${id.split('#')[0]}`,
  description: { zh: '简介', en: 'About' }, category: 'tools', stars: 1, forks: 0, topics: [], source: 'discovered',
  trustLevel: 'manifest_verified', pushedAt: '2026-12-01T00:00:00Z',
  verification: { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' }, ...overrides,
})
const entry = id => ({ name: id.replace(/\W/g, '-').toLowerCase(), repository: { url: `https://github.com/${id}` }, versions: [] })
const plugins = [plugin('Acme/Tool', { source: 'curated' }), plugin('Acme/Tool#child'), plugin('Acme/other'), plugin('bob/tool')]
const candidate = (id, reason) => ({ ...plugin(id), trustLevel: 'pending_review', reason })
const snapshot = {
  registry: {
    schemaVersion: 2, generatedAt: '2026-12-31T00:00:00Z', categories: { tools: { zh: '工具', en: 'Tools' } }, plugins,
    stats: {
      published: 4, curated: 1, curatedSource: 2, automaticallyDiscovered: 3, patchFilesConfirmed: 4,
      pendingReview: 3, patchRejected: 1, manifestRejected: 2, quarantined: 1, discoveryMode: 'complete', manifestValidationVersion: 3,
    },
  },
  index: { format: 1, plugins: [entry('Acme/Tool'), entry('Acme/other')] },
  audit: {
    stats: { pendingReview: 3, quarantined: 1 },
    pendingReview: [candidate('Eve/half', 'dsh.bundle.patch does not resolve'), candidate('Eve/none', 'package.json'), candidate('bob/draft', 'package.json')],
    quarantined: [{ id: 'Old/Blocked', url: 'https://github.com/Old/Blocked', trustLevel: 'quarantined', reason: 'Copy' }],
  },
}
const blocklist = { repositories: [
  { repo: 'old/blocked', reason: 'Copy' }, { repo: 'acme/tool', reason: 'Withdrawn' }, { repo: 'EVE/half', reason: 'Copy' }, { repo: 'gone/away' },
] }

test('blocked repositories leave the rows, the index, the candidates and every count that includes them', () => {
  const { registry, index, audit, blocked } = withoutBlocked(snapshot, blocklist)
  assert.deepEqual(registry.plugins, applyGovernance(plugins, blocklist).plugins)
  assert.deepEqual(registry.plugins.map(({ id }) => id), ['Acme/other', 'bob/tool'])
  assert.deepEqual(registry.stats, {
    published: 2, curated: 0, curatedSource: 1, automaticallyDiscovered: 2, patchFilesConfirmed: 2,
    pendingReview: 2, patchRejected: 0, manifestRejected: 2, quarantined: 4, discoveryMode: 'complete', manifestValidationVersion: 3,
  })
  assert.deepEqual(index.plugins, [entry('Acme/other')])
  assert.deepEqual(audit.pendingReview.map(({ id }) => id), ['Eve/none', 'bob/draft'])
  assert.deepEqual(audit.quarantined.map(({ id, reason }) => `${id}: ${reason}`),
    ['Old/Blocked: Copy', 'Eve/half: Copy', 'Acme/Tool: Withdrawn', 'Acme/Tool#child: Withdrawn'])
  assert.deepEqual(audit.stats, { pendingReview: audit.pendingReview.length, quarantined: audit.quarantined.length })
  // Rules in _redirects compare letter case: use the address that was published.
  assert.deepEqual(blocked, ['Old/Blocked', 'Acme/Tool', 'Eve/half', 'gone/away'])
})

test('a snapshot without blocked rows stays as it is', () => {
  const result = withoutBlocked(snapshot, { repositories: [{ repo: 'old/blocked' }] })
  assert.equal(result.registry, snapshot.registry)
  assert.equal(result.index, snapshot.index)
  assert.equal(result.audit, snapshot.audit)
  assert.deepEqual(result.blocked, ['Old/Blocked'])
})

test('a newly blocked repository disappears from every file of the next build', async t => {
  const root = await mkdtemp(join(tmpdir(), 'blocklist-build-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const distDir = join(root, 'dist')
  await mkdir(join(distDir, 'data'), { recursive: true })
  const write = (path, value) => writeFile(join(root, path), JSON.stringify(value))
  await write('plugins.json', snapshot.registry)
  await write('blocklist.json', blocklist)
  await write('dist/data/plugin-index.json', snapshot.index)
  await write('dist/data/registry-audit.json', snapshot.audit)
  for (const page of ['index.html', 'dashboard.html', 'plugin-detail.html']) {
    const source = await readFile(new URL(`../${page}`, import.meta.url), 'utf8')
    await writeFile(join(distDir, page), source.replace(/<link rel="stylesheet"[^>]*>|<script type="module"[^>]*><\/script>/g, ''))
  }
  await generateSeoFiles({ distDir, registryPath: join(root, 'plugins.json'), blocklistPath: join(root, 'blocklist.json'), homepage: 'https://example.com/' })

  const read = path => readFile(join(distDir, path), 'utf8')
  const published = JSON.parse(await read('data/plugins.json'))
  assert.equal(published.plugins.length, published.stats.published)
  for (const path of ['index.html', 'dashboard.html', 'sitemap-1.xml', 'data/plugins.json', 'data/plugin-index.json',
    /data-registry-src="([^"]+)"/.exec(await read('index.html'))[1], `data/plugin-shards/${pluginShardFilename('acme/tool')}.json`]) {
    const text = await read(path)
    assert.doesNotMatch(text, /Acme\/Tool/i, path)
  }
  assert.match(await read('sitemap-1.xml'), /Acme\/other/)
  assert.equal(JSON.parse(await read('data/registry-audit.json')).quarantined.length, published.stats.quarantined)
  assert.match(await read('_redirects'), /\n\/plugins\/Acme\/Tool\/\* \/404 302\n/)
  await assert.rejects(read('plugins/Acme/Tool/index.html'), { code: 'ENOENT' })
  await read('plugins/Acme/other/index.html')
})
