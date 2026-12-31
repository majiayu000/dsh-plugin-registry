import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { deferPageModule } from '../scripts/generate-seo.mjs'

test('the built homepage starts its modules from a loader that can run before the page is parsed', async t => {
  const distDir = await mkdtemp(join(tmpdir(), 'browse-loader-'))
  t.after(() => rm(distDir, { recursive: true, force: true }))
  await mkdir(join(distDir, 'assets'))
  const built = `<html><head><title>Registry</title>
<script type="module" crossorigin src="/assets/registry-abc.js"></script>
<link rel="modulepreload" crossorigin href="/assets/i18n-abc.js">
<link rel="modulepreload" crossorigin href="/assets/plugins-abc.js">
</head><body></body></html>`
  const page = await deferPageModule(built, distDir)
  const [loader] = await readdir(join(distDir, 'assets'))
  assert.match(loader, /^browse-loader-[0-9a-f]{12}\.js$/)
  assert.equal(await readFile(join(distDir, 'assets', loader), 'utf8'), await readFile('assets/browse-loader.js', 'utf8'))
  assert.ok(page.includes(`<script async src="/assets/${loader}" data-module="/assets/registry-abc.js" data-preload="/assets/i18n-abc.js /assets/plugins-abc.js"></script>`))
  // Preloads in the page itself would compete with the first paint.
  assert.doesNotMatch(page, /modulepreload|type="module"/)
  assert.equal(await deferPageModule('<html><head><title>x</title></head></html>', distDir), '<html><head><title>x</title></head></html>')
})

test('the homepage imports every module statically, so the build can list all of them', async () => {
  const browse = await readFile('assets/page-browse.js', 'utf8')
  assert.doesNotMatch(browse, /\bimport\(/)
  const order = ['i18n.js', 'plugins.js'].map(name => browse.indexOf(`import './${name}'`))
  assert.ok(order[0] >= 0 && order[0] < order[1], 'locale must be known before other modules run')
  assert.doesNotMatch(await readFile('assets/browse-loader.js', 'utf8'), /\bfetch\(|XMLHttpRequest|registrySrc|registryViews/)
})
