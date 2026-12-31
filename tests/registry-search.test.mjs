import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDefaultPluginOrder, createPluginSearchIndex, filterPluginSearchIndex, searchContext, searchPlugins } from '../assets/registry-search.js'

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

const categories = { memory: { zh: '记忆与知识库', en: 'Memory & Knowledge' }, notify: { zh: '通知与集成', en: 'Notifications' }, tools: { zh: '工具', en: 'Tools' } }
const catalog = [
  { id: 'acme/dsh-recall-bank', category: 'memory', description: { en: 'Long-term store for agents' }, stars: 900 },
  { id: 'acme/dsh-attic', category: 'memory', description: { en: 'Old store' }, stars: 0 },
  { id: 'acme/memory-kit', category: 'tools', description: { zh: '一套小工具' }, stars: 0 },
  { id: 'acme/dsh-notify', category: 'notify', description: { en: 'Desktop alerts' }, stars: 40 },
  { id: 'eyes/dsh-vision', category: 'tools', description: { en: 'Image understanding for text models' }, stars: 10 },
  { id: 'boss/dsh-supervision', category: 'tools', description: { en: 'Agent supervision board' }, stars: 5000 },
  { id: 'talk/dsh-export', category: 'tools', description: { zh: '把会话导出为 PDF 或 Markdown' }, stars: 3 },
  { id: 'talk/dsh-music-player', category: 'tools', description: { en: 'Plays local music' }, stars: 3 },
  { id: 'side/DSH-better-sidebar', category: 'tools', description: { zh: '侧栏工作台' }, stars: 70 },
  { id: 'mono/suite#notify', name: 'suite-notify', category: 'notify', description: { en: 'Webhook' }, stars: 7 },
  { id: 'mono/suite#export', name: 'suite-export', category: 'tools', description: { en: 'Webhook' }, stars: 7 },
  { id: 'cli/dsh-terminal-app', category: 'tools', profile: 'tui', packageName: '@cli/app', description: { en: 'Runs anywhere' }, stars: 1 },
].map(plugin => ({ profile: 'web', owner: plugin.id.split('/')[0], name: plugin.name || plugin.id.split('/')[1], source: 'discovered', ...plugin }))
const catalogIndex = createPluginSearchIndex(catalog, plugin => searchContext(plugin, categories))
const find = (query, options) => searchPlugins(catalogIndex, { query, ...options })
const ids = (query, options) => find(query, options).plugins.map(plugin => plugin.id)

test('Chinese and English names of the same need find the same plugins', () => {
  for (const query of ['记忆', 'memory']) assert.deepEqual(new Set(ids(query)), new Set(['acme/dsh-recall-bank', 'acme/dsh-attic', 'acme/memory-kit']), query)
  for (const query of ['通知', '提醒', 'notification']) assert.ok(ids(query).includes('acme/dsh-notify'), query)
  // Matching through the category alone scores too, so quality can order those rows.
  assert.ok(ids('记忆').indexOf('acme/dsh-recall-bank') < ids('记忆').indexOf('acme/dsh-attic'))
})

test('Latin synonyms respect word boundaries', () => {
  assert.deepEqual(ids('图片识别'), ['eyes/dsh-vision'])
  assert.deepEqual(ids('vision'), ['eyes/dsh-vision'])
  assert.deepEqual(ids('superv'), ['boss/dsh-supervision'])
})

test('the web profile is not searchable, other profiles are', () => {
  assert.deepEqual(ids('web').sort(), ['mono/suite#export', 'mono/suite#notify'], 'only the two Webhook descriptions')
  assert.deepEqual(ids('tui'), ['cli/dsh-terminal-app'])
})

test('full names win and hyphens are optional', () => {
  assert.equal(ids('bettersidebar')[0], 'side/DSH-better-sidebar')
  assert.equal(ids('better sidebar')[0], 'side/DSH-better-sidebar')
  assert.equal(ids('dsh-vision')[0], 'eyes/dsh-vision')
})

test('whole sentences match all their words, and scarce results are topped up with similar ones', () => {
  assert.equal(ids('帮我把会话导出成 PDF')[0], 'talk/dsh-export')
  const player = find('音乐播放器')
  assert.equal(player.match, 'all')
  assert.equal(player.exact, 1)
  assert.equal(player.plugins[0].id, 'talk/dsh-music-player')
  // Typing a plugin's own name is already the answer.
  assert.deepEqual(ids('music-player'), ['talk/dsh-music-player'])
  const partial = find('导出周计划表')
  assert.equal(partial.match, 'similar')
  assert.equal(partial.exact, 0)
  assert.ok(partial.plugins.some(plugin => plugin.id === 'talk/dsh-export'))
})

test('misspelled names are corrected only when nothing matches as typed', () => {
  const found = find('sidebra')
  assert.equal(found.match, 'corrected')
  assert.equal(found.corrected, 'sidebar')
  assert.equal(found.plugins[0].id, 'side/DSH-better-sidebar')
  assert.equal(find('vision').match, 'all')
  assert.deepEqual(find('zzzzqq'), { match: 'none', plugins: [], exact: 0, hidden: 0, unlisted: null })
})

test('repository links open the listed entries and report unlisted ones', () => {
  assert.deepEqual(find('https://github.com/MONO/suite').plugins.map(plugin => plugin.id).sort(), ['mono/suite#export', 'mono/suite#notify'])
  assert.equal(ids('https://github.com/mono/suite/tree/main/packages/notify')[0], 'mono/suite#notify')
  assert.deepEqual(ids('dsh plugin add @cli/app@latest'), ['cli/dsh-terminal-app'])
  const moved = find('https://github.com/someone/dsh-vision')
  assert.equal(moved.unlisted, 'someone/dsh-vision')
  assert.equal(moved.match, 'similar')
  assert.equal(moved.plugins[0].id, 'eyes/dsh-vision')
  assert.equal(find('dsh plugin add github:a/zzzzqq').unlisted, 'a/zzzzqq')
})

test('filters that hide every full match are not replaced by looser matches', () => {
  assert.deepEqual(find('通知', { category: 'memory' }), { match: 'all', plugins: [], exact: 0, hidden: 0, unlisted: null })
})

test('hidden entries are counted, not shown, unless their address was pasted', () => {
  const hide = plugin => plugin.id === 'acme/dsh-attic'
  const found = find('记忆', { hide })
  assert.equal(found.hidden, 1)
  assert.ok(!found.plugins.some(hide))
  assert.deepEqual(ids('github.com/acme/dsh-attic', { hide }), ['acme/dsh-attic'])
  assert.equal(find('', { hide }).hidden, 1)
})

test('language and custom filters apply before similar results are added', () => {
  const only = plugin => plugin.owner === 'talk'
  assert.ok(find('导出周计划表', { only }).plugins.every(only))
  assert.deepEqual(ids('', { language: 'Rust' }), [])
})
