import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toBrowseDocument, fromBrowseDocument, loadBrowseDocument } from '../assets/browse-snapshot.js'
import { createBrowseSnapshot } from '../scripts/prerender-pages.mjs'

const registry = {
  generatedAt: '2026-12-18T00:00:00Z',
  categories: { tools: 'Tools' },
  stats: { total: 8 },
  plugins: Array.from({ length: 8 }, (_, i) => ({
    id: `fixture/tool-${i}`, name: `Tool ${i}`, description: '猫🧰'.repeat(32),
    profile: { label: '多语言' }, topics: ['tool'], stars: i,
  })),
}

function transport(snapshot, mutate = (name, text) => text) {
  const publicBase = 'https://example.com/subpath/data/'
  const files = new Map([snapshot, ...(snapshot.parts || [])].map(file => [file.filename, file.text]))
  const calls = []
  return {
    url: new URL(snapshot.filename, publicBase),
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

test('browse keeps the exact legacy document at the UTF-8 limit and splits one byte above it', async () => {
  const expected = toBrowseDocument(registry)
  const max = Buffer.byteLength(JSON.stringify(expected))
  const small = createBrowseSnapshot(registry, { maxBytes: max, partBytes: 580 })
  assert.equal(small.parts, undefined)
  assert.deepEqual(JSON.parse(small.text), expected)
  const direct = transport(small)
  assert.deepEqual(await loadBrowseDocument(direct.url, direct.fetcher), expected)
  assert.equal(direct.calls.length, 1)

  const split = createBrowseSnapshot(registry, { maxBytes: max - 1, partBytes: 580 })
  assert(split.parts.length > 1)
  assert(split.parts.every(part => Buffer.byteLength(part.text) <= 580))
  assert(Buffer.byteLength(split.text) <= max - 1)
  assert.deepEqual(split, createBrowseSnapshot(registry, { maxBytes: max - 1, partBytes: 580 }))
  const rows = transport(split)
  const loaded = await loadBrowseDocument(rows.url, rows.fetcher)
  assert.deepEqual(loaded, expected)
  assert.equal(fromBrowseDocument(loaded).plugins.at(-1).id, 'fixture/tool-7')
  assert.deepEqual(rows.calls, [split.filename, ...split.parts.map(part => part.filename)])
})

test('browse refuses missing, corrupted, or incomplete parts instead of returning partial rows', async () => {
  const snapshot = createBrowseSnapshot(registry, { maxBytes: 2048, partBytes: 580 })
  const tail = snapshot.parts.at(-1).filename
  const missing = transport(snapshot, (name, text) => name === tail ? undefined : text)
  await assert.rejects(loadBrowseDocument(missing.url, missing.fetcher), /Browse part HTTP 404/)
  const corrupt = transport(snapshot, (name, text) => name === tail ? text.replace('Tool 7', 'Tool 9') : text)
  await assert.rejects(loadBrowseDocument(corrupt.url, corrupt.fetcher), /checksum mismatch/)
  const incomplete = transport(snapshot, (name, text) => {
    if (name !== snapshot.filename) return text
    const manifest = JSON.parse(text)
    manifest.parts.pop()
    return JSON.stringify(manifest)
  })
  await assert.rejects(loadBrowseDocument(incomplete.url, incomplete.fetcher), /Incomplete browse snapshot/)
  const external = transport(snapshot, (name, text) => {
    if (name !== snapshot.filename) return text
    const manifest = JSON.parse(text)
    manifest.parts[0].filename = '../other.json'
    return JSON.stringify(manifest)
  })
  await assert.rejects(loadBrowseDocument(external.url, external.fetcher), /Invalid browse part reference/)
  assert.equal(external.calls.length, 1)
})

test('oversized browse lists retain all rows while each deployed part stays below the Pages cap', async () => {
  const large = {
    ...registry,
    plugins: Array.from({ length: 34300 }, (_, i) => ({
      id: `fixture/tool-${i}`, description: '猫🧰x'.repeat(95),
      profile: { flag: i % 2 === 0 }, topics: ['工具', null], stars: i,
    })),
  }
  const expected = toBrowseDocument(large)
  assert(Buffer.byteLength(JSON.stringify(expected)) > 25 * 1024 * 1024)
  const snapshot = createBrowseSnapshot(large)
  assert(snapshot.parts.length >= 3)
  assert(snapshot.parts.every(part => Buffer.byteLength(part.text) <= 12 * 1024 * 1024))
  const files = transport(snapshot)
  assert.deepEqual(await loadBrowseDocument(files.url, files.fetcher), expected)
  assert.throws(() => createBrowseSnapshot({
    ...registry, plugins: [{ description: '猫'.repeat(1000) }],
  }, { maxBytes: 2048 }), /A browse row exceeds/)
})
