import assert from 'node:assert/strict'
import test from 'node:test'
import { handlePluginDetail } from '../functions/lib/plugin-detail.js'

const plugin = { id: 'Acme/repo#包/core', name: 'Test Plugin', owner: 'Acme', url: 'https://github.com/Acme/repo', stars: 1, install: 'dsh plugin add test', description: { en: '</script><script>alert(1)</script>' } }
const document = { schemaVersion: 1, generatedAt: '2026-09-08T00:00:00Z', categories: {}, plugin, related: [] }
const template = '<html><head><title>Plugin</title><meta name="description" content="Generic" /></head><body><h1 id="plugin-name"></h1></body></html>'
function fixture(path = '/plugins/Acme/repo/%E5%8C%85/core/', { method = 'GET', missing = false, assetStatus = 200 } = {}) {
  const build = { version: 'deployment-a' }
  const record = structuredClone(document)
  const fetched = []
  const writes = []
  const cached = new Map()
  const cache = {
    match: async key => cached.get(key.url)?.clone(),
    put: async (key, response) => { cached.set(key.url, response.clone()); writes.push(key.url) },
  }
  const context = {
    request: new Request('https://example.com' + path, { method }),
    env: { ASSETS: { fetch: async input => {
      const path = new URL(input).pathname
      fetched.push(path)
      if (path === '/data/detail-build.json') return Response.json(build)
      if (path === '/plugin-detail.html') return new Response(template)
      if (path === '/404.html') return new Response('<h1>Not found</h1>')
      return new Response(JSON.stringify({ homepage: 'https://example.com/', documents: missing ? {} : { [plugin.id.toLowerCase()]: record } }), { status: assetStatus })
    } } },
    waitUntil: promise => writes.push(promise),
  }
  return { context, cache, fetched, writes, cached, build, record }
}

test('dynamic HTML reads build metadata and skips shard and template reads on cache hits', async () => {
  const f = fixture()
  const response = await handlePluginDetail(f.context, 'html', f.cache)
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /<h1 id="plugin-name">Test Plugin<\/h1>/)
  assert.match(html, /rel="canonical"/)
  assert.match(html, /application\/ld\+json/)
  assert.match(html, /\\u003c\/script>/)
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300')
  assert.equal(f.fetched.length, 3)
  assert.ok(f.fetched.some(path => /^\/data\/plugin-shards\/[a-f0-9]{2}\.json$/.test(path)))
  const warm = await handlePluginDetail(f.context, 'html', f.cache)
  assert.equal(await warm.text(), html)
  assert.equal(f.fetched.length, 4)
})

test('detail metadata keeps the 180-unit budget without splitting a character', async () => {
  for (const [description, expected] of [
    ['字'.repeat(179) + '🌍尾', '字'.repeat(179)],
    ['a'.repeat(178) + '🌍!', 'a'.repeat(178) + '🌍'],
    ['a'.repeat(179) + 'e\u0301!', 'a'.repeat(179)],
    ['a'.repeat(177) + '👩‍💻!', 'a'.repeat(177)],
    ['  short\n  summary  ', 'short summary'],
  ]) {
    const f = fixture()
    f.record.plugin.description = { zh: description, en: 'Fallback' }
    const html = await (await handlePluginDetail(f.context, 'html', f.cache)).text()
    for (const field of ['description', 'og:description', 'twitter:description']) {
      assert.ok(html.includes('"' + field + '" content="' + expected + '"'))
    }
    const graph = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph']
    assert.equal(graph[0].description, expected)
    assert.equal(graph[1].description, expected)
    const embedded = JSON.parse(html.match(/<script id="plugin-data" type="application\/json">(.*?)<\/script>/)[1])
    assert.equal(embedded.plugin.description.zh, description)
  }
})

test('JSON uses the same record, supports HEAD, and does not fetch the page template', async () => {
  const f = fixture('/api/plugins/Acme/repo/%E5%8C%85/core/')
  const response = await handlePluginDetail(f.context, 'json', f.cache)
  assert.deepEqual(await response.json(), document)
  assert.equal(f.fetched.length, 2)
  f.context.request = new Request(f.context.request.url, { method: 'HEAD' })
  const head = await handlePluginDetail(f.context, 'json', f.cache)
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal(f.fetched.length, 3)
})

test('a missing plugin is 404 and is never cached', async () => {
  for (const format of ['html', 'json']) {
    const f = fixture(format === 'html' ? '/plugins/acme/missing/' : '/api/plugins/acme/missing/', { missing: true })
    const response = await handlePluginDetail(f.context, format, f.cache)
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(f.cached.size, 0)
  }
})

test('asset failure is an error rather than a false not-found response', async () => {
  const f = fixture(undefined, { assetStatus: 503 })
  await assert.rejects(handlePluginDetail(f.context, 'html', f.cache), /503/)
  assert.equal(f.cached.size, 0)
})

test('canonical casing and trailing slash redirect; malformed paths never load assets', async () => {
  const f = fixture('/plugins/acme/repo/%E5%8C%85/core')
  const response = await handlePluginDetail(f.context, 'html', f.cache)
  assert.equal(response.status, 308)
  assert.equal(response.headers.get('location'), 'https://example.com/plugins/Acme/repo/%E5%8C%85/core/')
  for (const path of ['/plugins/acme/repo/%ZZ/', '/plugins/acme/repo/a%2Fb/']) {
    const invalid = fixture(path)
    const response = await handlePluginDetail(invalid.context, 'html', invalid.cache)
    assert.equal(response.status, 400)
    assert.equal(invalid.fetched.length, 0)
  }
  const post = fixture(undefined, { method: 'POST' })
  assert.equal((await handlePluginDetail(post.context, 'html', post.cache)).status, 405)
  assert.equal(post.fetched.length, 0)
})

test('addresses above a plugin lead to the directory instead of an error page', async () => {
  for (const [path, location] of [['/plugins', '/'], ['/plugins/', '/'], ['/plugins/Acme', '/?q=Acme'], ['/plugins/Acme/', '/?q=Acme']]) {
    const f = fixture(path)
    const response = await handlePluginDetail(f.context, 'html', f.cache)
    assert.equal(response.status, 302, path)
    assert.equal(response.headers.get('location'), 'https://example.com' + location)
    assert.equal(f.fetched.length, 0)
  }
  // The JSON endpoint has nothing to redirect to.
  for (const [path, format] of [['/api/plugins/Acme/', 'json'], ['/plugins/%3Cb%3E/', 'html']]) {
    const f = fixture(path)
    assert.equal((await handlePluginDetail(f.context, format, f.cache)).status, 400, path)
  }
})

test('a new deployment cannot reuse old cached HTML or data', async () => {
  const f = fixture()
  await handlePluginDetail(f.context, 'html', f.cache)
  assert.equal(f.fetched.length, 3)
  f.build.version = 'deployment-b'
  f.record.plugin.name = 'Updated Plugin'
  const response = await handlePluginDetail(f.context, 'html', f.cache)
  assert.match(await response.text(), /Updated Plugin/)
  assert.equal(f.fetched.length, 6)
  assert.equal(f.cached.size, 2)
})

test('a cold HEAD stores a complete representation for the following GET', async () => {
  const f = fixture(undefined, { method: 'HEAD' })
  assert.equal(await (await handlePluginDetail(f.context, 'html', f.cache)).text(), '')
  f.context.request = new Request(f.context.request.url)
  assert.match(await (await handlePluginDetail(f.context, 'html', f.cache)).text(), /Test Plugin/)
  assert.equal(f.fetched.length, 4)
})

test('malformed shard JSON and records fail clearly and are not cached', async () => {
  for (const body of ['{', '{}', JSON.stringify({homepage:'https://example.com/',documents:[]}),
    JSON.stringify({ homepage:'https://example.com/', documents: { [plugin.id.toLowerCase()]: { plugin: { id:'wrong/plugin' } } } })]) {
    const f = fixture('/api/plugins/Acme/repo/%E5%8C%85/core/')
    const originalFetch = f.context.env.ASSETS.fetch
    f.context.env.ASSETS.fetch = async input => new URL(input).pathname === '/data/detail-build.json' ? originalFetch(input) : new Response(body)
    await assert.rejects(handlePluginDetail(f.context, 'json', f.cache))
    assert.equal(f.cached.size, 0)
  }
})

test('production details work without build-environment variables in context.env', async () => {
  for (const format of ['html', 'json']) {
    const f = fixture(format === 'html' ? undefined : '/api/plugins/Acme/repo/%E5%8C%85/core/')
    delete f.context.env.CF_PAGES_COMMIT_SHA
    const response = await handlePluginDetail(f.context, format, f.cache)
    assert.equal(response.status, 200)
  }
})


test('missing or malformed build metadata fails clearly instead of reusing old cache', async () => {
  for (const [body, status] of [['missing', 404], ['{', 200], ['{}', 200], ['{"version":""}', 200]]) {
    const f = fixture()
    await handlePluginDetail(f.context, 'html', f.cache)
    const originalFetch = f.context.env.ASSETS.fetch
    f.context.env.ASSETS.fetch = async input => new URL(input).pathname === '/data/detail-build.json'
      ? new Response(body, { status }) : originalFetch(input)
    await assert.rejects(handlePluginDetail(f.context, 'html', f.cache))
    assert.equal(f.cached.size, 1)
  }
})
