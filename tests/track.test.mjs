import assert from 'node:assert/strict'
import test from 'node:test'
import { describeQuery, eventOrigin } from '../assets/track.js'
import { handleTrack, validateTrackPayload, visitorDigest } from '../functions/api/track.js'

function trackContext({ payload, origin = 'https://plugin.dshdesk.com', ip = '203.0.113.7', env = {} } = {}) {
  const body = payload === undefined ? undefined : JSON.stringify(payload)
  const headers = { 'content-type': 'application/json' }
  if (origin) headers.origin = origin
  const request = new Request('https://plugin.dshdesk.com/api/track', { method: 'POST', headers, body })
  return {
    request,
    env: {
      TRACKING: {
        points: [],
        writeDataPoint(point) { this.lastPoint = point; this.points.push(point) },
      },
      ...env,
    },
  }
}

test('track payload accepts known events and shaped plugin ids', () => {
  assert.deepEqual(validateTrackPayload({ pluginId: 'acme/plugin', event: 'view' }).value, { pluginId: 'acme/plugin', event: 'view' })
  assert.deepEqual(validateTrackPayload({ pluginId: 'acme/repo#sub', event: 'copy' }).value, { pluginId: 'acme/repo#sub', event: 'copy' })
  for (const pluginId of ['acme/repo#packages/dsh', 'acme/repo#plugins/tools/core']) {
    assert.deepEqual(validateTrackPayload({ pluginId, event: 'view' }).value, { pluginId, event: 'view' })
  }
  assert.ok(validateTrackPayload({ pluginId: 'acme/repo#packages/../dsh', event: 'view' }).error)
  assert.ok(validateTrackPayload({ pluginId: 'acme/plugin', event: 'install' }).error)
  assert.ok(validateTrackPayload({ pluginId: '../etc/passwd', event: 'view' }).error)
  assert.ok(validateTrackPayload({ pluginId: '', event: 'view' }).error)
  assert.ok(validateTrackPayload(null).error)
})

test('handleTrack records a data point with plugin id as index', async () => {
  const context = trackContext({ payload: { pluginId: 'acme/plugin', event: 'copy' }, env: { TRACK_SALT: 'registry-secret' } })
  const response = await handleTrack(context)
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('x-track'), 'recorded')
  assert.deepEqual(context.env.TRACKING.lastPoint.indexes, ['acme/plugin'])
  assert.deepEqual(context.env.TRACKING.lastPoint.blobs.slice(0, 2), ['copy', 'acme/plugin'])
  assert.match(context.env.TRACKING.lastPoint.blobs[2], /^[0-9a-f]{16}$/)
})

test('cross-origin beacons are rejected without recording', async () => {
  const context = trackContext({ payload: { pluginId: 'acme/plugin', event: 'view' }, origin: 'https://evil.example' })
  const response = await handleTrack(context)
  assert.equal(response.headers.get('x-track'), 'rejected')
  assert.equal(context.env.TRACKING.lastPoint, undefined)
})

test('invalid payloads and oversized bodies never reach the dataset', async () => {
  const invalid = trackContext({ payload: { pluginId: 'acme/plugin', event: 'download' } })
  assert.equal((await handleTrack(invalid)).headers.get('x-track'), 'invalid')
  assert.equal(invalid.env.TRACKING.lastPoint, undefined)

  const unbound = trackContext({ payload: { pluginId: 'x'.repeat(300), event: 'view' } })
  assert.equal((await handleTrack(unbound)).headers.get('x-track'), 'invalid')
})

test('missing Analytics Engine binding degrades to a skip, not an error', async () => {
  const context = trackContext({ payload: { pluginId: 'acme/plugin', event: 'view' }, env: { TRACK_SALT: 'registry-secret' } })
  delete context.env.TRACKING
  const response = await handleTrack(context)
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('x-track'), 'skipped')
})

test('a missing TRACK_SALT skips tracking instead of hashing with a public salt', async () => {
  const context = trackContext({ payload: { pluginId: 'acme/plugin', event: 'view' }, env: {} })
  const response = await handleTrack(context)
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('x-track'), 'skipped')
  assert.equal(context.env.TRACKING.lastPoint, undefined)
})

test('visitor digest is stable per ip+salt and differs across salt or ip', async () => {
  const a = await visitorDigest('203.0.113.7', 'salt-a')
  assert.equal(a, await visitorDigest('203.0.113.7', 'salt-a'))
  assert.notEqual(a, await visitorDigest('203.0.113.8', 'salt-a'))
  assert.notEqual(a, await visitorDigest('203.0.113.7', 'salt-b'))
  assert.match(a, /^[0-9a-f]{16}$/)
})

const SALTED = { TRACK_SALT: 'registry-secret' }
const search = { event: 'search', category: 'all', results: 0, narrowed: false, length: 5, script: 'latin', preset: '' }

test('one batch records every valid event of a page visit', async () => {
  const context = trackContext({
    env: SALTED,
    payload: { events: [
      search,
      { event: 'filter', category: 'memory', results: 12, narrowed: true },
      { event: 'copy', pluginId: 'acme/repo#packages/dsh', surface: 'home', origin: 'search' },
      { event: 'copy', pluginId: 'not-an-id' },
    ] },
  })
  const response = await handleTrack(context)
  assert.equal(response.headers.get('x-track'), 'recorded')
  const { points } = context.env.TRACKING
  const visitor = points[0].blobs[2]
  assert.deepEqual(points, [
    { blobs: ['search', '', visitor, 'home', '', 'all', '', 'latin'], doubles: [0, 5, 0], indexes: ['search'] },
    { blobs: ['filter', '', visitor, 'home', '', 'memory', '', ''], doubles: [12, 0, 1], indexes: ['filter'] },
    { blobs: ['copy', 'acme/repo#packages/dsh', visitor, 'home', 'search', '', '', ''], doubles: [0, 0, 0], indexes: ['acme/repo#packages/dsh'] },
  ])
})

test('search text never reaches the dataset, even when a client sends it', async () => {
  const secret = 'sk-live 用户@example.com'
  const context = trackContext({
    env: SALTED,
    payload: { events: [{ ...search, query: secret, preset: secret, script: secret, category: secret, results: secret, length: secret }] },
  })
  await handleTrack(context)
  assert.deepEqual(context.env.TRACKING.lastPoint.blobs.toSpliced(2, 1), ['search', '', 'home', '', 'all', '', 'other'])
  assert.deepEqual(context.env.TRACKING.lastPoint.doubles, [0, 0, 0])
  assert.equal(validateTrackPayload({ ...search, preset: '网页搜索' }).value.preset, '网页搜索')
})

test('batches are bounded in size, count, and index length', async () => {
  const many = trackContext({ env: SALTED, payload: { events: Array(50).fill(search) } })
  await handleTrack(many)
  assert.equal(many.env.TRACKING.points.length, 20)

  const huge = trackContext({ env: SALTED, payload: { events: [search], padding: 'x'.repeat(9000) } })
  assert.equal((await handleTrack(huge)).headers.get('x-track'), 'too-large')
  assert.equal(huge.env.TRACKING.points.length, 0)

  const pluginId = `acme/repo#${'包'.repeat(40)}`
  const long = trackContext({ env: SALTED, payload: { events: [{ event: 'view', pluginId }] } })
  await handleTrack(long)
  assert.equal(long.env.TRACKING.lastPoint.blobs[1], pluginId)
  assert.ok(new TextEncoder().encode(long.env.TRACKING.lastPoint.indexes[0]).length <= 96)
  assert.ok(pluginId.startsWith(long.env.TRACKING.lastPoint.indexes[0]))

  const empty = trackContext({ env: SALTED, payload: { events: [] } })
  assert.equal((await handleTrack(empty)).headers.get('x-track'), 'invalid')
})

test('the visitor digest changes every day', async context => {
  const record = async now => {
    context.mock.timers.reset()
    context.mock.timers.enable({ apis: ['Date'], now })
    const request = trackContext({ env: SALTED, payload: { events: [search] } })
    await handleTrack(request)
    return request.env.TRACKING.lastPoint.blobs[2]
  }
  const morning = await record(Date.UTC(2026, 11, 31, 1))
  assert.equal(await record(Date.UTC(2026, 11, 31, 23)), morning)
  assert.notEqual(await record(Date.UTC(2027, 0, 1, 1)), morning)
})

test('events say whether the visitor came from a search', () => {
  const site = 'https://plugin.dshdesk.com'
  assert.equal(eventOrigin({ query: 'memory', category: 'all' }, '', site), 'search')
  assert.equal(eventOrigin({ query: '', category: 'memory' }, '', site), 'category')
  assert.equal(eventOrigin({ query: '', category: 'all' }, '', site), 'list')
  assert.equal(eventOrigin(null, `${site}/?q=memory&category=tools`, site), 'search')
  assert.equal(eventOrigin(null, `${site}/?category=tools`, site), 'category')
  assert.equal(eventOrigin(null, `${site}/`, site), 'list')
  assert.equal(eventOrigin(null, `${site}/plugins/acme/tool/`, site), 'site')
  assert.equal(eventOrigin(null, 'https://www.google.com/?q=secret', site), 'external')
  assert.equal(eventOrigin(null, '', site), 'external')
})

test('a query is described without its text unless the page suggested it', () => {
  const suggestions = ['记忆', '网页搜索']
  assert.deepEqual(describeQuery('my secret', suggestions), { length: 9, script: 'latin', preset: '' })
  assert.deepEqual(describeQuery('飞书 bot', suggestions), { length: 6, script: 'mixed', preset: '' })
  assert.deepEqual(describeQuery('记忆', suggestions), { length: 2, script: 'han', preset: '记忆' })
  assert.deepEqual(describeQuery('1'.repeat(500), suggestions), { length: 100, script: 'other', preset: '' })
})
