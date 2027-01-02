import assert from 'node:assert/strict'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { preview } from 'vite'
import { chromium } from '@playwright/test'
import { readPublishedSnapshot } from './blocklist.mjs'
import { renderPluginPage } from './render-plugin-page.mjs'
import { pluginShardFilename } from '../assets/plugin-route.js'

const distDir = resolve(process.argv[2] || 'dist')
const [home, dashboard, registry] = await Promise.all([
  readFile(join(distDir, 'index.html'), 'utf8'),
  readFile(join(distDir, 'dashboard.html'), 'utf8'),
  readPublishedSnapshot().then(snapshot => snapshot.registry),
])

assert.match(home, /data-registry-prerendered="true"/, 'homepage must be statically rendered')
assert.ok((home.match(/data-prerendered-row/g) || []).length >= 8, 'homepage must contain useful rows before JavaScript')
assert.doesNotMatch(home, /id="st-(?:count|stars|author|auto)">—</, 'homepage statistics must not be loading placeholders')
assert.doesNotMatch(home, /fonts\.(?:googleapis|gstatic)\.com/, 'first paint must not depend on third-party fonts')
assert.match(dashboard, /data-registry-prerendered="true"/, 'dashboard must be statically rendered')
assert.doesNotMatch(dashboard, /id="k-(?:stars|count|author|auto)">—</, 'dashboard statistics must not be loading placeholders')

const browseMatch = home.match(/data-registry-src="data\/(browse-[0-9a-f]{12}\.json)"/)
assert.ok(browseMatch, 'homepage must reference a content-addressed browse snapshot')
const viewsMatch = home.match(/data-registry-views="data\/(browse-[0-9a-f]{12})"/)
assert.ok(viewsMatch, 'homepage must reference the static first screens')
// Cloudflare compresses responses as they are sent. Quality 4 with a 128 KB
// window came within 1% of the bytes it returned for a real browse file.
const wireSize = async name => brotliCompressSync(await readFile(join(distDir, 'data', name)), {
  params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_LGWIN]: 17 },
}).length
const browse = JSON.parse(await readFile(join(distDir, 'data', browseMatch[1]), 'utf8'))
let browseWireBytes = 0
for (const name of [browseMatch[1], ...(browse.parts || []).map(part => part.filename)]) browseWireBytes += await wireSize(name)
// The directory grows every day, so budget the format rather than the total.
assert.ok(browseWireBytes / registry.plugins.length <= 120, `search document takes ${browseWireBytes / registry.plugins.length} bytes per plugin`)
const viewFiles = (await readdir(join(distDir, 'data'))).filter(name => name.startsWith(viewsMatch[1] + '-'))
assert.ok(viewFiles.length > Object.keys(registry.categories).length)
const viewWireBytes = Math.max(...await Promise.all(viewFiles.map(wireSize)))
assert.ok(viewWireBytes <= 60_000, `largest first screen ${viewWireBytes} exceeds 60 KB`)
const homeBrotli = brotliCompressSync(Buffer.from(home), { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length
assert.ok(homeBrotli <= 60_000, `homepage Brotli size ${homeBrotli} exceeds 60 KB`)
// The complete search document is fetched on interaction. Budget the files
// actually requested by the production homepage, rather than its deferred data.
/** Chinese interface texts on an English page; authors' own names and descriptions do not count. */
const untranslatedTexts = page => page.locator('body *:not(script, style, .locale-switch, .pavatar *)').evaluateAll(elements => elements
  .filter(element => !element.closest('[data-dyn]') || element.closest('.pill, .prow-updated'))
  .flatMap(element => [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && /\p{Script=Han}/u.test(node.nodeValue)))
  .map(node => node.nodeValue.trim()))
const server = await preview({ build: { outDir: distDir }, preview: { host: '127.0.0.1', port: 0 } })
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
let browser
const idleMeasurements = []
const isComplete = path => /\/data\/browse-[a-f0-9]+\.json$/.test(path)
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
// Avatars are the only third-party requests; answer them locally.
const answer = route => {
  const url = new URL(route.request().url())
  if (url.origin === origin) return route.continue()
  return route.request().resourceType() === 'image' ? route.fulfill({ contentType: 'image/png', body: pixel }) : route.abort()
}
try {
  browser = await chromium.launch()
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport, locale: 'en-US' })
    await page.addInitScript(generatedAt => { Date.now = () => Date.parse(generatedAt) + 2 * 86400000 }, registry.generatedAt)
    await page.route('**/*', answer)
    const requests = []
    const bodies = []
    page.on('request', request => requests.push(new URL(request.url()).pathname))
    const collectBody = response => {
      if (new URL(response.url()).origin === origin) bodies.push(response.body().then(body => ({ body }), error => ({ error })))
    }
    page.on('response', collectBody)
    await page.goto(origin)
    await page.waitForFunction(() => Boolean(window.HR?.startRegistryLoad))
    // Cross the former idle-callback deadline: an unoperated page stays small.
    await page.waitForTimeout(2500)
    assert.equal(await page.locator('[data-prerendered-row]').count(), 8)
    assert.equal(await page.locator('[data-freshness]').first().textContent(), 'Data updated 2d ago')
    assert.ok(await page.locator('[data-freshness]').first().evaluate(node => node.classList.contains('stale')))
    assert.ok(!requests.some(path => path.startsWith('/data/')), 'idle homepage must not fetch registry data')
    assert.deepEqual(await untranslatedTexts(page), [], 'the homepage must not mix Chinese into the English interface')
    await page.locator('#load-more').scrollIntoViewIfNeeded()
    await page.waitForFunction(() => [...document.querySelectorAll('[data-prerendered-row] .pavatar img')].every(image => getComputedStyle(image).opacity === '1'))
    assert.ok(!requests.some(path => path.startsWith('/data/')), 'scrolling is not a request for registry data')
    page.off('response', collectBody)
    const idleBytes = (await Promise.all(bodies)).reduce((sum, result) => {
      if (result.error) throw result.error
      return sum + brotliCompressSync(result.body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length
    }, 0)
    assert.ok(idleBytes <= 1_100_000, `idle homepage Brotli payload ${idleBytes} exceeds 1.1 MB`)
    // Browsing a category costs one small file, not the search document.
    await page.locator('.chip[data-cat="memory"]').click()
    await page.waitForFunction(() => document.documentElement.dataset.registryHydration === 'partial')
    assert.ok(requests.includes(`/data/${viewsMatch[1]}-memory-relevance.json`))
    assert.equal(requests.filter(path => path.startsWith('/data/')).length, 1)
    assert.ok(await page.locator('#list .prow').count() > 8)
    await page.locator('.chip[data-cat="all"]').click()
    // Searching still loads the complete dataset and retains all
    // fields used by filtering, search, ranking, and installation-detail lookup.
    const searchId = registry.plugins[0].id
    await page.locator('#q').fill(searchId)
    await page.waitForFunction(count => window.HR?.PUBLISHED.length === count && document.documentElement.dataset.registryHydration === 'ready', registry.plugins.length)
    assert.equal(await page.locator('#list .prow-name a').first().textContent(), registry.plugins[0].name)
    assert.equal(requests.filter(isComplete).length, 1)
    await page.locator('#q').fill('memory')
    await page.waitForURL(/q=memory/)
    assert.equal(requests.filter(isComplete).length, 1, 'reuse the loaded search document')
    idleMeasurements.push({ viewport: viewport.width, estimatedFirstPartyIdleBrotliBytes: idleBytes, loadedPlugins: registry.plugins.length })
    await page.close()
  }
  const page = await browser.newPage({ locale: 'en-US' })
  await page.route('**/*', answer)
  let failBrowse = true
  await page.route('**/data/browse-*.json', route => failBrowse
    ? route.fulfill({ status: 503, body: 'temporarily unavailable' })
    : route.continue())
  await page.goto(origin)
  await page.waitForFunction(() => Boolean(window.HR?.startRegistryLoad))
  await page.locator('#load-more').click()
  await page.waitForFunction(() => document.documentElement.dataset.registryHydration === 'failed')
  assert.equal(await page.locator('[data-prerendered-row]').count(), 8, 'failed loading preserves the readable first page')
  failBrowse = false
  await page.locator('[data-retry-load]').click()
  await page.waitForFunction(() => document.documentElement.dataset.registryHydration === 'partial')
  assert.ok(await page.locator('#list .prow').count() > 8, 'the retry button repeats the failed request')
  await page.goto(`${origin}/?category=memory&sort=stars`)
  await page.waitForFunction(() => document.documentElement.dataset.registryHydration === 'partial')
  assert.equal(await page.locator('#sort').inputValue(), 'stars')
  const expected = registry.plugins.filter(plugin => plugin.category === 'memory').sort((a, b) => (b.stars || 0) - (a.stars || 0))[0]
  assert.equal(await page.locator('#list .prow-name a').first().textContent(), expected.name, 'linked filters load immediately and retain sorting')
  await page.close()
} finally {
  await browser?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}

const sample = registry.plugins[0]
const shard = JSON.parse(await readFile(join(distDir, 'data/plugin-shards', pluginShardFilename(sample.id) + '.json'), 'utf8'))
const detail = renderPluginPage(await readFile(join(distDir, 'plugin-detail.html'), 'utf8'), sample, shard.homepage, shard.documents[sample.id.toLowerCase()])
assert.match(detail, /data-plugin-prerendered="true"/, 'plugin pages must expose content before JavaScript')
assert.ok(detail.includes(`id="plugin-name" data-dyn>${sample.name}<`), 'plugin page must contain its visible name')
assert.match(detail, /application\/ld\+json/, 'plugin pages must contain structured data')

const sitemapFiles = (await readdir(distDir)).filter(name => /^sitemap.*\.xml$/.test(name))
const sitemapSize = (await Promise.all(sitemapFiles.map(name => stat(join(distDir, name))))).reduce((sum, { size }) => sum + size, 0)
console.log(JSON.stringify({
  homepageBrotliBytes: homeBrotli,
  deferredBrowseSnapshotWireBytes: browseWireBytes,
  largestFirstScreenWireBytes: viewWireBytes,
  idleMeasurements,
  prerenderedRows: (home.match(/data-prerendered-row/g) || []).length,
  pluginPages: registry.plugins.length,
  sitemapBytes: sitemapSize,
}))
