import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { detailFields } from '../assets/detail-view.js'

const plugin = { id: 'acme/tool', name: 'Tool', owner: 'acme', url: 'https://github.com/acme/tool' }

test('plugin detail shows real maintenance metadata with honest fallbacks', async () => {
  const html = await readFile(new URL('../plugin-detail.html', import.meta.url), 'utf8')
  const missing = detailFields({ plugin, categories: {} })
  const filled = detailFields({ categories: {}, plugin: {
    ...plugin, language: 'TypeScript', pushedAt: '2026-08-20T10:00:00Z', license: 'MIT', latestRelease: { tag: 'v1.2.0' }, packageName: 'dsh-tool', profile: 'tui',
  } })
  const expected = {
    'language-status': 'TypeScript', 'updated-status': '2026-08-20', 'license-status': 'MIT',
    'release-status': 'v1.2.0', 'package-status': 'dsh-tool', 'profile-status': 'tui',
  }
  for (const [id, text] of Object.entries(expected)) {
    assert.match(html, new RegExp(`id="${id}"`))
    assert.equal(filled[id].text, text)
    assert.equal(missing[id].text, id === 'profile-status' ? 'web' : '未提供')
  }
  assert.match(html, /最近更新/)
  assert.equal(filled['updated-status'].attributes.title, 'GitHub 仓库最后推送时间')
})
