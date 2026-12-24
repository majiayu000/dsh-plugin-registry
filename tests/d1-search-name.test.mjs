import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { buildProjection } from '../experiments/d1/build.mjs'
import { requestOptions, search } from '../experiments/d1/query.js'
import { queryIndex } from '../experiments/shared/query-index.js'

test('D1 and shared index search displayed names absent from repository metadata', async () => {
  const registry = {
    generatedAt: '2026-11-07T00:00:00Z',
    categories: { tools: { zh: '工具', en: 'Tools' } },
    plugins: [
      { id: 'acme/dsh-bundle', name: 'Notebook Canvas', owner: 'acme', category: 'tools', source: 'curated' },
      { id: 'other/canvas', name: 'Canvas Helper', owner: 'other', category: 'tools', source: 'curated' },
    ],
  }
  const db = new DatabaseSync(':memory:')
  try {
    const projection = buildProjection(registry, {})
    db.exec(projection.sql)
    const adapter = { prepare(sql) { return { bind(...params) { return { async all() {
      return { results: db.prepare(sql).all(...params) }
    } } } } } }
    for (const locale of ['zh', 'en']) {
      for (const q of ['Notebook Canvas', 'acme notebook', 'notebook', 'noTeBook CanVas']) {
        const options = requestOptions(new URL('https://example.test/api/search?' + new URLSearchParams({ locale, q })))
        const expected = { total: 1, ids: ['acme/dsh-bundle'] }
        const actual = await search(adapter, options)
        assert.deepEqual({ total: actual.total, ids: actual.items.map(item => item.id) }, expected)
        assert.deepEqual(queryIndex(projection.index, options), expected)
      }
    }
  } finally {
    db.close()
  }
})
