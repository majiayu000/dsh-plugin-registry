import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)

test('ranking check accepts tied leaders independently of snapshot order', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ranking-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const folder of ['assets', 'scripts', 'public/data']) {
    await mkdir(join(root, folder), { recursive: true })
  }
  for (const file of ['package.json', 'assets/registry-ranking.js', 'scripts/check-ranking.mjs']) {
    await copyFile(join(import.meta.dirname, '..', file), join(root, file))
  }
  const check = async plugins => {
    await writeFile(join(root, 'public/data/plugins.json'), JSON.stringify({ plugins }))
    return run(process.execPath, ['scripts/check-ranking.mjs'], { cwd: root })
  }

  const alpha = { id: 'alpha/tool', owner: 'alpha', stars: 10 }
  const zulu = { id: 'zulu/tool', owner: 'zulu', stars: 10 }
  const lower = { id: 'beta/tool', owner: 'beta', stars: 1 }
  for (const plugins of [[zulu, lower, alpha], [alpha, lower, zulu]]) {
    const { stdout } = await check(plugins)
    assert.match(stdout, /新排序（智能推荐）top 15 ----\s+1\s+alpha\/tool/)
    assert.match(stdout, /全部不变量通过/)
  }

  await assert.rejects(check([]), error => {
    assert.equal(error.code, 1)
    assert.match(error.stderr, /分数序主导/)
    assert.doesNotMatch(error.stderr, /TypeError/)
    return true
  })
})
