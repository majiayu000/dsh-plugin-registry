import assert from 'node:assert/strict'
import test from 'node:test'
import { checkDeployment, expectedDeployment } from '../scripts/check-deployment.mjs'

const site = 'https://registry.test/'
const expected = {
  build: 'build-2', browseFile: 'data/browse-222222222222.json', indexed: 2, indexNeedsFunction: false,
  staticPath: '/plugins/acme/tool/', functionPath: '/plugins/zed/tool/pkg/',
}
const page = (body, headers = {}) => ({ status: 200, body, headers })
const home = (browse, script) => page(`<html data-registry-src="data/browse-${browse}.json"><script async src="/assets/${script}.js"></script></html>`)
const plugin = (path, cache) => page(`<html><link rel="canonical" href="https://registry.test${path}"></html>`, { 'cache-control': cache })
const template = page('<html><title>Plugin</title></html>', { 'cache-control': 'public, max-age=0, must-revalidate' })
const script = page('', { 'content-type': 'text/javascript' })
const down = { status: 500, body: '' }
const healthy = {
  '/data/detail-build.json': page('{"version":"build-2"}'),
  '/': home('222222222222', 'app-2'),
  '/assets/app-2.js': script,
  '/plugins/acme/tool/': plugin('/plugins/acme/tool/', 'public, max-age=0, must-revalidate'),
  '/plugins/zed/tool/pkg/': plugin('/plugins/zed/tool/pkg/', 'public, max-age=300'),
  '/data/plugin-index.json': page('{"format":1,"plugins":[{},{}]}'),
}
const missing = { status: 404, body: '' }

/** `pages` maps a path to its answer, a list of answers in order, or a function of the waits so far. */
async function check(changes = {}, wanted = {}) {
  const requests = []
  const waits = []
  const pages = { ...healthy, ...changes }
  const result = await checkDeployment({
    site, expected: { ...expected, ...wanted },
    wait: async ms => { waits.push(ms) },
    async fetchImpl(url) {
      const { pathname } = new URL(url)
      requests.push(pathname)
      const answers = [typeof pages[pathname] === 'function' ? pages[pathname](waits.length) : pages[pathname] || missing].flat()
      const { status, body, headers } = answers[Math.min(requests.filter(path => path === pathname).length, answers.length) - 1]
      return new Response(body, { status, headers })
    },
  })
  return { ...result, requests, waits }
}

test('a healthy deployment is confirmed with six requests', async () => {
  const { passed, warnings, failures, requests, waits } = await check()
  assert.deepEqual(passed, ['build', 'home', 'static page', 'function page', 'index'])
  assert.deepEqual([warnings, failures, waits], [[], [], []])
  assert.equal(requests.length, 6)
})

test('answers of the previous build never pass or fail the new one', async () => {
  // The previous site was healthy; the new one, live after 45 seconds, is broken.
  const since = (before, after) => waits => waits < 3 ? before : after
  const broken = await check({
    '/data/detail-build.json': since(page('{"version":"build-1"}'), healthy['/data/detail-build.json']),
    '/': since(home('111111111111', 'app-1'), page('<html></html>')),
    '/assets/app-1.js': since(script, missing),
    '/plugins/acme/tool/': since(healthy['/plugins/acme/tool/'], missing),
    '/plugins/zed/tool/pkg/': since(healthy['/plugins/zed/tool/pkg/'], down),
    '/data/plugin-index.json': since(page('{"format":1,"plugins":[{}]}'), page('{"format":1,"plugins":[]}')),
  })
  assert.deepEqual(broken.passed, ['build'])
  assert.deepEqual(broken.failures, [
    'home: the homepage has no application script', 'static page: /plugins/acme/tool/ returned HTTP 404',
    'function page: /plugins/zed/tool/pkg/ returned HTTP 500', 'index: plugin-index.json lists 0 plugins instead of 2',
  ])
  assert.deepEqual(broken.requests.slice(0, 5), [...Array(4).fill('/data/detail-build.json'), '/'])

  // The other way round, a script name read from the previous homepage is not requested again.
  const late = await check({ '/': [home('111111111111', 'app-1'), healthy['/']] })
  assert.deepEqual(late.failures, [])
  assert.ok(!late.requests.includes('/assets/app-1.js'))
  assert.equal(late.waits.length, 1)
})

test('without the new build nothing else is judged', async () => {
  const older = await check({ '/data/detail-build.json': page('{"version":"build-1"}'), '/': down })
  assert.deepEqual([older.passed, older.failures], [[], []])
  assert.match(older.warnings.join(), /serves build build-1, not the one just deployed \(build-2\), so nothing else was checked/)
  assert.ok(older.requests.every(path => path === '/data/detail-build.json'))
  assert.equal(older.waits.reduce((sum, ms) => sum + ms, 0), 120_000)

  const unreachable = await check({ '/data/detail-build.json': down })
  assert.deepEqual(unreachable.failures, ['build: /data/detail-build.json returned HTTP 500'])

  const challenge = { status: 403, body: '', headers: { 'cf-mitigated': 'challenge' } }
  const blocked = await check({ '/data/detail-build.json': challenge })
  assert.deepEqual([blocked.failures, blocked.waits], [[], []])
  assert.match(blocked.warnings.join(), /browser check/)

  // Another deployment went live between the first request and the page checks.
  const replaced = await check({ '/data/detail-build.json': [healthy['/data/detail-build.json'], page('{"version":"build-3"}')], '/': home('333333333333', 'app-3') })
  assert.deepEqual(replaced.failures, [])
  assert.match(replaced.warnings.join(), /another deployment replaced build build-2/)
})

test('broken pages are failures after three rounds', async () => {
  for (const [path, answer, message] of [
    ['/', down, /^home: \/ returned HTTP 500/],
    ['/', home('111111111111', 'app-2'), /^home: the homepage does not name data\/browse-222222222222\.json/],
    ['/assets/app-2.js', page('<html></html>', { 'content-type': 'text/html' }), /^home: \/assets\/app-2\.js is served as text\/html/],
    ['/plugins/acme/tool/', missing, /^static page: .* returned HTTP 404/],
    ['/plugins/acme/tool/', template, /^static page: .* is the bare template/],
    ['/plugins/zed/tool/pkg/', plugin('/', ''), /^function page: .* did not return that plugin's page/],
    ['/data/plugin-index.json', page('{"plugins":[{},{}]}'), /^index: plugin-index\.json is not a plugin index/],
    ['/data/plugin-index.json', page('{"format":1,"plugins":[{}]}'), /^index: .* lists 1 plugins instead of 2/],
  ]) {
    const { failures, requests } = await check({ [path]: answer })
    assert.equal(failures.length, 1, path)
    assert.match(failures[0], message)
    assert.equal(requests.filter(request => request === path).length, 3)
  }
})

test('Functions that do not run are reported as a warning', async () => {
  const stopped = await check({ '/plugins/zed/tool/pkg/': template })
  assert.deepEqual([stopped.passed, stopped.failures], [['build', 'home', 'static page', 'index'], []])
  assert.match(stopped.warnings.join(), /^function page: Functions are not running \(the daily quota is probably spent\)/)

  // A packed index needs a Function too and is missing for the same reason.
  const packed = await check({ '/plugins/zed/tool/pkg/': template, '/data/plugin-index.json': missing }, { indexNeedsFunction: true })
  assert.deepEqual(packed.failures, [])
  assert.equal(packed.warnings.length, 2)
})

test('a static page answered by the Function is reported, because it still spends quota', async () => {
  const { failures, warnings } = await check({ '/plugins/acme/tool/': plugin('/plugins/acme/tool/', 'public, max-age=300') })
  assert.deepEqual(failures, [])
  assert.match(warnings.join(), /^static page: .* came from the Function although _routes\.json excludes it/)
})

test('the samples are one page that the build wrote and one that needs the Function', async () => {
  const sample = (exclude, ids) => expectedDeployment({
    build: { version: 'b' }, home: '<html data-registry-src="data/browse-1.json">', indexed: 1,
    routes: { include: ['/plugins/*', '/data/plugin-index.json'], exclude }, plugins: ids.map(id => ({ id })),
  })
  const both = sample(['/plugins/ac*', '/plugins/Bob/*'], ['Bobby/one', 'Bob/tool#a+b', 'acme/tool'])
  assert.equal(both.functionPath, '/plugins/Bobby/one/')
  assert.equal(both.staticPath, '/plugins/Bob/tool/a%2Bb/')
  assert.deepEqual([both.build, both.browseFile, both.indexNeedsFunction], ['b', 'data/browse-1.json', true])
  assert.equal(sample([], ['acme/tool']).staticPath, undefined)
  const { passed, warnings } = await check({}, { staticPath: undefined })
  assert.deepEqual([passed, warnings], [['build', 'home', 'function page', 'index'], []])
})
