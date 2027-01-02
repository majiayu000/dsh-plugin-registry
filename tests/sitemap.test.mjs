import assert from 'node:assert/strict'
import test from 'node:test'
import { createSitemapFiles, SITEMAP_PART_URLS } from '../scripts/sitemap.mjs'

const homepage = 'https://example.com/'
const urls = (count, lastmod = '2026-12-01T10:00:00Z') => Array.from({ length: count }, (_, i) => ({ loc: `${homepage}plugins/acme/tool-${i}/`, lastmod }))
const locations = xml => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(match => match[1])

test('the sitemap index points to numbered parts that stay below the protocol limit', () => {
  const all = urls(SITEMAP_PART_URLS * 2 + 1)
  const files = createSitemapFiles(all, homepage)
  assert.deepEqual(files.map(file => file.filename), ['sitemap-1.xml', 'sitemap-2.xml', 'sitemap-3.xml', 'sitemap.xml'])
  const index = files.at(-1).text
  assert.match(index, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/)
  assert.deepEqual(locations(index), [1, 2, 3].map(part => `${homepage}sitemap-${part}.xml`))
  const parts = files.slice(0, -1).map(file => locations(file.text))
  assert.deepEqual(parts.map(part => part.length), [SITEMAP_PART_URLS, SITEMAP_PART_URLS, 1])
  assert.ok(SITEMAP_PART_URLS <= 50_000)
  // Nothing is lost, repeated, or reordered across the parts.
  assert.deepEqual(parts.flat(), all.map(url => url.loc))
  for (const { text } of files) assert.match(text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<(sitemapindex|urlset) .*\n<\/\1>\n$/s)
})

test('a growing catalog appends to the last part instead of renaming earlier ones', () => {
  const [first] = createSitemapFiles(urls(5), homepage, { partUrls: 4 })
  const [same, second] = createSitemapFiles(urls(7), homepage, { partUrls: 4 })
  assert.deepEqual(same, first)
  assert.equal(locations(second.text).length, 3)
})

test('sitemap entries are escaped, and the index carries the newest change of each part', () => {
  const [part, index] = createSitemapFiles([
    { loc: `${homepage}?a=1&b='2'`, lastmod: '2026-11-05T00:00:00Z' },
    { loc: `${homepage}b`, lastmod: '2026-12-30T00:00:00Z' },
    { loc: `${homepage}c` },
  ], homepage)
  assert.match(part.text, /<loc>https:\/\/example\.com\/\?a=1&amp;b=&apos;2&apos;<\/loc><lastmod>2026-11-05<\/lastmod>/)
  assert.match(part.text, /<url><loc>https:\/\/example\.com\/c<\/loc><\/url>/)
  assert.match(index.text, /<sitemap><loc>https:\/\/example\.com\/sitemap-1\.xml<\/loc><lastmod>2026-12-30<\/lastmod><\/sitemap>/)
})

test('a part over the size limit fails the build', () => {
  const loc = homepage + 'x'.repeat(30_000)
  assert.throws(() => createSitemapFiles(Array.from({ length: 1_700 }, () => ({ loc })), homepage), /sitemap-1\.xml is \d+ bytes; a sitemap file may have at most 50000000/)
})
