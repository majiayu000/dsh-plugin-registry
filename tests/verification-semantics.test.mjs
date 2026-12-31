import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { detailFields } from '../assets/detail-view.js'
import { githubSpecIsPinned, parseInstallCommand } from '../assets/install-command.js'

test('schema v2 separates manifest, patch, and installation evidence', async () => {
  const schema = JSON.parse(await readFile('schema/registry.schema.json', 'utf8'))
  const pluginSchema = schema.properties.plugins.items

  assert.equal(schema.properties.schemaVersion.const, 2)
  assert.ok(pluginSchema.required.includes('verification'))
  assert.equal(pluginSchema.properties.verification.properties.installation.const, 'not_tested')
  assert.equal(pluginSchema.properties.verified, undefined)
  assert.equal(pluginSchema.properties.installable, undefined)
})

test('published snapshot contains explicit evidence and no ambiguous booleans', async () => {
  const registry = JSON.parse(await readFile('public/data/plugins.json', 'utf8'))

  assert.equal(registry.schemaVersion, 2)
  assert.ok(registry.plugins.length > 0)
  for (const plugin of registry.plugins) {
    assert.equal('verified' in plugin, false)
    assert.equal('installable' in plugin, false)
    assert.equal(plugin.verification.installation, 'not_tested')
    assert.ok(plugin.source === 'curated'
      ? ['not_checked', 'shape_validated'].includes(plugin.verification.manifest)
      : plugin.verification.manifest === 'shape_validated')
    assert.ok(['not_checked', 'exists', 'missing', 'invalid'].includes(plugin.verification.patch))
    const install = parseInstallCommand(plugin.install)
    assert.ok(install, plugin.id)
    if (plugin.verifiedCommit && /^github:/i.test(install.spec)) {
      assert.ok(githubSpecIsPinned(install.spec, plugin.verifiedCommit, plugin.url), plugin.id)
    }
  }
})

test('plugin details expose both manifest and installation-test status', async () => {
  const html = await readFile('plugin-detail.html', 'utf8')
  const plugin = { id: 'acme/tool', name: 'Tool', owner: 'acme', url: 'https://github.com/acme/tool', verification: { manifest: 'shape_validated', patch: 'missing' } }
  const fields = detailFields({ plugin, categories: {} })
  const expected = { 'manifest-status': '格式检查通过', 'patch-status': '未找到文件', 'installation-test-status': '未执行', 'evidence-title': 'Manifest 格式检查通过' }
  for (const [id, text] of Object.entries(expected)) {
    assert.match(html, new RegExp(`id="${id}"`))
    assert.equal(fields[id].text, text)
  }
  assert.match(fields['evidence-copy'].text, /没有运行插件、测试安装或审计安全性/)
})
