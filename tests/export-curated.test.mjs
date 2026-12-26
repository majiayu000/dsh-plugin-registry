import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const repoRoot = resolve(import.meta.dirname, '..')

test('export merges into the vendored catalog and preserves entries absent from the snapshot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hr-export-'))
  await mkdir(join(root, 'sources'), { recursive: true })
  const snapshot = join(root, 'plugins.json')
  const vendored = join(root, 'sources', 'curated.json')

  const published = {
    id: 'acme/live-plugin', name: 'live-plugin', owner: 'acme',
    url: 'https://github.com/acme/live-plugin',
    description: { zh: '在列插件', en: 'Listed plugin' }, category: 'tools',
    topics: [], install: 'dsh plugin --profile web add github:acme/live-plugin',
    icon: 'https://github.com/acme.png?size=96',
    addedAt: '2026-01-01T00:00:00.000Z', stars: 5, forks: 1,
    source: 'curated', trustLevel: 'curated',
    verification: { manifest: 'not_checked', patch: 'not_checked', installation: 'not_tested' },
  }
  await writeFile(snapshot, JSON.stringify({ generatedAt: '2026-08-16T00:00:00.000Z', plugins: [published] }))
  // 归档后被快照移除的条目：一次导出不允许把它从 vendored 目录里删掉
  const archived = {
    id: 'acme/archived-plugin', name: 'archived-plugin', owner: 'acme',
    url: 'https://github.com/acme/archived-plugin',
    description: { zh: '', en: '' }, category: 'tools', topics: [],
    install: 'dsh plugin --profile web add github:acme/archived-plugin',
    icon: 'https://github.com/acme.png?size=96', added: null, stars: 0, forks: 0,
  }
  await writeFile(vendored, JSON.stringify({ updated: '2026-01-01T00:00:00.000Z', plugins: [archived] }))

  await run(process.execPath, [join(repoRoot, 'scripts', 'export-curated.mjs'), snapshot], { cwd: root })
  const exported = JSON.parse(await readFile(vendored, 'utf8'))
  const ids = exported.plugins.map(plugin => plugin.id).sort()
  assert.deepEqual(ids, ['acme/archived-plugin', 'acme/live-plugin'])
  assert.equal(exported.updated, '2026-08-16T00:00:00.000Z')
})

const livePlugin = {
  id: 'acme/live-plugin', name: 'live-plugin', owner: 'acme',
  url: 'https://github.com/acme/live-plugin',
  description: { zh: '在列插件', en: 'Listed plugin' }, category: 'tools',
  topics: [], install: 'dsh plugin --profile web add github:acme/live-plugin',
  icon: 'https://github.com/acme.png?size=96',
  addedAt: '2026-01-01T00:00:00.000Z', stars: 5, forks: 1,
  source: 'curated', trustLevel: 'curated',
  verification: { manifest: 'not_checked', patch: 'not_checked', installation: 'not_tested' },
}

test('export refuses to overwrite a corrupt vendored catalog', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hr-export-bad-'))
  await mkdir(join(root, 'sources'), { recursive: true })
  const snapshot = join(root, 'plugins.json')
  const vendored = join(root, 'sources', 'curated.json')
  await writeFile(snapshot, JSON.stringify({ generatedAt: '2026-08-16T00:00:00.000Z', plugins: [livePlugin] }))
  const damaged = '{not-json'
  await writeFile(vendored, damaged)

  await assert.rejects(
    () => run(process.execPath, [join(repoRoot, 'scripts', 'export-curated.mjs'), snapshot], { cwd: root }),
    error => {
      assert.match(String(error.stderr || error.message), /SyntaxError|JSON/)
      return true
    },
  )
  assert.equal(await readFile(vendored, 'utf8'), damaged)
})

test('export starts a new vendored catalog when the file is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hr-export-new-'))
  await mkdir(join(root, 'sources'), { recursive: true })
  const snapshot = join(root, 'plugins.json')
  const vendored = join(root, 'sources', 'curated.json')
  await writeFile(snapshot, JSON.stringify({ generatedAt: '2026-08-16T00:00:00.000Z', plugins: [livePlugin] }))

  await run(process.execPath, [join(repoRoot, 'scripts', 'export-curated.mjs'), snapshot], { cwd: root })
  const exported = JSON.parse(await readFile(vendored, 'utf8'))
  assert.deepEqual(exported.plugins.map(plugin => plugin.id), ['acme/live-plugin'])
})

test('export stops before a stale root pin can overwrite an explicit GitHub child', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hr-export-child-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'sources'))
  const snapshot = join(root, 'plugins.json')
  const vendored = join(root, 'sources', 'curated.json')
  const exportCatalog = () => run(process.execPath, [join(repoRoot, 'scripts', 'export-curated.mjs'), snapshot], { cwd: root })
  const prefix = 'dsh plugin --profile web add '
  const pin = 'github:Acme/live-plugin#' + 'a'.repeat(40)
  const childPin = prefix + '"' + pin + '&path:/packages/child"'
  const publish = install => writeFile(snapshot, JSON.stringify({ plugins: [{ ...livePlugin, install }] }))

  for (const install of [prefix + 'github:acme/live-plugin#path:/packages/child', childPin]) {
    const before = JSON.stringify({ plugins: [{ id: livePlugin.id.toUpperCase(), install }] })
    await writeFile(vendored, before)
    await publish(prefix + pin)
    await assert.rejects(exportCatalog, error => /acme\/live-plugin.*sync:plugins/.test(error.stderr))
    assert.equal(await readFile(vendored, 'utf8'), before)
    await publish(childPin)
    await exportCatalog()
    assert.equal(JSON.parse(await readFile(vendored, 'utf8')).plugins[0].install, childPin)
  }

  // A deliberate move to a root, npm, another repo or another child is not an old same-repo pin.
  for (const install of [livePlugin.install, prefix + '@acme/plugin', prefix + pin.replace('Acme', 'other'),
    childPin.replace('packages/child', 'packages/moved')]) {
    await writeFile(vendored, JSON.stringify({ plugins: [{ id: livePlugin.id, install: childPin }] }))
    await publish(install)
    await exportCatalog()
    assert.equal(JSON.parse(await readFile(vendored, 'utf8')).plugins[0].install, install)
  }
})

test('export rejects ambiguous case-insensitive IDs without changing the vendored file', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-export-conflict-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'sources'))
  const snapshot = join(root, 'plugins.json')
  const vendored = join(root, 'sources', 'curated.json')
  const exportCatalog = () => run(process.execPath, [join(repoRoot, 'scripts', 'export-curated.mjs'), snapshot], { cwd: root })
  const publish = plugins => writeFile(snapshot, JSON.stringify({ generatedAt: '2026-08-16T00:00:00.000Z', plugins }))
  const archived = { ...livePlugin, id: 'acme/archived-plugin' }

  const before = JSON.stringify({ updated: '2026-01-01T00:00:00.000Z', plugins: [archived] })
  await writeFile(vendored, before)
  await publish([livePlugin, { ...livePlugin, id: 'ACME/LIVE-PLUGIN' }])
  await assert.rejects(exportCatalog, /duplicate curated ID: ACME\/LIVE-PLUGIN/)
  assert.equal(await readFile(vendored, 'utf8'), before)

  const duplicateHistory = JSON.stringify({ plugins: [archived, { ...archived, id: 'ACME/ARCHIVED-PLUGIN' }] })
  await writeFile(vendored, duplicateHistory)
  await publish([livePlugin])
  await assert.rejects(exportCatalog, /duplicate curated ID: ACME\/ARCHIVED-PLUGIN/)
  assert.equal(await readFile(vendored, 'utf8'), duplicateHistory)

  await writeFile(vendored, before)
  const siblings = ['acme/live-plugin#one', 'ACME/LIVE-PLUGIN#two'].map(id => ({ ...livePlugin, id }))
  await publish(siblings)
  await exportCatalog()
  const exported = JSON.parse(await readFile(vendored, 'utf8'))
  assert.deepEqual(exported.plugins.map(plugin => plugin.id), [...siblings.map(plugin => plugin.id), archived.id])
})

test('export keeps a reviewed subpackage identity and license across display overrides', async t => {
  const { normalizeCurated } = await import('../scripts/registry-core.mjs')
  const root = await mkdtemp(join(tmpdir(), 'hr-export-reviewed-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'sources'))
  const source = {
    id: 'acme/live-plugin#dsh', name: 'live-plugin#dsh', license: 'SEE LICENSE IN LICENSE.rtf',
    url: 'https://github.com/acme/live-plugin/tree/main/integrations/dsh',
    install: 'dsh plugin --profile desktop add @acme/plugin@1.0.0',
  }
  const catalog = join(root, 'sources/curated.json')
  const snapshot = join(root, 'plugins.json')
  await writeFile(catalog, JSON.stringify({ plugins: [source] }))
  const displayed = { ...livePlugin, ...source, name: 'Desktop Plugin', license: 'NOASSERTION' }
  await writeFile(snapshot, JSON.stringify({ plugins: [displayed, { ...livePlugin, license: 'MIT' }] }))
  await run(process.execPath, [join(repoRoot, 'scripts/export-curated.mjs'), snapshot], { cwd: root })
  const [child, other] = JSON.parse(await readFile(catalog, 'utf8')).plugins
  assert.equal(child.name, source.name)
  assert.equal(child.license, source.license)
  assert.equal(normalizeCurated(child).id, source.id)
  assert.equal(other.name, livePlugin.name)
  assert.equal(other.license, undefined)
})
