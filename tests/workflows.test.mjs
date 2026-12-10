import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('registry sync runs every two hours', async () => {
  const workflow = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  assert.match(workflow, /cron: '17 \*\/2 \* \* \*'/)
  // 留出高于实测 49–58 分钟的余量，同时在下一个两小时档位之前收回卡住的作业。
  assert.match(workflow, /timeout-minutes: 110/)
})

test('a changed registry deploys the verified build without relying on a bot push event', async () => {
  const workflow = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  assert.match(workflow, /registry_changed: \$\{\{ steps\.registry_changes\.outputs\.changed \}\}/)
  assert.match(workflow, /if: steps\.registry_changes\.outputs\.changed == 'true'/)
  assert.match(workflow, /npx wrangler pages deploy dist --project-name dsh-plugin-registry --branch main/)
  assert.match(workflow, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/)
  assert.match(workflow, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ secrets\.CLOUDFLARE_ACCOUNT_ID \}\}/)
  assert.doesNotMatch(workflow, /deploy-pages@v4|upload-pages-artifact|--base \/dsh-plugin-registry\//)
})

test('pushes to main deploy straight to Cloudflare Pages', async () => {
  const workflow = await readFile('.github/workflows/deploy-pages.yml', 'utf8')
  assert.doesNotMatch(workflow, /run: npm run export:plugin-index/)
  assert.ok(workflow.indexOf('npm run validate:registry') < workflow.indexOf('npm run build'))
  assert.match(workflow, /npx wrangler pages deploy dist --project-name dsh-plugin-registry --branch main/)
  assert.match(workflow, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/)
  assert.match(workflow, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ secrets\.CLOUDFLARE_ACCOUNT_ID \}\}/)
  assert.doesNotMatch(workflow, /deploy-pages@v4|upload-pages-artifact|configure-pages|pages: write/)
})

test('scheduled sync commits the native index with the website snapshot', async () => {
  const workflow = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  assert.ok(workflow.indexOf('npm run sync:plugins') < workflow.indexOf('npm run export:plugin-index'))
  assert.match(workflow, /git diff --quiet --[^\n]*public\/data\/plugin-index\.json/)
  assert.match(workflow, /git add[^\n]*public\/data\/plugin-index\.json/)
})

test('registry sync imports the shared bundle parser before checking referenced patch files', async () => {
  const sync = await readFile('scripts/sync-plugins.mjs', 'utf8')
  assert.match(sync, /import \{ listBundleDirectories, validateBundleManifest \} from '\.\.\/assets\/bundle-manifest\.js'/)
  assert.match(sync, /validateBundleManifest\(manifests\.get/)
  assert.match(sync, /validateBundlePatch/)
  assert.match(sync, /patchStatus: patchMissing \? 'missing'/)
})

test('a failed sync opens a tracking issue and a healthy run closes it', async () => {
  const workflow = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  assert.match(workflow, /needs: \[sync\]/)
  // 超过 timeout-minutes 的作业结论是 cancelled 而不是 failure，告警必须同时覆盖两者。
  assert.match(workflow, /if: \$\{\{ always\(\) && \(needs\.sync\.result == 'failure' \|\| needs\.sync\.result == 'cancelled'\) \}\}/)
  assert.match(workflow, /gh issue create --title "\[registry-sync\] Scheduled sync failed"/)
  assert.match(workflow, /id: deploy/)
  assert.match(workflow, /if: success\(\) && steps\.deploy\.outcome == 'success'/)
  assert.match(workflow, /gh issue close "\$number"/)
  assert.match(workflow, /GH_REPO: \$\{\{ github\.repository \}\}/)
  assert.match(workflow, /issues: write/)
})

test('sync aborts instead of silently accepting partial GraphQL results', async () => {
  const sync = await readFile('scripts/sync-plugins.mjs', 'utf8')
  assert.match(sync, /DSH_MAX_PARTIAL_RATIO/)
  assert.match(sync, /refusing to publish a partially validated snapshot/)
})

test('sync invalidates manifest cache when validation rules change', async () => {
  const sync = await readFile('scripts/sync-plugins.mjs', 'utf8')
  assert.ok(Number(sync.match(/const MANIFEST_VALIDATION_VERSION = (\d+)/)?.[1]) >= 3, 'v2 evidence must be revalidated')
  assert.match(sync, /manifestValidationVersion/)
  assert.match(sync, /manifestCacheCompatible/)
  assert.match(sync, /invalidating cached shape evidence/)
})

test('sync CI commits the version file and rebases before pushing', async () => {
  const workflow = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  assert.match(workflow, /fetch-depth: 0/)
  assert.match(workflow, /- run: npm run check:ranking/)
  assert.match(workflow, /git add public\/data\/plugins\.json public\/data\/registry-audit\.json public\/data\/version\.json/)
  // 运行期间 main 可能前进：非快进推送失败会触发误报告警，必须先 fetch + rebase
  assert.match(workflow, /git fetch origin main/)
  assert.match(workflow, /git rebase origin\/main/)
  assert.match(workflow, /git rebase --abort/)
  // rebase 成功后 dist/（gitignore）仍是 rebase 前产物，必须重建再 push/deploy
  assert.match(workflow, /if ! git rebase origin\/main[\s\S]*npm run build[\s\S]*git push/)
})
