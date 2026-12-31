import assert from 'node:assert/strict'
import test from 'node:test'
import { checkDeployment } from '../scripts/check-deployment.mjs'

const site = 'https://registry.test/'
const expected = { build: 'build-2', pluginPath: '/plugins/acme/dsh-plugin/', indexed: 2 }
const page = (body, headers = {}) => ({ status: 200, body, headers })
const healthy = {
  '/data/detail-build.json': page('{"version":"build-2"}'),
  '/': page('<html><script defer src="/assets/app-1.js"></script></html>'),
  '/assets/app-1.js': page('', { 'content-type': 'text/javascript' }),
  '/plugins/acme/dsh-plugin/': page('<html><link rel="canonical" href="https://registry.test/plugins/acme/dsh-plugin/"></html>'),
  '/data/plugin-index.json': page('{"format":1,"plugins":[{},{}]}'),
}

async function check(changes = {}) {
  const requests = []
  const waits = []
  const pages = { ...healthy, ...changes }
  const result = await checkDeployment({
    site, expected,
    wait: async ms => { waits.push(ms) },
    async fetchImpl(url) {
      const { pathname } = new URL(url)
      requests.push(pathname)
      const answers = [pages[pathname]].flat()
      const { status, body, headers } = answers[Math.min(requests.filter(path => path === pathname).length, answers.length) - 1]
      return new Response(body, { status, headers })
    },
  })
  return { ...result, requests, waits }
}

test('a healthy deployment is confirmed with five requests', async () => {
  const { passed, warnings, failures, requests, waits } = await check()
  assert.deepEqual(passed, ['build', 'home', 'script', 'plugin', 'index'])
  assert.deepEqual([warnings, failures, waits], [[], [], []])
  assert.equal(requests.length, 5)
})

test('only the checks that failed are repeated while a deployment spreads', async () => {
  const { passed, requests, waits } = await check({
    '/data/detail-build.json': [page('{"version":"build-1"}'), healthy['/data/detail-build.json']],
    '/': [{ status: 503, body: '' }, healthy['/']],
  })
  assert.equal(passed.length, 5)
  assert.deepEqual(requests.slice(4), ['/data/detail-build.json', '/', '/assets/app-1.js'])
  assert.equal(waits.length, 1)
})

test('broken pages are failures after three rounds', async () => {
  for (const [path, answer, message] of [
    ['/', { status: 500, body: '' }, /^home: \/ returned HTTP 500/],
    ['/', page('<html></html>'), /^home: the page has no application script/],
    ['/assets/app-1.js', page('<html></html>', { 'content-type': 'text/html' }), /^script: \/assets\/app-1\.js is served as text\/html/],
    ['/plugins/acme/dsh-plugin/', { status: 404, body: '' }, /^plugin: .* returned HTTP 404/],
    ['/plugins/acme/dsh-plugin/', page('<html><link rel="canonical" href="https://registry.test/"></html>'), /^plugin: .* did not return that plugin's page/],
    ['/data/plugin-index.json', page('{"format":1,"plugins":[]}'), /^index: plugin-index\.json is not a plugin index/],
    ['/data/plugin-index.json', page('{"format":1,"plugins":[{}]}'), /^index: .* lists 1 plugins instead of 2/],
  ]) {
    const { failures, requests } = await check({ [path]: answer })
    assert.equal(failures.length, 1, path)
    assert.match(failures[0], message)
    assert.equal(requests.filter(request => request === path).length, 3)
  }
})

test('an older build, the static plugin fallback, and a browser challenge are warnings', async () => {
  const older = await check({ '/data/detail-build.json': page('{"version":"build-1"}'), '/data/plugin-index.json': page('{"format":1,"plugins":[{}]}') })
  assert.deepEqual(older.failures, [])
  assert.match(older.warnings.join(), /serves build build-1, not the one just deployed \(build-2\)/)

  const fallback = await check({ '/plugins/acme/dsh-plugin/': page('<html><title>Plugin</title></html>') })
  assert.deepEqual(fallback.failures, [])
  assert.match(fallback.warnings.join(), /static fallback; the daily Functions quota/)

  const challenge = { status: 403, body: '', headers: { 'cf-mitigated': 'challenge' } }
  const blocked = await check(Object.fromEntries(Object.keys(healthy).map(path => [path, challenge])))
  assert.deepEqual(blocked.failures, [])
  assert.equal(blocked.warnings.length, 5)
  assert.equal(blocked.waits.length, 2)
})
