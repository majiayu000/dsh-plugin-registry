import assert from 'node:assert/strict'
import test from 'node:test'
import { freshnessLabel, isStale, snapshotTime } from '../assets/freshness.js'

const generatedAt = '2026-12-31T02:06:18.000Z'
const after = hours => Date.parse(generatedAt) + hours * 36e5

test('snapshot age is described in both languages', () => {
  assert.equal(freshnessLabel(generatedAt, after(0.5)), '数据刚刚更新')
  assert.equal(freshnessLabel(generatedAt, after(0.5), true), 'Data updated just now')
  assert.equal(freshnessLabel(generatedAt, after(5.9)), '数据更新于 5 小时前')
  assert.equal(freshnessLabel(generatedAt, after(49), true), 'Data updated 2d ago')
  // A visitor's clock may run behind the server.
  assert.equal(freshnessLabel(generatedAt, after(-3)), '数据刚刚更新')
})

test('a snapshot turns stale after a day', () => {
  assert.equal(isStale(generatedAt, after(23.9)), false)
  assert.equal(isStale(generatedAt, after(24)), true)
})

test('the snapshot time follows the time zone and names it', () => {
  assert.equal(snapshotTime(generatedAt, { timeZone: 'UTC' }), '2026年12月31日 02:06（UTC）')
  assert.equal(snapshotTime(generatedAt, { timeZone: 'Asia/Shanghai' }), '2026年12月31日 10:06（GMT+8）')
  assert.equal(snapshotTime(generatedAt, { timeZone: 'America/New_York', english: true }), 'Dec 30, 2026, 21:06 (EST)')
})

test('a missing or invalid date shows nothing', () => {
  for (const value of [undefined, null, '', 'soon']) {
    assert.equal(freshnessLabel(value), '')
    assert.equal(snapshotTime(value), '')
    assert.equal(isStale(value), false)
  }
})
