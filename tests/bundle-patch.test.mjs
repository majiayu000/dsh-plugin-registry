import assert from 'node:assert/strict'
import test from 'node:test'
import { patchPluginNames, validateBundlePatch } from '../assets/bundle-patch.js'

test('a typical cordis insert patch is valid', () => {
  const text = `- insert:\n    - id: hello\n      name: dsh-hello-plugin\n`
  assert.deepEqual(validateBundlePatch(text), { valid: true, names: ['dsh-hello-plugin'] })
})

test('a flat plugin row patch is valid', () => {
  const text = `- id: hello-startup\n  name: 'dsh-hello-plugin/startup'\n`
  const result = validateBundlePatch(text)
  assert.equal(result.valid, true)
  assert.deepEqual(result.names, ['dsh-hello-plugin/startup'])
})

test('empty or non-array patches are rejected', () => {
  assert.equal(validateBundlePatch('').reason_code, 'patch_empty')
  assert.equal(validateBundlePatch('   \n# comment only\n').reason_code, 'patch_empty')
  assert.equal(validateBundlePatch('id: hello\nname: demo\n').reason_code, 'patch_not_array')
  assert.equal(validateBundlePatch('patch: []\n').reason_code, 'patch_not_array')
})

test('a top-level YAML array is valid even without plugin id and name', () => {
  assert.equal(validateBundlePatch('[]').valid, true)
  assert.deepEqual(validateBundlePatch('# overlay\n[]\n').names, [])
  assert.equal(validateBundlePatch('- foo: bar\n').valid, true)
  assert.equal(validateBundlePatch('- id: hello\n').valid, true)
})

test('Windows line endings preserve comment handling in bundle patches', () => {
  assert.deepEqual(validateBundlePatch('# overlay\r\n[]\r\n'), { valid: true, names: [] })
  assert.equal(validateBundlePatch('  # comment only\r\n\r\n').reason_code, 'patch_empty')
  assert.equal(validateBundlePatch('# header\r\npatch: []\r\n').reason_code, 'patch_not_array')
  assert.deepEqual(validateBundlePatch('# header\r\n- name: demo # example\r\n'), { valid: true, names: ['demo'] })
})

test('insert names are collected when present and never required to match package.json', () => {
  const text = `- insert:\n    - id: hello\n      name: other-plugin\n`
  const result = validateBundlePatch(text)
  assert.equal(result.valid, true)
  assert.deepEqual(result.names, ['other-plugin'])
})

test('patchPluginNames reads quoted and unquoted names', () => {
  assert.deepEqual(patchPluginNames('- name: foo\n- name: "bar/baz"\n'), ['foo', 'bar/baz'])
})

test('a patch of nothing but spaces is read at once', () => {
  const started = performance.now()
  assert.deepEqual(patchPluginNames(`- id: a\n${' '.repeat(60_000)}\n  name: ${' '.repeat(60_000)}'demo' # note\n`), ['demo'])
  assert.ok(performance.now() - started < 1_000)
})
