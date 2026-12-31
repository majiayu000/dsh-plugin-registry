import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { manifestLabel, pluginRowMarkup, sourceName } from '../assets/plugin-markup.js'

test('public source labels describe the community catalog without implying endorsement', async () => {
  const files = await Promise.all([
    readFile('assets/plugin-markup.js', 'utf8'),
    readFile('assets/detail-view.js', 'utf8'),
    readFile('assets/install-dialog.js', 'utf8'),
    readFile('assets/plugins.js', 'utf8'),
    readFile('assets/repository-checker.js', 'utf8'),
    readFile('assets/page-browse.js', 'utf8'),
    readFile('assets/page-dashboard.js', 'utf8'),
    readFile('assets/page-detail.js', 'utf8'),
    readFile('plugin-detail.html', 'utf8'),
    readFile('index.html', 'utf8'),
    readFile('dashboard.html', 'utf8'),
  ])
  const copy = files.join('\n')

  assert.doesNotMatch(copy, /精选注册表|仅看精选|通过精选目录收录/)
  assert.doesNotMatch(files.slice(0, 4).join('\n'), /社区目录收录/)
  const curated = { id: 'acme/tool', name: 'Tool', owner: 'acme', source: 'curated' }
  assert.match(pluginRowMarkup(curated, 0), /来源：社区目录/)
  assert.equal(sourceName(curated, true), 'Community catalog')
  assert.equal(manifestLabel({ verification: { manifest: 'shape_validated' } }), 'Manifest 格式检查通过')
  assert.equal(manifestLabel(curated), 'Manifest 未检查')
})
