import assert from 'node:assert/strict'
import test from 'node:test'
import { trackFirstSeen } from '../scripts/first-seen.mjs'

const commit = letter => letter.repeat(40)
const row = (id, extra = {}) => ({ id, url: `https://github.com/${id.split('#')[0]}`, ...extra })
const snapshot = plugins => ({ stats: { discoveryMode: 'complete' }, plugins })
const DAY_1 = '2026-12-01T00:00:00.000Z'
const DAY_2 = '2026-12-02T00:00:00.000Z'
const dates = result => Object.fromEntries(result.plugins.map(plugin => [plugin.id, plugin.firstSeenAt]))

test('a plugin the previous complete snapshot did not list gets a date once', () => {
  const old = row('a/old')
  const first = trackFirstSeen([old, row('a/new')], { previous: snapshot([old]), seenAt: DAY_1 })
  assert.deepEqual(dates(first), { 'a/old': undefined, 'a/new': DAY_1 })
  assert.equal(first.plugins[0], old)
  const second = trackFirstSeen([row('A/Old'), row('A/New')], { previous: snapshot(first.plugins), seenAt: DAY_2 })
  assert.deepEqual(dates(second), { 'A/Old': undefined, 'A/New': DAY_1 })
})

test('nothing is dated without two complete snapshots to compare', () => {
  const plugins = [row('a/new')]
  const removed = [{ id: 'x', removedAt: DAY_1 }]
  for (const options of [
    { previous: null },
    { previous: snapshot([]) },
    { previous: { stats: { discoveryMode: 'recent' }, plugins: [row('a/old')] } },
    { previous: snapshot([row('a/old')]), complete: false },
  ]) {
    const result = trackFirstSeen(plugins, { ...options, previousRemoved: removed, seenAt: DAY_1 })
    assert.deepEqual(dates(result), { 'a/new': undefined })
    assert.equal(result.removed, removed)
  }
})

test('a renamed or transferred repository is not a new plugin', () => {
  const previous = snapshot([
    row('a/before', { verifiedCommit: commit('a'), firstSeenAt: DAY_1 }),
    row('b/undated', { verifiedCommit: commit('b') }),
    row('c/before', { verifiedCommit: commit('c'), packageName: 'dsh-c', firstSeenAt: DAY_1 }),
  ])
  const result = trackFirstSeen([
    row('a/after', { verifiedCommit: commit('a') }),
    row('z/transferred', { verifiedCommit: commit('b') }),
    // Renamed and pushed since the last sync: only owner and package name still match.
    row('c/after', { verifiedCommit: commit('d'), packageName: 'dsh-c' }),
  ], { previous, seenAt: DAY_2 })
  assert.deepEqual(dates(result), { 'a/after': DAY_1, 'z/transferred': undefined, 'c/after': DAY_1 })
})

test('a new name listed beside a curated entry with the old name is not a new plugin', () => {
  const result = trackFirstSeen([
    row('a/before', { verifiedCommit: commit('b') }),
    row('a/after', { verifiedCommit: commit('b') }),
  ], { previous: snapshot([row('a/before', { verifiedCommit: commit('a') })]), seenAt: DAY_2 })
  assert.deepEqual(dates(result), { 'a/before': undefined, 'a/after': undefined })
})

test('sibling bundles and a second plugin with the same package name are new', () => {
  const root = row('a/suite', { verifiedCommit: commit('a'), packageName: 'dsh-suite' })
  const result = trackFirstSeen([
    root,
    { ...row('a/suite#extra', { verifiedCommit: commit('a'), packageName: 'dsh-extra' }), url: 'https://github.com/a/suite/tree/main/packages/extra' },
    row('a/another', { verifiedCommit: commit('b'), packageName: 'dsh-suite' }),
  ], { previous: snapshot([root]), seenAt: DAY_1 })
  assert.deepEqual(dates(result), { 'a/suite': undefined, 'a/suite#extra': DAY_1, 'a/another': DAY_1 })
})

test('a plugin that returns within the retention period keeps its record, and the record names nobody', () => {
  const dated = row('a/dated', { verifiedCommit: commit('a'), packageName: 'dsh-dated', firstSeenAt: DAY_1 })
  const undated = row('a/undated')
  const stays = row('a/stays')
  const gone = trackFirstSeen([stays], { previous: snapshot([stays, dated, undated]), seenAt: DAY_2 })
  assert.equal(gone.removed.length, 2)
  assert.doesNotMatch(JSON.stringify(gone.removed), /dated"|dsh-/)

  const back = seenAt => trackFirstSeen([stays, dated, undated].map(({ firstSeenAt, ...plugin }) => plugin),
    { previous: snapshot([stays]), previousRemoved: JSON.parse(JSON.stringify(gone.removed)), seenAt })
  const soon = back('2026-12-20T00:00:00.000Z')
  assert.deepEqual(dates(soon), { 'a/stays': undefined, 'a/dated': DAY_1, 'a/undated': undefined })
  assert.deepEqual(soon.removed, [])

  const idle = trackFirstSeen([stays], { previous: snapshot([stays]), previousRemoved: gone.removed, seenAt: '2027-02-01T00:00:00.000Z' })
  assert.deepEqual(idle.removed, [])
})
