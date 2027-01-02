import assert from 'node:assert/strict'
import test from 'node:test'
import { dshSupport, dshSupportText, installNotices, readableRange, staleSince, versionPill } from '../assets/plugin-notices.js'

const commit = 'a'.repeat(40)
const plugin = { id: 'acme/tool', url: 'https://github.com/acme/tool', verifiedCommit: commit, install: `dsh plugin --profile web add github:acme/tool#${commit}` }
const harnessVersion = '0.4.0-rc.2'
const add = spec => `dsh plugin --profile web add ${spec}`
const texts = (changes, options) => installNotices({ ...plugin, dshRange: '^0.4.0-rc.1', dshCompatible: true, ...changes }, options).map(notice => notice.text)

test('declared DSH ranges read without SemVer padding', () => {
  assert.equal(readableRange('>=0.3.0 <0.4.0-0'), '≥0.3.0 <0.4.0')
  assert.equal(readableRange('^0.3.0 || ^0.4.0-rc.1', { english: true }), '^0.3.0 or ^0.4.0-rc.1')
  assert.equal(readableRange('<0.4.0-0||>=0.5.0'), '<0.4.0 或 ≥0.5.0')
  assert.equal(readableRange('1'.repeat(1200), { limit: 40 }).length, 41)
  assert.equal(readableRange(undefined), '')
})

test('an unknown range is said to be unknown and never guessed', () => {
  for (const dshRange of [undefined, '', '  ', 3]) {
    const entry = { ...plugin, dshRange }
    assert.equal(dshSupport(entry), 'unknown')
    assert.equal(versionPill(entry), null)
    assert.equal(dshSupportText(entry, { english: true, harnessVersion }), 'Unknown')
    assert.deepEqual(installNotices(entry).map(notice => [notice.kind, notice.tone]), [['version', 'info']])
  }
})

test('a range is only compared when the build knew the current DSH version', () => {
  const declared = { ...plugin, dshRange: '^0.4.0-rc.1' }
  assert.equal(dshSupport(declared), 'declared')
  assert.deepEqual(versionPill(declared), { tone: 'info', text: 'DSH ^0.4.0-rc.1', tip: '作者声明支持 DSH ^0.4.0-rc.1。' })
  assert.equal(dshSupportText(declared), '^0.4.0-rc.1')
  const compatible = { ...declared, dshCompatible: true }
  assert.equal(dshSupportText(compatible, { harnessVersion }), '支持 0.4.0-rc.2')
  assert.match(versionPill(compatible, { harnessVersion, english: true }).tip, /includes the current version 0\.4\.0-rc\.2\.$/)
  assert.deepEqual(installNotices(compatible), [])
})

test('an incompatible plugin is flagged first, in both languages', () => {
  const entry = { ...plugin, dshRange: '>=0.3.0 <0.4.0-0', dshCompatible: false, install: add('acme-tool'), npm: { status: 'deprecated', version: '1.0.0' } }
  assert.deepEqual(installNotices(entry).map(notice => [notice.kind, notice.tone]), [['version', 'warn'], ['npm', 'warn'], ['source', 'info']])
  assert.equal(installNotices(entry, { harnessVersion })[0].text, '作者声明支持 DSH ≥0.3.0 <0.4.0，不包含当前版本 0.4.0-rc.2。DSH 默认会拒绝安装。')
  assert.match(installNotices(entry, { harnessVersion, english: true })[0].text, /does not include the current version 0\.4\.0-rc\.2/)
  assert.deepEqual([versionPill(entry).tone, versionPill(entry).text], ['warn', '不支持当前 DSH'])
  assert.equal(dshSupportText(entry, { harnessVersion }), '不支持 0.4.0-rc.2')
})

test('a long range never fills a list row', () => {
  const dshRange = Array.from({ length: 60 }, (_, index) => `0.${index}.0`).join(' || ')
  assert.equal(versionPill({ ...plugin, dshRange }), null)
  assert.equal(versionPill({ ...plugin, dshRange, dshCompatible: true }).text, '支持当前 DSH')
  assert.ok(installNotices({ ...plugin, dshRange, dshCompatible: false })[0].text.length < 200)
})

test('both languages agree on whether a row has a version pill', () => {
  for (let length = 1; length < 30; length += 1) {
    const dshRange = `^0.3.0 || ${'9'.repeat(length)}`
    for (const dshCompatible of [undefined, true, false]) {
      const [chinese, english] = [false, true].map(english => versionPill({ ...plugin, dshRange, dshCompatible }, { english }))
      assert.equal(Boolean(chinese), Boolean(english), dshRange)
      assert.equal(chinese?.text.includes(dshRange.slice(-1)), english?.text.includes(dshRange.slice(-1)), dshRange)
    }
  }
})

test('commands that do not install the checked commit say so', () => {
  assert.deepEqual(texts({}), [])
  assert.deepEqual(texts({ install: add('github:acme/tool') }), ['命令没有锁定到某次提交，会安装仓库里最新的代码。'])
  assert.deepEqual(texts({ install: add(`github:acme/tool#${'b'.repeat(40)}`) }), ['命令没有锁定到本站检查过的那次提交。'])
  assert.deepEqual(texts({ install: add('github:acme/tool#main') }), ['命令没有锁定到本站检查过的那次提交。'])
  assert.match(texts({ install: add('acme-tool') }, { english: true })[0], /^The command is not pinned to a version\. It installs the latest one on npm\./)
  assert.match(texts({ install: add('acme-tool'), npm: { status: 'published', version: '1.4.0' } })[0], /目前是 1\.4\.0/)
  assert.match(texts({ install: add('@acme/tool@1.2.3') })[0], /npm 上的 1\.2\.3 版/)
  assert.match(texts({ install: add('acme-tool@latest') })[0], /没有锁定版本/)
  assert.match(texts({ install: add('https://github.com/acme/tool/releases/download/v1/tool.tgz') })[0], /压缩包/)
  assert.deepEqual(texts({ install: add(`https://github.com/acme/tool/archive/${commit}.tar.gz`) }), [])
})

test('a package or version that npm does not have replaces the note about the npm version', () => {
  const only = (npm, english) => {
    const found = texts({ install: add('acme-tool@1.0.0'), npm }, { english })
    assert.equal(found.length, 1)
    return found[0]
  }
  assert.equal(only({ status: 'missing', missing: 'package' }), 'npm 上已经没有这个包，执行命令会失败。')
  assert.match(only({ status: 'missing', missing: 'package' }, true), /package is not on npm any more/)
  assert.match(only({ status: 'missing', missing: 'version' }), /有这个包，但没有这条命令要装的版本/)
  assert.match(only({ status: 'missing', missing: 'version' }, true), /has this package but not the version/)
  // Older snapshots recorded both cases alike, so the text must hold for either.
  assert.equal(only({ status: 'missing' }), 'npm 上找不到这条命令要装的包或版本，执行会失败。')
  assert.match(only({ status: 'missing' }, true), /does not have the package or version/)
})

test('staleness uses the later of push and release and ignores unknown dates', () => {
  const now = Date.parse('2026-12-31T00:00:00Z')
  assert.equal(staleSince({ pushedAt: '2026-10-03T00:00:00Z' }, now), '')
  assert.equal(staleSince({ pushedAt: '2026-10-01T00:00:00Z' }, now), '2026-10-01')
  assert.equal(staleSince({ pushedAt: '2026-01-01T00:00:00Z', latestRelease: { publishedAt: '2026-12-01T00:00:00Z' } }, now), '')
  assert.equal(staleSince({}, now), '')
  assert.equal(staleSince({ pushedAt: 'yesterday' }, now), '')
})
