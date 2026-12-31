import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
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
  assert.match(workflow, /push:\n    branches:\n      - main\n/)
  // Any other name than main is a preview, so a manual run on a branch cannot replace the live site.
  assert.match(workflow, /npx wrangler pages deploy dist --project-name dsh-plugin-registry --branch "\$GITHUB_REF_NAME"\n/)
  assert.match(workflow, /group: cloudflare-pages-\$\{\{ github\.ref \}\}/)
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

test('both deployment paths check the live site afterwards', async () => {
  for (const file of ['sync-plugins.yml', 'deploy-pages.yml']) {
    const workflow = await readFile(`.github/workflows/${file}`, 'utf8')
    const check = workflow.indexOf('npm run check:deployment')
    assert.ok(check > workflow.indexOf('wrangler pages deploy dist'), file)
    // A failed check reports the problem and must not lead to another deployment.
    assert.equal(workflow.split('wrangler pages deploy').length, 2, file)
    assert.equal(workflow.indexOf('wrangler', check), -1, file)
  }
  const sync = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  assert.ok(sync.indexOf('npm run check:deployment') < sync.indexOf('Close the sync alert issue'))
  assert.match(sync, /live_check: \$\{\{ steps\.live_check\.outcome \}\}/)
})

test('the alert says whether the sync or the live site check failed', { skip: process.platform === 'win32' }, async () => {
  const workflow = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  const start = workflow.indexOf('          if [ "$LIVE_CHECK" = "failure" ]')
  assert.ok(start > 0)
  const block = workflow.slice(start).replace(/^ {10}/gm, '')
  const stub = 'gh() { if [ "$2" = "list" ]; then printf "%s" "$OPEN_ISSUE"; else printf "%s\\n" "$*"; fi; }'
  const alert = (LIVE_CHECK, OPEN_ISSUE = '') => spawnSync('bash', ['-e', '-c', stub + '\n' + block], {
    encoding: 'utf8', env: { PATH: process.env.PATH, LIVE_CHECK, OPEN_ISSUE, RUN_URL: 'https://run.test/1' },
  }).stdout
  assert.match(alert(''), /^issue create .*sync failed and the public snapshot may be stale\. Investigate: https:\/\/run\.test\/1/)
  assert.match(alert('failure'), /^issue create .*synced and deployed, but the live site check failed\. Investigate/)
  assert.match(alert('failure', '7'), /^issue comment 7 --body The registry was synced and deployed, but the live site check failed: https/)
})

test('workflows use action versions that run on a supported Node release', async () => {
  for (const file of await readdir('.github/workflows')) {
    const workflow = await readFile(`.github/workflows/${file}`, 'utf8')
    for (const [, action, version] of workflow.matchAll(/uses: actions\/(checkout|setup-node)@v(\d+)/g)) {
      assert.ok(Number(version) >= 7, `${file}: ${action}@v${version}`)
    }
  }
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

test('registry snapshot push only recovers when the remote ref confirms the exact commit', { skip: process.platform === 'win32' }, async () => {
  const workflow = await readFile('.github/workflows/sync-plugins.yml', 'utf8')
  const start = workflow.indexOf('          intended=$(git rev-parse --verify HEAD)')
  const end = workflow.indexOf('          echo "changed=true" >> "$GITHUB_OUTPUT"', start)
  assert.ok(start >= 0 && end > start)
  const block = workflow.slice(start, end).replace(/^ {10}/gm, '')
  const oid = 'a'.repeat(40)
  const ref = oid + '\trefs/heads/main'
  const stub = [
    'git() {',
    '  case "$*" in',
    '    "rev-parse --verify HEAD") printf "%s\\n" "$INTENDED_OID" ;;',
    '    "push origin HEAD:refs/heads/main") return "$PUSH_STATUS" ;;',
    '    "ls-remote --exit-code --refs origin refs/heads/main")',
    '      printf "%s\\n" "$REMOTE_LINE"; return "$REMOTE_STATUS" ;;',
    '    *) return 97 ;;',
    '  esac',
    '}',
  ].join('\n')
  for (const [label, push, read, line, success] of [
    ['normal push does not need a lookup', 0, 128, '', true],
    ['lost receipt with exact ref', 1, 0, ref, true],
    ['remote unchanged', 1, 0, 'b'.repeat(40) + '\trefs/heads/main', false],
    ['wrong ref', 1, 0, oid + '\trefs/heads/other', false],
    ['extra remote line', 1, 0, ref + '\n' + ref, false],
    ['remote unavailable despite matching output', 1, 128, ref, false],
    ['ref missing', 1, 2, '', false],
  ]) {
    const run = spawnSync('bash', ['-e', '-c', stub + '\n' + block + '\nprintf "deploy gate passed\\n"\n'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, INTENDED_OID: oid, PUSH_STATUS: String(push), REMOTE_STATUS: String(read), REMOTE_LINE: line },
    })
    assert.ifError(run.error)
    assert.equal(run.status, success ? 0 : 1, label + ': ' + run.stderr)
    assert.equal(run.stdout.includes('deploy gate passed'), success, label)
  }
})
