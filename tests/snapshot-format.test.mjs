import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSnapshot, warnBeforeGitFileLimit } from '../scripts/snapshot-format.mjs'

const document = {
  schemaVersion: 2,
  categories: { tools: { zh: '工具', en: 'Tools' } },
  omitted: undefined,
  empty: [],
  plugins: [{ id: 'a/one', topics: ['x', 'y'], note: 'line\nbreak' }, { id: 'b/two', topics: [] }],
}

test('snapshots keep the same data with one row per line', () => {
  const text = formatSnapshot(document)
  assert.equal(JSON.stringify(JSON.parse(text)), JSON.stringify(document))
  assert.equal(text, `{
"schemaVersion":2,
"categories":{"tools":{"zh":"工具","en":"Tools"}},
"empty":[],
"plugins":[
{"id":"a/one","topics":["x","y"],"note":"line\\nbreak"},
{"id":"b/two","topics":[]}
]
}
`)
})

test('changing one plugin changes one line', () => {
  const changed = structuredClone(document)
  changed.plugins[0].topics.push('z')
  const before = formatSnapshot(document).split('\n')
  const after = formatSnapshot(changed).split('\n')
  assert.equal(after.length, before.length)
  assert.equal(after.filter((line, index) => line !== before[index]).length, 1)
})

test('a snapshot near the GitHub file limit is reported', t => {
  const warn = t.mock.method(console, 'warn', () => {})
  assert.equal(warnBeforeGitFileLimit('plugins.json', 'small'), false)
  assert.equal(warnBeforeGitFileLimit('plugins.json', 'x'.repeat(84 * 1024 * 1024)), true)
  assert.equal(warn.mock.callCount(), 1)
  assert.match(warn.mock.calls[0].arguments[0], /^::warning title=Git file size::plugins\.json is 88080384 bytes/)
})
