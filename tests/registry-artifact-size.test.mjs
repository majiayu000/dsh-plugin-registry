import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import test from 'node:test'
import { parseMarketIndex } from '@deepseek-ai/dsh-plugin-market-index'
import { onRequest as serveSnapshot } from '../functions/data/plugins.json.js'
import { onRequest as servePluginIndex } from '../functions/data/plugin-index.json.js'
import { handleLegacyPluginDetail } from '../functions/lib/legacy-plugin-detail.js'
import { fromBrowseDocument } from '../assets/browse-snapshot.js'
import { findRegistryEntry } from '../assets/repository-checker.js'
import { pluginShardFilename } from '../assets/plugin-route.js'
import { compactPluginIndex, createDeploymentRegistry, generateSeoFiles, PAGES_MAX_FILE_BYTES, PAGES_WARN_FILE_BYTES } from '../scripts/generate-seo.mjs'

async function fixture(t, source) {
  const root = await mkdtemp(join(tmpdir(), 'registry-artifact-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const distDir = join(root, 'dist')
  const registryPath = join(root, 'plugins.json')
  await mkdir(join(distDir, 'data'), { recursive: true })
  await writeFile(registryPath, source)
  // Model Vite's public-directory copy, not just an empty output directory.
  await writeFile(join(distDir, 'data/plugins.json'), source)
  return { distDir, registryPath, homepage: 'https://example.com/' }
}

test('postbuild compacts the deployment copy without changing the complete registry or source', async t => {
  const registry = {
    schemaVersion: 1, generatedAt: '2026-10-25T12:00:00Z',
    categories: { tools: { zh: '工具', en: 'Tools' } },
    extra: { untouched: [null, false, 0, 'line\nquote"\\中文😀'] },
    plugins: [{ id: 'acme/tool', name: 'Tool', owner: 'acme', category: 'tools',
      description: { en: 'Description', zh: '完整描述' }, extra: { keep: true } }],
  }
  const source = JSON.stringify(registry, null, 2) + '\n'
  const options = await fixture(t, source)
  await generateSeoFiles(options)
  const output = await readFile(join(options.distDir, 'data/plugins.json'), 'utf8')
  assert.equal(output, JSON.stringify(registry))
  assert.deepEqual(JSON.parse(output), registry)
  assert.equal(await readFile(options.registryPath, 'utf8'), source)
  const first = output
  await generateSeoFiles(options)
  assert.equal(await readFile(join(options.distDir, 'data/plugins.json'), 'utf8'), first)
})

test('postbuild accepts an oversized formatted source when its complete compact copy fits', async t => {
  const registry = { generatedAt: '2026-10-25T12:00:00Z', categories: {}, plugins: [] }
  const source = JSON.stringify(registry, null, 2) + '\n'.repeat(PAGES_MAX_FILE_BYTES)
  assert.ok(Buffer.byteLength(source) > PAGES_MAX_FILE_BYTES)
  const options = await fixture(t, source)
  await generateSeoFiles(options)
  const output = await readFile(join(options.distDir, 'data/plugins.json'), 'utf8')
  assert.deepEqual(JSON.parse(output), registry)
  assert.ok(Buffer.byteLength(output) < PAGES_MAX_FILE_BYTES)
  assert.equal(await readFile(options.registryPath, 'utf8'), source)
})

// Use the built files behind a static-only binding, not a mock that sends
// ASSETS.fetch back through the Pages Function.
function pages(distDir, request) {
  async function fetch(input) {
    const req = new Request(input)
    const path = join(distDir, new URL(req.url).pathname)
    let bytes
    try { bytes = await readFile(path) } catch (err) {
      if (err.code !== 'ENOENT') throw err
      return new Response(null, { status: 404 })
    }
    const headers = { etag: '"fixture"', 'content-length': String(bytes.length), 'accept-ranges': 'bytes' }
    if (req.headers.get('if-none-match') === headers.etag) return new Response(null, { status: 304, headers })
    return new Response(req.method === 'HEAD' ? null : bytes, { headers })
  }
  return { env: { ASSETS: { fetch } }, request, next: () => fetch(request) }
}

test('exact limit stays static; a UTF-8 projection one byte over still serves the same public JSON', async t => {
  const plugin = {
    id: 'Acme/Tool', name: 'Tool', owner: 'Acme', url: 'https://github.com/Acme/Tool',
    description: { zh: '工具', en: 'Tool' }, category: 'tools', stars: 0, forks: 0, source: 'curated',
    trustLevel: 'curated', verification: { manifest: 'not_checked', patch: 'not_checked', installation: 'not_tested' },
    install: 'dsh plugin --profile web add github:Acme/Tool', icon: 'https://github.com/Acme.png',
  }
  // sources is published verbatim but isn't copied into the browse or detail assets.
  const registry = { schemaVersion: 2, generatedAt: '2026-12-08T00:00:00Z', categories: {}, stats: {}, sources: { note: '' }, plugins: [plugin] }
  const available = PAGES_MAX_FILE_BYTES - Buffer.byteLength(JSON.stringify(registry))
  registry.sources.note = '中'.repeat(Math.floor(available / 3)) + 'x'.repeat(available % 3)
  const exact = JSON.stringify(registry)
  assert.equal(Buffer.byteLength(exact), PAGES_MAX_FILE_BYTES)
  const options = await fixture(t, exact)
  await generateSeoFiles(options)
  const url = 'https://example.com/data/plugins.json'
  const serve = (init) => serveSnapshot(pages(options.distDir, new Request(url, init)))
  assert.equal(await (await serve()).text(), exact)

  registry.sources.note += 'x'
  plugin.topics = ['optional']
  const expected = JSON.stringify(createDeploymentRegistry(registry))
  assert.equal(Buffer.byteLength(expected), PAGES_MAX_FILE_BYTES + 1)
  const source = JSON.stringify(registry)
  await writeFile(options.registryPath, source)
  await generateSeoFiles(options)
  assert.equal(await readFile(options.registryPath, 'utf8'), source)
  await assert.rejects(stat(join(options.distDir, 'data/plugins.json')), { code: 'ENOENT' })
  const response = await serve({ headers: { range: 'bytes=0-4' } })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /application\/json/)
  assert.equal(response.headers.get('content-length'), null)
  assert.equal(response.headers.get('content-encoding'), null)
  const received = await response.text()
  assert.equal(received, expected)
  assert.equal(findRegistryEntry(JSON.parse(received), 'Acme/Tool').source, 'curated')
  const head = await serve({ method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  const conditional = await serve({ headers: { 'if-none-match': head.headers.get('etag') } })
  assert.equal(conditional.status, 304)
  assert.equal(conditional.body, null)
  const redirect = await handleLegacyPluginDetail(pages(options.distDir, new Request('https://example.com/plugin-detail?plugin=acme%2Ftool')))
  assert.equal(redirect.headers.get('location'), 'https://example.com/plugins/Acme/Tool/')
  const packedPath = join(options.distDir, 'data/plugins-json-gzip.bin')
  assert.ok((await stat(packedPath)).size < PAGES_MAX_FILE_BYTES)
  await rm(packedPath)
  const failure = await serve()
  assert.equal(failure.status, 503)
  assert.equal(failure.headers.get('cache-control'), 'no-store')
})

test('the deployment projection keeps the published schema contract and drops optional detail fields', () => {
  const contract = {
    id: 'acme/tool', name: 'Tool', owner: 'acme', url: 'https://github.com/acme/tool',
    description: { zh: '工具', en: 'Tool' }, category: 'tools', stars: 3, forks: 1,
    source: 'discovered', trustLevel: 'manifest_verified',
    verification: { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' },
    install: 'dsh plugin --profile web add github:acme/tool', icon: 'https://github.com/acme.png',
  }
  const registry = {
    schemaVersion: 2, generatedAt: '2026-11-08T00:00:00.000Z',
    categories: { tools: { zh: '工具', en: 'Tools' } }, stats: { published: 1 }, sources: { community: 'x' },
    plugins: [{ ...contract, topics: ['deepseek-harness'], verifiedCommit: 'a'.repeat(40), packageName: '@acme/tool', archived: false }],
  }
  const projected = createDeploymentRegistry(registry)
  // Top-level metadata is preserved verbatim; only plugin rows are projected.
  assert.equal(projected.schemaVersion, 2)
  assert.equal(projected.generatedAt, registry.generatedAt)
  assert.deepEqual(projected.categories, registry.categories)
  assert.deepEqual(projected.stats, registry.stats)
  assert.deepEqual(projected.sources, registry.sources)
  assert.deepEqual(projected.plugins, [contract])
  // The complete registry is never mutated.
  assert.deepEqual(registry.plugins[0].topics, ['deepseek-harness'])
  assert.equal(registry.plugins[0].verifiedCommit, 'a'.repeat(40))
})

test('deployment projection reads each required field once in schema order', () => {
  let reads = 0
  const plugin = {
    forks: 0, name: '中文', owner: undefined,
    get id() { reads++; return 'acme/tool' },
    get topics() { assert.fail('optional data should not be read') },
  }
  const { plugins } = createDeploymentRegistry({ plugins: [plugin] })
  assert.equal(reads, 1)
  assert.deepEqual(Object.keys(plugins[0]), ['id', 'name', 'forks'])
  assert.equal(JSON.stringify(plugins), '[{"id":"acme/tool","name":"中文","forks":0}]')
})

test('postbuild projects an oversized registry to the schema contract instead of failing the sync', async t => {
  const contract = {
    id: 'acme/tool', name: 'Tool', owner: 'acme', url: 'https://github.com/acme/tool',
    description: { zh: '工具', en: 'Tool' }, category: 'tools', stars: 3, forks: 1,
    source: 'discovered', trustLevel: 'manifest_verified',
    verification: { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' },
    install: 'dsh plugin --profile web add github:acme/tool', icon: 'https://github.com/acme.png',
  }
  // Mirror catalog growth with ordinary-sized rows. A single oversized topic
  // would also overflow the untouched browse snapshot and detail shard.
  const topics = Array.from({ length: 20 }, (_, i) => `deepseek-harness-plugin-topic-${i}`)
  const plugin = { ...contract, topics }
  const count = Math.ceil(PAGES_MAX_FILE_BYTES / Buffer.byteLength(JSON.stringify(plugin))) + 1
  const plugins = Array.from({ length: count }, (_, i) => ({ ...plugin, id: `acme/tool-${i}` }))
  const registry = {
    schemaVersion: 2, generatedAt: '2026-11-08T00:00:00.000Z',
    categories: { tools: { zh: '工具', en: 'Tools' } }, stats: { published: count }, sources: {},
    plugins,
  }
  const source = JSON.stringify(registry)
  assert.ok(Buffer.byteLength(source) > PAGES_MAX_FILE_BYTES)
  assert.ok(Buffer.byteLength(JSON.stringify(createDeploymentRegistry(registry))) < PAGES_MAX_FILE_BYTES)
  const options = await fixture(t, source)

  // The build must complete rather than throw.
  await generateSeoFiles(options)

  const outputText = await readFile(join(options.distDir, 'data/plugins.json'), 'utf8')
  assert.ok(Buffer.byteLength(outputText) < PAGES_MAX_FILE_BYTES)
  const output = JSON.parse(outputText)
  assert.equal(output.plugins.length, count)
  assert.deepEqual(output.plugins[0], { ...contract, id: plugins[0].id })
  assert.deepEqual(output.plugins.at(-1), { ...contract, id: plugins.at(-1).id })
  assert.deepEqual(output.categories, registry.categories)
  assert.deepEqual(output.stats, registry.stats)
  // The canonical source snapshot is left complete and untouched.
  assert.equal(await readFile(options.registryPath, 'utf8'), source)
  // The build marker is published only after the projected outputs are ready.
  assert.ok(JSON.parse(await readFile(join(options.distDir, 'data/detail-build.json'), 'utf8')).version)

  // No regression: detail shards still carry the complete plugin record.
  const first = plugins[0]
  const shard = JSON.parse(await readFile(join(options.distDir, 'data/plugin-shards', pluginShardFilename(first.id) + '.json'), 'utf8'))
  assert.deepEqual(shard.documents[first.id].plugin, first)

  // No regression: the browse snapshot still carries the complete browse fields.
  const browseFilename = (await readdir(join(options.distDir, 'data'))).find(name => /^browse-[0-9a-f]{12}\.json$/.test(name))
  assert.ok(browseFilename)
  const browse = fromBrowseDocument(JSON.parse(await readFile(join(options.distDir, 'data', browseFilename), 'utf8')))
  assert.equal(browse.plugins.length, count)
  assert.deepEqual(browse.plugins[0].topics, topics)

  // Pages uploads every generated asset, not just data/plugins.json.
  async function assertUploadSizes(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) await assertUploadSizes(path)
      else assert.ok((await stat(path)).size <= PAGES_MAX_FILE_BYTES, `${path} exceeds the Pages file limit`)
    }
  }
  await assertUploadSizes(options.distDir)
})

test('the compact native index reads back identically through the official parser', () => {
  const git = { type: 'git', url: 'https://github.com/acme/tool', commit: 'a'.repeat(40) }
  const same = 'line\nquote"\\中文😀'
  const empty = { labels: [], sortKeys: {} }
  const version = { version: '1.0.0', publishTimestamp: 1, source: git }
  const index = {
    format: 1, title: { en: 'Registry', zh: '目录' }, metadata: { categories: { tools: { title: { en: 'Tools', zh: '工具' } } } },
    plugins: [
      { name: '@acme/same', description: { zh: same, en: same }, metadata: { category: 'tools', keywords: [], ...empty }, versions: [{ ...version, engines: {} }] },
      { name: '@acme/both', description: { zh: '工具', en: 'Tool' }, metadata: { category: 'tools', keywords: ['a'], ...empty }, versions: [{ ...version, engines: { dsh: '^0.3.0' } }] },
      { name: '@acme/none', metadata: { keywords: [], ...empty }, versions: [{ ...version, engines: {} }] },
    ],
  }
  const before = structuredClone(index)
  const compact = compactPluginIndex(index)
  assert.deepEqual(index, before)
  assert.equal(compact.plugins[0].description, same)
  assert.deepEqual(compact.plugins[1].description, { zh: '工具', en: 'Tool' })
  assert.deepEqual(Object.keys(compact.plugins[2]), ['name', 'versions'])
  const read = document => parseMarketIndex(document, 'https://plugin.dshdesk.com/data/plugin-index.json')
  const expected = read(index)
  expected.plugins[0].description = same
  assert.deepEqual(read(compact), expected)
})

test('Functions run only for paths that need them', async t => {
  const options = await fixture(t, JSON.stringify({ generatedAt: '2026-11-15T00:00:00Z', categories: {}, plugins: [] }))
  const routes = async () => JSON.parse(await readFile(join(options.distDir, '_routes.json'), 'utf8')).include
  await writeFile(join(options.distDir, 'data/plugin-index.json'), JSON.stringify({ format: 1, plugins: [] }))
  await generateSeoFiles(options)
  const base = await routes()
  await writeFile(join(options.distDir, 'data/plugin-index.json'), JSON.stringify({ padding: 'x'.repeat(PAGES_MAX_FILE_BYTES) }))
  await generateSeoFiles(options)
  assert.deepEqual(await routes(), [...base, '/data/plugin-index.json'])
  // A Function file outside these routes would silently never run.
  const known = [...base, '/data/plugins.json', '/data/plugin-index.json']
  for (const file of await readdir(new URL('../functions/', import.meta.url), { recursive: true })) {
    if (!file.endsWith('.js') || file.startsWith('lib')) continue
    const path = '/' + file.split(sep).join('/').replace(/\.js$/, '')
    assert.ok(known.some(route => route === path || (route.endsWith('/*') && path.startsWith(route.slice(0, -1)))), path)
  }
})

test('postbuild compacts the deployed native index without changing its content', async t => {
  const index = {
    format: 1, title: { en: 'Registry', zh: '目录' },
    plugins: [{ name: '@acme/tool', description: 'line\nquote"\\中文😀', versions: [{ version: '1.0.0', publishTimestamp: 1 }] }],
  }
  const options = await fixture(t, JSON.stringify({ generatedAt: '2026-11-15T00:00:00Z', categories: {}, plugins: [] }))
  const indexPath = join(options.distDir, 'data/plugin-index.json')
  // Vite copies the formatted public/data/plugin-index.json into dist verbatim.
  await writeFile(indexPath, JSON.stringify(index, null, 2) + '\n')
  await generateSeoFiles(options)
  const output = await readFile(indexPath, 'utf8')
  assert.equal(output, JSON.stringify(index))
  await generateSeoFiles(options)
  assert.equal(await readFile(indexPath, 'utf8'), output)
})

test('postbuild rejects any uploaded file over the Pages limit before publishing the build marker', async t => {
  const options = await fixture(t, JSON.stringify({ generatedAt: '2026-11-15T00:00:00Z', categories: {}, plugins: [] }))
  const markerPath = join(options.distDir, 'data/detail-build.json')
  const assetPath = join(options.distDir, 'assets/large.bin')
  await mkdir(join(options.distDir, 'assets'), { recursive: true })
  // Exactly 25 MiB still uploads; wrangler rejects the deployment one byte later,
  // after the scheduled sync has already pushed its snapshot commit.
  await writeFile(assetPath, Buffer.alloc(PAGES_MAX_FILE_BYTES))
  await generateSeoFiles(options)
  assert.ok(JSON.parse(await readFile(markerPath, 'utf8')).version)

  await writeFile(markerPath, '{"version":"previous"}')
  await writeFile(assetPath, Buffer.alloc(PAGES_MAX_FILE_BYTES + 1))
  await assert.rejects(generateSeoFiles(options), /assets\/large\.bin is 26214401 bytes; Cloudflare Pages allows at most 26214400 bytes per file/)
  assert.equal(await readFile(markerPath, 'utf8'), '{"version":"previous"}')

})

test('an oversized native index is stored compressed and still served as the same public JSON', async t => {
  const options = await fixture(t, JSON.stringify({ generatedAt: '2026-11-15T00:00:00Z', categories: {}, plugins: [] }))
  const indexPath = join(options.distDir, 'data/plugin-index.json')
  const packedPath = join(options.distDir, 'data/plugin-index-json-gzip.bin')
  const marker = async () => JSON.parse(await readFile(join(options.distDir, 'data/detail-build.json'), 'utf8'))
  const serve = init => servePluginIndex(pages(options.distDir, new Request('https://example.com/data/plugin-index.json', init)))
  const index = { format: 1, title: { en: 'Registry', zh: '目录' }, plugins: [], padding: '' }
  index.padding = 'x'.repeat(PAGES_MAX_FILE_BYTES - Buffer.byteLength(JSON.stringify(index)))

  // Exactly at the ceiling the plain static file is still what gets served.
  await writeFile(indexPath, JSON.stringify(index, null, 2))
  await generateSeoFiles(options)
  assert.equal((await stat(indexPath)).size, PAGES_MAX_FILE_BYTES)
  await assert.rejects(stat(packedPath), { code: 'ENOENT' })
  assert.equal((await marker()).pluginIndexGzip, undefined)
  assert.equal(await (await serve()).text(), JSON.stringify(index))

  index.padding += 'x'
  const expected = JSON.stringify(index)
  await writeFile(indexPath, JSON.stringify(index, null, 2))
  await generateSeoFiles(options)
  await assert.rejects(stat(indexPath), { code: 'ENOENT' })
  assert.ok((await stat(packedPath)).size < PAGES_MAX_FILE_BYTES)
  // The two public documents switch independently of each other.
  assert.equal((await marker()).pluginIndexGzip, true)
  assert.equal((await marker()).registryGzip, undefined)
  const response = await serve()
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /application\/json/)
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  assert.equal(response.headers.get('content-length'), null)
  assert.equal(await response.text(), expected)
  assert.equal((await serve({ method: 'POST' })).status, 405)

  // The next build starts from a fresh Vite copy and returns to the plain file.
  await writeFile(indexPath, JSON.stringify({ ...index, padding: '' }))
  await generateSeoFiles(options)
  await assert.rejects(stat(packedPath), { code: 'ENOENT' })
  assert.equal((await marker()).pluginIndexGzip, undefined)
})

test('postbuild reports a file without a fallback before it reaches the Pages limit', async t => {
  const options = await fixture(t, JSON.stringify({ generatedAt: '2026-11-15T00:00:00Z', categories: {}, plugins: [] }))
  const warnings = t.mock.method(console, 'warn', () => {})
  await mkdir(join(options.distDir, 'assets'), { recursive: true })
  await writeFile(join(options.distDir, 'assets/large.bin'), Buffer.alloc(PAGES_WARN_FILE_BYTES))
  // The index has a compressed fallback, so its size alone is not worth a warning.
  await writeFile(join(options.distDir, 'data/plugin-index.json'), JSON.stringify({ padding: 'x'.repeat(PAGES_WARN_FILE_BYTES) }))
  await generateSeoFiles(options)
  assert.equal(warnings.mock.callCount(), 0)
  await writeFile(join(options.distDir, 'assets/large.bin'), Buffer.alloc(PAGES_WARN_FILE_BYTES + 1))
  await generateSeoFiles(options)
  assert.equal(warnings.mock.callCount(), 1)
  assert.match(warnings.mock.calls[0].arguments[0], /^::warning title=Cloudflare Pages file size::assets\/large\.bin is \d+ bytes/)
})
