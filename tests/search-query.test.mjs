import assert from 'node:assert/strict'
import test from 'node:test'
import { editDistance, normalizeText, parseReference, parseTerms, splitTerm } from '../assets/search-query.js'
import { SYNONYM_GROUPS } from '../assets/search-synonyms.js'

const words = query => parseTerms(query).map(term => term.text)

test('normalization ignores case, punctuation and the seam between Chinese and Latin text', () => {
  assert.equal(normalizeText('DSH-Better_Sidebar'), 'dsh better sidebar')
  assert.equal(normalizeText('导出PDF文件'), '导出 pdf 文件')
  assert.equal(normalizeText('C++ 调试'), 'c++ 调试')
})

test('long Chinese queries are cut into known words and drop filler', () => {
  assert.deepEqual(words('帮我把会话导出成 PDF'), ['会话', '导出', 'pdf'])
  assert.deepEqual(words('手机上远程控制'), ['手机', '远程控制'])
  assert.deepEqual(words('帮我做个 PPT'), ['ppt'])
  // A query made only of filler still searches for what was typed.
  assert.deepEqual(words('插件'), ['插件'])
  assert.deepEqual(words('  '), [])
})

test('typed Latin words stay whole and are only expanded when the whole word is a synonym', () => {
  assert.deepEqual(words('dsh-memory-lite'), ['dsh memory lite'])
  assert.equal(parseTerms('dsh-memory-lite')[0].strong.length, 0)
  assert.ok(parseTerms('memory')[0].strong.some(needle => needle.text === '记忆'))
  assert.ok(parseTerms('web search')[0].strong.some(needle => needle.text === '网页搜索'))
})

test('partial matching splits unknown Chinese runs and Latin phrases, not synonyms', () => {
  assert.deepEqual(splitTerm(parseTerms('写周计划')[0]).map(term => term.text).slice(0, 1), ['写周'])
  assert.deepEqual(splitTerm(parseTerms('foo-bar-baz')[0]).map(term => term.text), ['foo', 'bar', 'baz'])
  assert.equal(splitTerm(parseTerms('记忆')[0]).length, 1)
})

test('synonym words are written in the form the index uses', () => {
  for (const { words: list, also = [] } of SYNONYM_GROUPS) {
    assert.ok(list.length > 1, list[0])
    for (const word of [...list, ...also]) {
      const bare = word.replace(/\*$/, '')
      assert.equal(normalizeText(bare).replaceAll(' ', ''), bare.replaceAll(' ', ''), `${word} can never match`)
    }
  }
})

test('repository links, install commands and package pages are recognized', () => {
  const hindsight = { id: 'vectorize-io/hindsight', qualifier: '', explicit: true }
  for (const text of ['https://github.com/vectorize-io/hindsight', 'github.com/vectorize-io/hindsight.git', 'http://www.github.com/vectorize-io/hindsight/issues?q=1#top',
    'git@github.com:vectorize-io/hindsight.git', 'github:vectorize-io/hindsight', '  "https://github.com/vectorize-io/hindsight" ', 'https://plugin.dshdesk.com/plugins/vectorize-io/hindsight/']) {
    assert.deepEqual(parseReference(text), hindsight, text)
  }
  assert.deepEqual(parseReference('$ dsh plugin --profile web add github:acme/tools#0123456789abcdef0123456789abcdef01234567&path:packages/notify'),
    { id: 'acme/tools', qualifier: 'packages/notify', explicit: true })
  assert.deepEqual(parseReference('https://github.com/acme/tools/tree/main/packages/notify'), { id: 'acme/tools', qualifier: 'packages/notify', explicit: true })
  assert.deepEqual(parseReference('dsh plugin add @acme/tools@latest'), { packageName: '@acme/tools', explicit: true })
  assert.deepEqual(parseReference('https://www.npmjs.com/package/@acme/tools/v/1.0.0'), { packageName: '@acme/tools', explicit: true })
  assert.deepEqual(parseReference('https://github.com/acme'), { owner: 'acme', explicit: true })
  assert.deepEqual(parseReference('ui/ux'), { id: 'ui/ux', qualifier: '', explicit: false })
  for (const text of ['', 'memory', '记忆 插件', 'https://github.com/topics/dsh-plugin', 'https://example.com/a/b', 'a/b/c']) assert.equal(parseReference(text), null, text)
})

test('edit distance counts swapped letters once and stops at its limit', () => {
  assert.equal(editDistance('hindsigth', 'hindsight', 2), 1)
  assert.equal(editDistance('notifer', 'notifier', 2), 1)
  assert.equal(editDistance('memory', 'terminal', 2), 3)
})
