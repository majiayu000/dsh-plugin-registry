import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDefaultPluginOrder, createPluginSearchIndex, filterPluginSearchIndex } from '../assets/registry-search.js'

const plugins = [
  { id: 'acme/memory', category: 'memory', source: 'curated', verification: { manifest: 'not_checked' } },
  { id: 'acme/terminal', category: 'ui', source: 'discovered', verification: { manifest: 'shape_validated' } },
  { id: 'other/notifier', category: 'notify', source: 'discovered', verification: { manifest: 'shape_validated' } },
  { id: 'candidate/no-bundle', category: '', source: 'discovered', trustLevel: 'pending_review', verification: { manifest: 'not_validated' } },
]

test('searchable text is normalized once when the index is created', () => {
  let builds = 0
  const index = createPluginSearchIndex(plugins, function (plugin) {
    builds += 1
    return plugin.id.toUpperCase()
  })

  assert.equal(builds, plugins.length)
  assert.deepEqual(filterPluginSearchIndex(index, { query: 'ACME' }), plugins.slice(0, 2))
  assert.deepEqual(filterPluginSearchIndex(index, { query: 'terminal' }), [plugins[1]])
  assert.equal(builds, plugins.length)
})

test('category and curated filters compose with text search', () => {
  const index = createPluginSearchIndex(plugins, function (plugin) { return plugin.id })

  assert.deepEqual(filterPluginSearchIndex(index, { category: 'ui' }), [plugins[1]])
  assert.deepEqual(filterPluginSearchIndex(index, { curatedOnly: true, query: 'memory' }), [plugins[0]])
  assert.deepEqual(filterPluginSearchIndex(index, { category: 'ui', curatedOnly: true }), [])
  assert.deepEqual(filterPluginSearchIndex(index, { source: 'discovered' }), plugins.slice(1))
  assert.deepEqual(filterPluginSearchIndex(index, { manifest: 'not_checked' }), [plugins[0]])
  assert.deepEqual(filterPluginSearchIndex(index, { source: 'discovered', manifest: 'shape_validated', query: 'acme terminal' }), [plugins[1]])
  assert.deepEqual(filterPluginSearchIndex(index, { manifest: 'not_validated' }), [plugins[3]])
})

test('search ranks exact names ahead of popular description-only matches', () => {
  const ranked = [
    { id: 'popular/toolkit', name: 'toolkit', description: { en: 'Includes terminal helpers' }, stars: 500 },
    { id: 'acme/terminal', name: 'terminal', description: { en: 'A focused terminal' }, stars: 1 },
  ]
  const index = createPluginSearchIndex(ranked, function (plugin) {
    return plugin.id + ' ' + plugin.description.en
  })
  assert.deepEqual(filterPluginSearchIndex(index, { query: 'terminal' }), [ranked[1], ranked[0]])
})

test('default order ranks published plugins by stars and keeps GitHub candidates last', () => {
  const candidate = { id: 'popular/candidate', stars: 12_000, trustLevel: 'pending_review', source: 'discovered', verification: { manifest: 'not_validated' } }
  const curated = { id: 'curated/plugin', stars: 2_000, trustLevel: 'curated', source: 'curated', verification: { manifest: 'not_checked' } }
  const verified = { id: 'verified/plugin', stars: 500, trustLevel: 'manifest_verified', source: 'discovered', verification: { manifest: 'shape_validated' } }
  const recommended = { id: 'recommended/plugin', stars: 1, special: true, trustLevel: 'manifest_verified', source: 'discovered', verification: { manifest: 'shape_validated' } }

  assert.deepEqual([candidate, curated, verified, recommended].sort(compareDefaultPluginOrder), [curated, verified, recommended, candidate])
})

test('display names are searchable even when absent from repository metadata', () => {
  const named = { id: 'acme/dsh-bundle', name: 'Notebook Canvas', owner: 'acme', source: 'curated' }
  const other = { id: 'other/canvas', name: 'Canvas Helper', owner: 'other', source: 'curated' }
  const index = createPluginSearchIndex([named, other], plugin => plugin.id + ' ' + plugin.owner)
  assert.deepEqual(filterPluginSearchIndex(index, { query: 'NOTEBOOK canvas' }), [named])
  assert.deepEqual(filterPluginSearchIndex(index, { query: 'acme notebook' }), [named])
  assert.deepEqual(filterPluginSearchIndex(index, { query: 'canvas absent' }), [])
})
