import assert from 'node:assert/strict'
import test from 'node:test'
import { findPluginById, loadPluginDocument, pluginIdFromPath } from '../assets/plugin-detail.js'
import { pluginRouteFromId, pluginShardFilename } from '../assets/plugin-route.js'

const plugins = [
  { id: 'Acme/First' },
  { id: 'Other/Second' },
]

test('plugin detail lookup is case-insensitive for an exact ID', () => {
  assert.equal(findPluginById(plugins, 'acme/first'), plugins[0])
})

test('plugin detail lookup never falls back to another plugin', () => {
  assert.equal(findPluginById(plugins, 'missing/plugin'), null)
  assert.equal(findPluginById(plugins, ''), null)
  assert.equal(findPluginById([], 'acme/first'), null)
})

test('embedded data must exist, parse, and match the requested plugin', async () => {
  const { readPluginDocument } = await import('../assets/plugin-detail.js')
  const doc = text => ({ getElementById: () => text === null ? null : { textContent: text } })
  const data = { plugin: { id: 'acme/plugin', install: 'dsh plugin add example' }, related: [] }
  assert.deepEqual(readPluginDocument(doc(JSON.stringify(data)), 'ACME/plugin'), data)
  assert.throws(() => readPluginDocument(doc(null), 'acme/plugin'), /Missing embedded/)
  assert.throws(() => readPluginDocument(doc('{'), 'acme/plugin'), SyntaxError)
  assert.throws(() => readPluginDocument(doc('{}'), 'acme/plugin'), /Invalid embedded/)
  assert.throws(() => readPluginDocument(doc(JSON.stringify(data)), 'acme/other'), /Invalid embedded/)
})

test('a plugin address resolves back to the ID it was built from', () => {
  for (const id of ['acme/tool', 'Acme/repo#包/core', 'acme/mono#packages/a']) {
    assert.equal(pluginIdFromPath('/' + pluginRouteFromId(id)), id)
  }
  assert.equal(pluginIdFromPath('/plugins/acme/tool'), 'acme/tool')
  for (const path of ['/plugins/', '/plugins/acme/', '/plugin-detail', '/plugins/acme/repo/%ZZ/', '/plugins/acme/repo/a%2Fb/', '/plugins/acme/..%2F/']) {
    assert.equal(pluginIdFromPath(path), null, path)
  }
})

test('static shards answer lookups without a Function and never return another plugin', async () => {
  const record = { plugin: { id: 'Acme/Tool' }, related: [] }
  const requests = []
  const serve = (body, status = 200) => async path => { requests.push(path); return new Response(JSON.stringify(body), { status }) }
  assert.deepEqual(await loadPluginDocument('acme/TOOL', serve({ documents: { 'acme/tool': record } })), record)
  assert.deepEqual(requests, [`data/plugin-shards/${pluginShardFilename('Acme/Tool')}.json`])
  assert.equal(await loadPluginDocument('acme/other', serve({ documents: { 'acme/tool': record } })), null)
  assert.equal(await loadPluginDocument('__proto__', serve({ documents: {} })), null)
  await assert.rejects(loadPluginDocument('acme/tool', serve({}, 503)), /HTTP 503/)
  await assert.rejects(loadPluginDocument('acme/tool', serve({})), /Invalid plugin detail shard/)
  await assert.rejects(loadPluginDocument('acme/tool', serve({ documents: { 'acme/tool': { plugin: { id: 'other/tool' } } } })), /Invalid plugin detail record/)
})
