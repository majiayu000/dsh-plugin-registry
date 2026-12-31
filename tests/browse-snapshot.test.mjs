import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { BROWSE_PLUGIN_FIELDS, fromBrowseDocument, loadBrowseRegistry, loadBrowseView, toBrowseDocument } from '../assets/browse-snapshot.js'
import { classifyLowSignal, partitionListing } from '../assets/listing-quality.js'
import { orderPlugins, PLUGIN_SORTS } from '../assets/plugin-order.js'
import { computeRankingScore } from '../assets/registry-ranking.js'
import { createBrowseSnapshot, createBrowseViews } from '../scripts/browse-files.mjs'
import { prerenderRegistryHome } from '../scripts/prerender-pages.mjs'

const verification = { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' }

function plugin(i, extra = {}) {
  return {
    id: `acme/tool-${i}`, name: `tool-${i}`, owner: 'acme', url: `https://github.com/acme/tool-${i}`,
    description: { zh: '猫🧰'.repeat(16), en: '猫🧰'.repeat(16) }, category: i % 2 ? 'tools' : 'memory', stars: i, forks: 0,
    language: 'TypeScript', license: 'MIT', latestRelease: null, pushedAt: '2026-12-18T01:02:03Z', addedAt: null,
    source: 'discovered', trustLevel: 'manifest_verified', verification, install: 'dsh plugin --profile web add x',
    profile: 'web', packageName: `tool-${i}`, topics: ['dsh-plugin'], verifiedCommit: String(i).padStart(40, '0'),
    icon: 'https://avatars.githubusercontent.com/u/12345?u=0123abcd&v=4', ...extra,
  }
}

const registry = {
  generatedAt: '2026-12-18T00:00:00Z',
  categories: { tools: { zh: '工具', en: 'Tools' }, memory: { zh: '记忆', en: 'Memory' } },
  stats: { published: 8 },
  plugins: Array.from({ length: 8 }, (_, i) => plugin(i)),
}

// Everything the list, filters and ranking read from the complete registry.
function projected(entry) {
  const minute = value => value?.includes('T') ? value.slice(0, 16) + 'Z' : value ?? null
  return {
    ...Object.fromEntries(BROWSE_PLUGIN_FIELDS.map(field => [field, entry[field] ?? null])),
    pushedAt: minute(entry.pushedAt), addedAt: minute(entry.addedAt), firstSeenAt: minute(entry.firstSeenAt),
    latestRelease: entry.latestRelease ? { tag: entry.latestRelease.tag ?? null, publishedAt: minute(entry.latestRelease.publishedAt) } : null,
    icon: entry.icon?.replace('u=0123abcd&', '') ?? null,
    commitVerified: /^[0-9a-f]{40}$/.test(entry.verifiedCommit || ''),
  }
}

function transport(snapshot, mutate = (name, text) => text) {
  const publicBase = 'https://example.com/subpath/data/'
  const files = new Map([snapshot, ...(snapshot.parts || []), ...(snapshot.files || [])].map(file => [file.filename, file.text]))
  const calls = []
  return {
    url: new URL(snapshot.filename || snapshot.files[0].filename, publicBase),
    calls,
    async fetcher(url, options) {
      assert.equal(new URL('./', url).href, publicBase)
      assert.equal(options.cache, 'force-cache')
      const name = url.pathname.split('/').at(-1)
      calls.push(name)
      const contents = mutate(name, files.get(name))
      return contents === undefined ? new Response(null, { status: 404 }) : new Response(contents)
    },
  }
}

test('the columnar document returns every browse field, whether a value is regular or not', () => {
  const plugins = [
    plugin(0),
    plugin(1, {
      id: 'Acme/Mono#packages/cli', name: 'Display Name', owner: 'Other', packageName: '@acme/cli', profile: 'desktop',
      description: { zh: '中文', en: 'English' }, topics: ['工具', null, 'dsh'], language: null, license: '',
      latestRelease: { tag: 'v1', publishedAt: '2026-12-01T10:20:30Z' }, addedAt: '2026-12-02',
      firstSeenAt: '2026-12-03T04:05:06.789Z', special: true, recommendationSource: 'x', origin: 'issue', source: 'curated',
      icon: 'https://github.com/acme.png?size=96', npm: { status: 'published', version: '1.2.3' },
      dshRange: '>=0.3.0', dshCompatible: false, verifiedCommit: 'not-a-commit',
    }),
    plugin(2, { packageName: null, description: { zh: '', en: '' }, topics: [], icon: '', forks: null, dshCompatible: true, latestRelease: { tag: 'v2', publishedAt: null } }),
    plugin(3, { icon: 'https://avatars.githubusercontent.com/u/12345?v=4&s=120', description: null, topics: undefined }),
  ]
  const text = JSON.stringify(toBrowseDocument({ ...registry, plugins }))
  const restored = fromBrowseDocument(JSON.parse(text))
  assert.equal(restored.schemaVersion, 2)
  assert.deepEqual(restored.categories, registry.categories)
  assert.deepEqual(restored.plugins.map(({ lowSignal, ...rest }) => rest), plugins.map(projected))
  assert.doesNotMatch(text, /dsh plugin --profile/)
})

test('fields that a snapshot does not have yet read as empty', () => {
  const [entry] = fromBrowseDocument(toBrowseDocument({ ...registry, plugins: [plugin(1)] })).plugins
  for (const field of ['npm', 'dshRange', 'dshCompatible', 'firstSeenAt', 'special']) assert.equal(entry[field], null)
  const older = toBrowseDocument(registry)
  delete older.columns.npm
  assert.equal(fromBrowseDocument(older).plugins[0].npm, null)
})

test('low-signal results and scores survive without the commits themselves', () => {
  const commit = 'a'.repeat(40)
  const bulk = Array.from({ length: 50 }, (_, i) => plugin(i, { id: `farm/p${i}`, owner: 'farm', stars: 0 }))
  const plugins = [
    ...bulk, plugin(60, { verifiedCommit: commit, stars: 9 }),
    plugin(61, { id: 'copy/tool', owner: 'copy', verifiedCommit: commit, stars: 1, description: { zh: 'b', en: 'b' } }),
    plugin(62, { verifiedCommit: null, description: { zh: 'c', en: 'c' } }),
  ]
  const text = JSON.stringify(toBrowseDocument({ ...registry, plugins }))
  assert.ok(!text.includes(commit))
  const restored = fromBrowseDocument(JSON.parse(text)).plugins
  const expected = classifyLowSignal(plugins)
  assert.ok(expected.size > 50 && expected.has('copy/tool'))
  const actual = partitionListing(restored)
  assert.deepEqual(new Map([...actual.reasons].sort()), new Map([...expected].sort()))
  assert.deepEqual(actual.standard.map(entry => entry.id), partitionListing(plugins).standard.map(entry => entry.id))
  const now = Date.parse('2026-12-19T00:00:00Z')
  plugins.forEach((entry, i) => assert.ok(Math.abs(computeRankingScore(entry, { now }).score - computeRankingScore(restored[i], { now }).score) < 1e-4))
})

test('one document is used up to the UTF-8 limit and ordered parts one byte above it', async () => {
  const expected = fromBrowseDocument(toBrowseDocument(registry))
  const max = Buffer.byteLength(JSON.stringify(toBrowseDocument(registry)))
  const small = createBrowseSnapshot(registry, { maxBytes: max, partBytes: 1600 })
  assert.match(small.filename, /^browse-[0-9a-f]{12}\.json$/)
  assert.equal(small.parts, undefined)
  const direct = transport(small)
  assert.deepEqual(await loadBrowseRegistry(direct.url, direct.fetcher), expected)
  assert.equal(direct.calls.length, 1)

  const split = createBrowseSnapshot(registry, { maxBytes: max - 1, partBytes: 1600 })
  assert(split.parts.length > 1)
  assert(split.parts.every(part => Buffer.byteLength(part.text) <= 1600))
  assert(Buffer.byteLength(split.text) <= max - 1)
  assert.deepEqual(split, createBrowseSnapshot(registry, { maxBytes: max - 1, partBytes: 1600 }))
  const files = transport(split)
  assert.deepEqual(await loadBrowseRegistry(files.url, files.fetcher), expected)
  assert.deepEqual(files.calls, [split.filename, ...split.parts.map(part => part.filename)])
})

test('parts download side by side and keep their order when the last one arrives first', async () => {
  const split = createBrowseSnapshot(registry, { maxBytes: 2300, partBytes: 1600 })
  const files = transport(split)
  const waiting = []
  const loaded = loadBrowseRegistry(files.url, async (url, options) => {
    const response = await files.fetcher(url, options)
    if (files.calls.length > 1) await new Promise(resolve => {
      waiting.push(resolve)
      if (waiting.length === split.parts.length) waiting.reverse().forEach(release => release())
    })
    return response
  })
  assert.deepEqual((await loaded).plugins.map(entry => entry.id), registry.plugins.map(entry => entry.id))
})

test('browse refuses missing, corrupted, or incomplete parts instead of returning partial rows', async () => {
  const snapshot = createBrowseSnapshot(registry, { maxBytes: 2300, partBytes: 1600 })
  const tail = snapshot.parts.at(-1).filename
  const changed = (edit) => transport(snapshot, (name, text) => {
    if (name !== snapshot.filename) return text
    const manifest = JSON.parse(text)
    edit(manifest)
    return JSON.stringify(manifest)
  })
  const missing = transport(snapshot, (name, text) => name === tail ? undefined : text)
  await assert.rejects(loadBrowseRegistry(missing.url, missing.fetcher), error => /Browse part HTTP 404/.test(error.message) && error.status === 404)
  const corrupt = transport(snapshot, (name, text) => name === tail ? text.replace('tool-7', 'tool-9') : text)
  await assert.rejects(loadBrowseRegistry(corrupt.url, corrupt.fetcher), /checksum mismatch/)
  const incomplete = changed(manifest => manifest.parts.pop())
  await assert.rejects(loadBrowseRegistry(incomplete.url, incomplete.fetcher), /Incomplete browse snapshot/)
  const external = changed(manifest => { manifest.parts[0].filename = '../other.json' })
  await assert.rejects(loadBrowseRegistry(external.url, external.fetcher), /Invalid browse part reference/)
  assert.equal(external.calls.length, 1)
  const wrongCount = changed(manifest => { manifest.parts[0].count += 1; manifest.count += 1 })
  await assert.rejects(loadBrowseRegistry(wrongCount.url, wrongCount.fetcher), /Invalid browse part rows/)
  assert.throws(() => fromBrowseDocument({ schemaVersion: 4 }), /Invalid browse snapshot/)
  const short = toBrowseDocument(registry)
  short.columns.stars.pop()
  assert.throws(() => fromBrowseDocument(short), /Invalid browse column stars/)
})

test('documents from earlier builds, whole or in parts, still load', async () => {
  const { createHash } = await import('node:crypto')
  const fields = ['id', 'name', 'stars', 'verifiedCommit']
  const rows = registry.plugins.map(entry => fields.map(field => entry[field]))
  const head = { generatedAt: registry.generatedAt, categories: registry.categories, stats: registry.stats, fields }
  const expected = registry.plugins.map(entry => Object.fromEntries(fields.map(field => [field, entry[field]])))
  const whole = transport({ filename: 'browse-aaaaaaaaaaaa.json', text: JSON.stringify({ schemaVersion: 1, ...head, plugins: rows }) })
  const first = await loadBrowseRegistry(whole.url, whole.fetcher)
  assert.deepEqual(first.plugins, expected)
  // Without recorded results, low-signal entries are classified on the page.
  assert.equal(partitionListing(first.plugins).standard.length, 8)

  const parts = [rows.slice(0, 5), rows.slice(5)].map(slice => {
    const text = JSON.stringify(slice)
    return { filename: `browse-part-${createHash('sha256').update(text).digest('hex')}.json`, count: slice.length, text }
  })
  const split = transport({
    filename: 'browse-bbbbbbbbbbbb.json', parts,
    text: JSON.stringify({ schemaVersion: 2, ...head, count: 8, parts: parts.map(({ filename, count }) => ({ filename, count })) }),
  })
  assert.deepEqual((await loadBrowseRegistry(split.url, split.fetcher)).plugins, expected)
})

test('a list above the Pages cap keeps all rows while every deployed part stays below it', async () => {
  const large = {
    ...registry,
    plugins: Array.from({ length: 34300 }, (_, i) => plugin(i, { description: { zh: `${i}猫🧰x`.repeat(48), en: `${i}猫🧰y`.repeat(48) } })),
  }
  assert(Buffer.byteLength(JSON.stringify(toBrowseDocument(large, new Map()))) > 25 * 1024 * 1024)
  const snapshot = createBrowseSnapshot(large)
  assert(snapshot.parts.length >= 3)
  assert(snapshot.parts.every(part => Buffer.byteLength(part.text) <= 12 * 1024 * 1024))
  const files = transport(snapshot)
  const loaded = await loadBrowseRegistry(files.url, files.fetcher)
  assert.equal(loaded.plugins.length, 34300)
  assert.equal(loaded.plugins.at(-1).description.en, large.plugins.at(-1).description.en)
  assert.throws(() => createBrowseSnapshot({
    ...registry, plugins: [plugin(1, { description: { zh: '猫'.repeat(1000), en: '' } })],
  }, { maxBytes: 2048 }), /A browse row exceeds/)
})

test('views hold the start of every category in every order, with the size of the whole list', async () => {
  const hidden = Array.from({ length: 50 }, (_, i) => plugin(i, { id: `farm/p${i}`, owner: 'farm', stars: 0, category: 'tools' }))
  const listed = Array.from({ length: 30 }, (_, i) => plugin(i + 100, {
    owner: `owner-${i % 7}`, id: `owner-${i % 7}/tool-${i}`, forks: 90 - i, category: i % 3 ? 'tools' : 'memory',
    pushedAt: `2026-12-${String(i % 28 + 1).padStart(2, '0')}T00:00:00Z`, addedAt: i % 4 ? null : `2026-11-${String(i % 28 + 1).padStart(2, '0')}`,
  }))
  const source = { ...registry, plugins: [...hidden, ...listed] }
  const views = createBrowseViews(source, { rows: 10 })
  assert.match(views.prefix, /^browse-[0-9a-f]{12}$/)
  assert.equal(views.files.length, 3 * PLUGIN_SORTS.length)
  assert.deepEqual(views, createBrowseViews(source, { rows: 10 }))
  assert.notEqual(views.prefix, createBrowseViews({ ...source, plugins: source.plugins.slice(1) }, { rows: 10 }).prefix)

  const files = transport(views)
  for (const category of ['all', 'tools', 'memory']) {
    const pool = listed.filter(entry => category === 'all' || entry.category === category)
    for (const sort of PLUGIN_SORTS) {
      const view = await loadBrowseView(new URL(`${views.prefix}-${category}-${sort}.json`, files.url), files.fetcher)
      assert.deepEqual(view.plugins.map(entry => entry.id), orderPlugins(pool, sort, source).slice(0, 10).map(entry => entry.id), `${category} ${sort}`)
      assert.equal(view.total, pool.length)
      assert.equal(view.hidden, category === 'memory' ? 0 : 50)
      assert.deepEqual(view.categories, registry.categories)
      assert.ok(view.plugins.every(entry => entry.lowSignal === null))
    }
  }
  await assert.rejects(loadBrowseView(new URL('browse-000000000000-all-stars.json', files.url), files.fetcher), /Browse view HTTP 404/)
})

test('the complete data continues every first screen in the same order, however late it is opened', async t => {
  // Pushes and releases seconds apart, and new listings whose score falls every day.
  const listed = Array.from({ length: 60 }, (_, i) => plugin(i, {
    id: `owner-${i}/tool-${i}`, owner: `owner-${i}`, stars: (i * 37) % 60 * (i % 5 ? 3 : 400), forks: i % 9, category: i % 3 ? 'tools' : 'memory',
    pushedAt: `2026-12-${18 - i % 2}T10:0${i % 3}:${String((i * 7) % 60).padStart(2, '0')}Z`,
    latestRelease: i % 4 ? null : { tag: 'v1', publishedAt: `2026-12-${10 + i % 8}T09:30:${String((i * 11) % 60).padStart(2, '0')}Z` },
    addedAt: i % 5 ? null : `2026-12-${String(i % 18 + 1).padStart(2, '0')}`,
  }))
  // Equal but for the second of the last push, which only the build knows.
  listed.push(...['05', '50'].map((second, i) => plugin(100 + i, {
    id: `twin-${i}/tool`, owner: `twin-${i}`, stars: 900, category: 'tools', pushedAt: `2026-12-17T08:00:${second}Z`,
  })))
  const source = { ...registry, generatedAt: '2026-12-18T12:00:00.000Z', plugins: listed }
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T12:05:00Z') })
  const views = createBrowseViews(source, { rows: 40 }), files = transport(views)
  const home = prerenderRegistryHome('<div id="list"></div>', source, 'browse.json', 'https://example.com/')

  t.mock.timers.setTime(Date.parse('2026-12-28T12:00:00Z'))
  const snapshot = transport(createBrowseSnapshot(source))
  const complete = await loadBrowseRegistry(snapshot.url, snapshot.fetcher)
  const { standard } = partitionListing(complete.plugins)
  const ids = plugins => plugins.map(entry => entry.id)
  for (const category of ['all', 'tools', 'memory']) {
    const pool = standard.filter(entry => category === 'all' || entry.category === category)
    for (const sort of PLUGIN_SORTS) {
      const view = await loadBrowseView(new URL(`${views.prefix}-${category}-${sort}.json`, files.url), files.fetcher)
      assert.deepEqual(ids(view.plugins), ids(orderPlugins(pool, sort, complete)).slice(0, view.plugins.length), `${category} ${sort}`)
    }
  }
  assert.deepEqual([...home.matchAll(/data-install-plugin="([^"]+)"/g)].map(match => match[1]), ids(orderPlugins(standard, 'relevance', complete)).slice(0, 8))
})

test('the sort menu offers exactly the orders that have first-screen files', async () => {
  const menu = (await readFile('index.html', 'utf8')).match(/<select[^>]* id="sort"[\s\S]*?<\/select>/)[0]
  assert.deepEqual([...menu.matchAll(/value="([^"]+)"/g)].map(match => match[1]), PLUGIN_SORTS)
})

test('recently listed prefers the review date and falls back to the first discovery', () => {
  const ids = orderPlugins([
    plugin(1, { addedAt: null, firstSeenAt: '2026-12-20T08:00Z' }), plugin(2, { addedAt: '2026-12-21', firstSeenAt: '2026-01-01T00:00Z' }),
    plugin(3), plugin(4, { addedAt: '2026-12-19' }),
  ], 'added').map(entry => entry.id)
  assert.deepEqual(ids, ['acme/tool-2', 'acme/tool-1', 'acme/tool-4', 'acme/tool-3'])
})
