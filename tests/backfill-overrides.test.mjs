import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { REGISTRY_CATEGORIES } from '../scripts/registry-core.mjs'

const run = promisify(execFile)
const script = join(import.meta.dirname, '..', 'scripts', 'backfill-categories.mjs')

test('category backfill respects published entry and repository overrides without editing other fields', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-backfill-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'sources'))
  const output = join(root, 'plugins.json')
  const audit = join(root, 'audit.json')
  const overrides = join(root, 'sources', 'overrides.json')
  const backfill = () => run(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, DSH_REGISTRY_OUTPUT: output, DSH_REGISTRY_AUDIT_OUTPUT: audit },
  })

  const plugins = ['', '#Widget', '#panel', '#other'].map(suffix => ({
    id: `Acme/billing-badge${suffix}`, name: 'billing-badge', owner: 'Acme',
    url: 'https://github.com/Acme/billing-badge',
    description: { zh: '徽章', en: 'Badge' }, category: 'ui',
    stars: 0, forks: 0, source: 'curated', trustLevel: 'curated',
    verification: { manifest: 'not_checked', patch: 'not_checked', installation: 'not_tested' },
    install: `dsh plugin --profile web add github:Acme/billing-badge${suffix}`,
    icon: 'https://github.com/Acme.png',
  }))
  const registry = { schemaVersion: 2, generatedAt: '2026-08-16T00:00:00Z', categories: REGISTRY_CATEGORIES, stats: {}, sources: {}, plugins }
  const queue = { pendingReview: [{ id: 'Acme/billing-badge#draft', category: 'tools' }] }
  await writeFile(output, JSON.stringify(registry))
  await writeFile(audit, JSON.stringify(queue))
  await writeFile(overrides, JSON.stringify({ plugins: {
    'acme/billing-badge': { category: 'ui', name: 'Do not rename' },
    'acme/billing-badge#widget': { category: 'notify' },
    'acme/billing-badge#other': { name: 'Entry override without a category' },
  } }))

  await backfill()
  const updated = JSON.parse(await readFile(output, 'utf8'))
  const expected = ['ui', 'notify', 'ui', 'model']
  assert.deepEqual(updated.plugins, plugins.map((plugin, i) => ({ ...plugin, category: expected[i] })))
  assert.equal(JSON.parse(await readFile(audit, 'utf8')).pendingReview[0].category, 'model')

  const before = await Promise.all([output, audit].map(path => readFile(path, 'utf8')))
  await writeFile(overrides, '{')
  await assert.rejects(backfill, /SyntaxError/)
  assert.deepEqual(await Promise.all([output, audit].map(path => readFile(path, 'utf8'))), before)
})
