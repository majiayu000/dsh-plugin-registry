import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pluginRoute } from '../assets/plugin-route.js'
import { handlePluginDetail } from '../functions/lib/plugin-detail.js'
import { createDetailShards, generateSeoFiles } from '../scripts/generate-seo.mjs'
import { redirectsWithStaticPrefixes, selectStaticPrefixes, writeStaticPluginPages } from '../scripts/static-plugin-pages.mjs'

const homepage = 'https://example.com/'
const plugin = (id, stars = 0) => ({
  id, name: id.split(/[/#]/).at(-1), owner: id.split('/')[0], url: `https://github.com/${id.split('#')[0]}`,
  description: { zh: `简介 ${id}`, en: `About ${id}` }, category: 'tools', stars, forks: 0, topics: [],
  source: 'discovered', trustLevel: 'manifest_verified', pushedAt: '2026-12-01T00:00:00Z',
  verification: { manifest: 'shape_validated', patch: 'exists', installation: 'not_tested' },
  install: `dsh plugin --profile web add github:${id.split('#')[0]}`,
})
const many = (owner, count, stars) => Array.from({ length: count }, (_, i) => plugin(`${owner}/plugin-${i}`, stars))
const covered = (plugins, prefixes) => plugins.filter(item => prefixes.some(prefix => `/${pluginRoute(item)}`.startsWith(prefix)))

test('popular owners come first and whole initials fill the page budget', () => {
  const plugins = [
    ...many('zeta', 3, 900), ...many('beta', 2, 500),
    ...many('alpha', 10, 1), ...many('Anna', 5, 1), ...many('carl', 12, 1), ...many('dora', 4, 1),
  ]
  const prefixes = selectStaticPrefixes(plugins, { maxPages: 24, popularOwners: 2 })
  // 5 popular pages, then the 15 pages under a/A; c no longer fits, d does.
  assert.deepEqual(prefixes, ['/plugins/A', '/plugins/a', '/plugins/d', '/plugins/beta/', '/plugins/zeta/'])
  assert.equal(covered(plugins, prefixes).length, 24)
  assert.deepEqual(selectStaticPrefixes(plugins, { maxPages: 1, popularOwners: 2 }), [])
  assert.deepEqual(selectStaticPrefixes(plugins, { maxPages: 1_000, popularOwners: 2 }),
    ['/plugins/A', '/plugins/a', '/plugins/c', '/plugins/d', '/plugins/beta/', '/plugins/zeta/'])
})

test('the rules stay within the Cloudflare Pages limits for a large catalog', async () => {
  const letters = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789']
  const plugins = letters.flatMap((letter, i) => Array.from({ length: 5 }, (_, n) => plugin(`${letter}-owner-${n}-${letter === letter.toUpperCase()}/tool`, i * n)))
  const prefixes = selectStaticPrefixes(plugins, { maxPages: plugins.length })
  assert.ok(prefixes.length <= 80)
  const source = await readFile(new URL('../public/_redirects', import.meta.url), 'utf8')
  const blocked = Array.from({ length: 40 }, (_, i) => `blocked/repo-${i}`)
  const rules = redirectsWithStaticPrefixes(source, prefixes, blocked).split('\n').filter(line => line && !line.startsWith('#'))
  assert.ok(rules.filter(rule => /^\S*[*:]/.test(rule)).length <= 100, 'Pages allows 100 dynamic redirects')
  // Only the latest blocks matter; a removed file is not served for longer than a week.
  assert.ok(rules.includes('/plugins/blocked/repo-39/* /404 302'))
  // wrangler rejects a rule ending in /* that covers another rule.
  for (const prefix of prefixes) {
    assert.ok(!prefixes.some(other => other !== prefix && other.startsWith(prefix)), prefix)
  }
})

test('owners whose paths differ only in letter case stay on the Function', () => {
  const plugins = [...many('kelearns', 2, 90), plugin('KeLearns/other', 80), ...many('kim', 2, 70), ...many('lee', 2, 1)]
  const prefixes = selectStaticPrefixes(plugins, { maxPages: 100, popularOwners: 5 })
  assert.deepEqual(prefixes, ['/plugins/kim/', '/plugins/lee/'])
})

test('a sync that changes one plugin changes one page', async t => {
  const template = await readFile(new URL('../plugin-detail.html', import.meta.url), 'utf8')
  const pages = async (minute, stars) => {
    const distDir = await mkdtemp(join(tmpdir(), 'static-churn-'))
    t.after(() => rm(distDir, { recursive: true, force: true }))
    const time = `2026-12-31T00:${minute}:00Z`
    const plugins = [plugin('acme/popular', stars), plugin('acme/second', 7), plugin('acme/third', 5)]
    const shards = createDetailShards({ generatedAt: time, harness: { version: '0.4.0', checkedAt: time }, categories: {}, plugins })
    await writeStaticPluginPages(distDir, { plugins, prefixes: ['/plugins/a'], shards, template, homepage })
    return Promise.all(plugins.map(item => readFile(join(distDir, pluginRoute(item), 'index.html'), 'utf8')))
  }
  const [before, after, grown] = [await pages('10', 23_555), await pages('50', 23_590), await pages('50', 24_010)]
  assert.deepEqual(after.map((page, index) => page === before[index]), [false, true, true])
  assert.match(before[1], /popular.*?23k ★/s)
  assert.match(grown[1], /popular.*?24k ★/s)
  // assets/page-detail.js fills the label in; without scripts it stays away.
  assert.match(before[0], /<span class="freshness" data-freshness hidden><\/span>/)
  assert.doesNotMatch(before.join(), /2026-12-31T00:/)
})

test('an owner with a name that cannot be deployed stays on the Function', t => {
  const warnings = t.mock.method(console, 'warn', () => {})
  for (const id of ['mallory/tool#index.html', 'mallory/tool#packages/Node_Modules', 'mallory/node_modules', 'mallory/.DS_Store', `mallory/tool#${'x'.repeat(260)}`]) {
    const prefixes = selectStaticPrefixes([plugin('mallory/tool', 99), plugin(id), ...many('mike', 3, 50), plugin('lee/tool', 1)], { maxPages: 100, popularOwners: 5 })
    assert.deepEqual(prefixes, ['/plugins/lee/', '/plugins/mike/'], id.slice(0, 40))
  }
  assert.equal(warnings.mock.callCount(), 5)
  // Only the build output directory itself gives these names a meaning.
  const plain = ['functions', '_worker.js', '_headers', '_redirects', '_routes.json', 'index', '404.html', '.github'].map(name => plugin(`acme/${name}`))
  assert.deepEqual(selectStaticPrefixes(plain, { maxPages: 100 }), ['/plugins/acme/'])
})

test('a page that cannot be written returns its prefix to the Function and leaves the others alone', async t => {
  const distDir = await mkdtemp(join(tmpdir(), 'static-failure-'))
  t.after(() => rm(distDir, { recursive: true, force: true }))
  const warnings = t.mock.method(console, 'warn', () => {})
  const template = await readFile(new URL('../plugin-detail.html', import.meta.url), 'utf8')
  // The file of the first plugin and the directory of the second need the same name.
  const plugins = [plugin('mallory/tool'), plugin('mallory/tool#index.html'), ...many('mike', 2, 1), plugin('lee/tool')]
  const shards = createDetailShards({ categories: {}, plugins })
  const write = prefixes => writeStaticPluginPages(distDir, { plugins, prefixes, shards, template, homepage })
  assert.deepEqual(await write(['/plugins/m', '/plugins/lee/']), { prefixes: ['/plugins/lee/'], count: 1 })
  assert.deepEqual(await readdir(join(distDir, 'plugins')), ['lee'])
  assert.match(warnings.mock.calls[0].arguments[0], /^::warning title=.*1 pages could not be written, so the Function answers for 4 plugins: mallory\/tool/)
  // A fault that hits every page belongs to the build and must be seen.
  shards.forEach((_, id) => shards.set(id, {}))
  await assert.rejects(write(['/plugins/lee/']), TypeError)
})

// First matching rule wins, exactly like the Pages asset server; status 200 rewrites.
function resolveRedirect(source, pathname) {
  for (const line of source.split('\n')) {
    if (!line || line.startsWith('#')) continue
    const [from, to, status] = line.split(' ')
    const pattern = from.replace(/[.\\+?^${}()|[\]]/g, '\\$&').replace('*', '(?<splat>.*)').replace(/:owner/, '(?<owner>[^/]+)')
    const match = new RegExp(`^${pattern}$`).exec(pathname)
    if (match) return `${status} ${to.replace(':splat', match.groups?.splat).replace(':owner', match.groups?.owner)}`
  }
  return null
}

test('static files equal the Function output, and every address resolves to one of them', async t => {
  const distDir = await mkdtemp(join(tmpdir(), 'static-pages-'))
  t.after(() => rm(distDir, { recursive: true, force: true }))
  const template = await readFile(new URL('../plugin-detail.html', import.meta.url), 'utf8')
  const plugins = [plugin('acme/tool', 9), plugin('acme/mono#packages/child', 3), plugin('Zed/tool', 1)]
  const shards = createDetailShards({ generatedAt: '2026-12-31T00:00:00Z', harness: { version: '0.4.0-rc.2' }, categories: { tools: { zh: '工具', en: 'Tools' } }, plugins })
  const prefixes = ['/plugins/a']
  assert.deepEqual(await writeStaticPluginPages(distDir, { plugins, prefixes, shards, template, homepage }), { prefixes, count: 2 })

  const render = async path => {
    const context = {
      request: new Request(new URL(path, homepage)),
      waitUntil() {},
      env: { ASSETS: { fetch: async input => {
        const { pathname } = new URL(input)
        if (pathname === '/data/detail-build.json') return Response.json({ version: 'one' })
        if (pathname === '/plugin-detail.html') return new Response(template)
        return Response.json({ homepage, documents: shards.get(/([0-9a-f]{2})\.json$/.exec(pathname)[1]) })
      } } },
    }
    return (await handlePluginDetail(context, 'html', { match: async () => undefined, put: async () => {} })).text()
  }
  for (const item of plugins.slice(0, 2)) {
    const path = `/${pluginRoute(item)}`
    assert.equal(await readFile(join(distDir, path, 'index.html'), 'utf8'), await render(path))
  }
  await assert.rejects(readFile(join(distDir, 'plugins/Zed/tool/index.html')), { code: 'ENOENT' })

  const source = await readFile(new URL('../public/_redirects', import.meta.url), 'utf8')
  const redirects = redirectsWithStaticPrefixes(source, prefixes, ['acme/banned'])
  for (const [path, expected] of [
    ['/', null],
    ['/plugins', '302 /'],
    ['/plugins/', '302 /'],
    ['/plugins/acme', '302 /?q=acme'],
    ['/plugins/acme/', '302 /?q=acme'],
    ['/plugins/acme/tool/', '200 /plugins/acme/tool/'],
    ['/plugins/acme/tool', '200 /plugins/acme/tool'],
    ['/plugins/acme/mono/packages/child/', '200 /plugins/acme/mono/packages/child/'],
    ['/plugins/acme/banned/', '302 /404'],
    ['/plugins/acme/banned/child/', '302 /404'],
    ['/plugins/Zed/tool/', '200 /plugin-detail'],
  ]) assert.equal(resolveRedirect(redirects, path), expected, path)
})

test('the build routes static pages past the Function and keeps the rest on it', async t => {
  const distDir = await mkdtemp(join(tmpdir(), 'static-routes-'))
  t.after(() => rm(distDir, { recursive: true, force: true }))
  const registryPath = join(distDir, '..', `${distDir.split('/').at(-1)}.json`)
  t.after(() => rm(registryPath, { force: true }))
  await mkdir(join(distDir, 'data'), { recursive: true })
  await writeFile(join(distDir, 'plugin-detail.html'), await readFile(new URL('../plugin-detail.html', import.meta.url), 'utf8'))
  // The two spellings of one owner cannot be written safely; they need the Function.
  const plugins = [plugin('acme/tool', 5), plugin('bob/tool', 1), plugin('Bob/other', 1)]
  await writeFile(registryPath, JSON.stringify({ generatedAt: '2026-12-31T00:00:00Z', categories: {}, plugins }))
  const run = async () => {
    await generateSeoFiles({ distDir, registryPath, homepage })
    return JSON.parse(await readFile(join(distDir, '_routes.json'), 'utf8'))
  }
  const routes = await run()
  assert.ok(routes.include.includes('/plugins/*'))
  assert.deepEqual(routes.exclude, ['/plugins/acme/*'])
  await readFile(join(distDir, 'plugins/acme/tool/index.html'))
  await assert.rejects(readFile(join(distDir, 'plugins/bob/tool/index.html')), { code: 'ENOENT' })
  assert.match(await readFile(join(distDir, '_redirects'), 'utf8'), /\n\/plugins\/acme\/\* \/plugins\/acme\/:splat 200\n\/plugins\/\* \/plugin-detail 200\n/)
  // A plugin that left the registry must not keep its file.
  await writeFile(registryPath, JSON.stringify({ generatedAt: '2026-12-31T02:00:00Z', categories: {}, plugins: [plugin('acme/next')] }))
  assert.deepEqual(await run(), routes)
  await assert.rejects(readFile(join(distDir, 'plugins/acme/tool/index.html')), { code: 'ENOENT' })
})
