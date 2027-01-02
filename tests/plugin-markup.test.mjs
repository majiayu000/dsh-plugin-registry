import assert from 'node:assert/strict'
import test from 'node:test'
import { avatarMarkup, avatarUrl, pluginRowMarkup, starsLabel } from '../assets/plugin-markup.js'
import { prerenderRegistryHome } from '../scripts/prerender-pages.mjs'

const now = Date.now()
const daysAgo = days => new Date(now - days * 86_400_000).toISOString()
const categories = { memory: { zh: '记忆', en: 'Memory' } }
const base = {
  id: 'acme/tool', name: 'Tool <1>', owner: 'acme', url: 'https://github.com/acme/tool', source: 'curated', category: 'memory', stars: 1234, forks: 2,
  description: { zh: '长期记忆', en: 'Long-term memory' }, pushedAt: daysAgo(3), verification: { manifest: 'shape_validated', patch: 'exists' },
}
const registry = { generatedAt: daysAgo(0), harness: { version: '0.4.0-rc.2' }, categories, plugins: [
  { ...base, id: 'acme/mono#a', stars: 9000, special: true, origin: 'issue', firstSeenAt: daysAgo(2), dshRange: '>=0.3.0 <0.4.0-0', dshCompatible: false },
  { ...base, id: 'acme/old', stars: 800, pushedAt: daysAgo(200), topics: ['memory'], icon: 'https://avatars.githubusercontent.com/u/1?v=4' },
  { ...base, id: 'acme/bare', stars: 1, description: {}, category: undefined, pushedAt: undefined, forks: undefined, verification: { manifest: 'not_checked' } },
] }
const text = html => html.replace(/ data-prerendered-row| data-en="[^"]*"/g, '')

test('the static homepage shows exactly the rows that the browser renders', () => {
  const home = prerenderRegistryHome('<div id="list"></div>', registry, 'browse.json', 'https://example.com/')
  const rows = home.match(/<div class="prow".*?(?=<div class="prow"|<\/div>\s*<script|$)/gs)
  assert.equal(rows.length, 3)
  registry.plugins.forEach((plugin, index) => {
    const live = pluginRowMarkup(plugin, index, { categories, harnessVersion: '0.4.0-rc.2' })
    assert.ok(text(home).includes(live), plugin.id)
  })
})

test('static rows carry the English text that the browser renders for English readers', () => {
  const options = { categories, harnessVersion: '0.4.0-rc.2' }
  for (const plugin of registry.plugins) {
    const prerendered = pluginRowMarkup(plugin, 0, { ...options, prerendered: true })
    const translated = prerendered.replace(/ data-en="([^"]*)">((?:<b\b[^>]*>[^<]*<\/b><br>)?)[^<]*/g, '>$2$1').replace(' data-prerendered-row', '')
    assert.equal(translated, pluginRowMarkup(plugin, 0, { ...options, english: true }))
  }
})

test('rows name only what can stop an installation', () => {
  const fresh = pluginRowMarkup(base, 0, { now })
  assert.doesNotMatch(fresh, /活跃维护|Manifest|pill-term/)
  const stale = pluginRowMarkup({ ...base, pushedAt: daysAgo(120) }, 0, { now })
  assert.match(stale, /<button class="term pill-term" type="button" aria-describedby="tip-stale-0"><span class="pill pill-stale">超过 90 天未更新<\/span><span class="term-tip" role="tooltip" id="tip-stale-0">/)
  assert.match(pluginRowMarkup({ ...base, pushedAt: daysAgo(120) }, 0, { now, english: true }), />No update for 90\+ days</)
  assert.doesNotMatch(pluginRowMarkup({ ...base, pushedAt: undefined }, 0, { now }), /未更新/)
  assert.match(pluginRowMarkup(registry.plugins[0], 4, { now }), /aria-describedby="tip-version-4"><span class="pill pill-incompatible">不支持当前 DSH</)
})

test('a new listing counts from the review date or the first sync that saw it', () => {
  assert.match(pluginRowMarkup({ ...base, firstSeenAt: daysAgo(2) }, 0, { now }), /新收录/)
  assert.doesNotMatch(pluginRowMarkup({ ...base, addedAt: daysAgo(40), firstSeenAt: daysAgo(2) }, 0, { now }), /新收录/)
  assert.doesNotMatch(pluginRowMarkup(base, 0, { now }), /新收录/)
})

test('stars of a plugin in a subdirectory are labelled as those of the repository', () => {
  assert.equal(starsLabel(base), 'Stars')
  assert.equal(starsLabel({ ...base, id: 'acme/mono#pkgs/a' }), '仓库 Stars')
  assert.equal(starsLabel({ ...base, url: 'https://github.com/acme/mono/tree/main/a' }, true), 'Repo Stars')
  assert.match(pluginRowMarkup(registry.plugins[0], 0, { english: true }), /<b>9k<\/b><small>Repo Stars<\/small>/)
})

test('avatars are requested at the size they are shown', () => {
  assert.equal(avatarUrl('https://avatars.githubusercontent.com/u/1?v=4'), 'https://avatars.githubusercontent.com/u/1?v=4&s=120')
  assert.equal(avatarUrl('https://avatars.githubusercontent.com/u/1?s=460&v=4'), 'https://avatars.githubusercontent.com/u/1?s=120&v=4')
  // The browse files drop u=; a prerendered row must ask for the same picture.
  assert.equal(avatarUrl('https://avatars.githubusercontent.com/u/1?u=0123abcd&v=4'), avatarUrl('https://avatars.githubusercontent.com/u/1?v=4'))
  assert.equal(avatarUrl('https://github.com/acme.png?size=96'), 'https://github.com/acme.png?size=96')
  assert.equal(avatarUrl('not a url'), '')
  assert.doesNotMatch(avatarMarkup({ ...base, icon: 'not a url' }), /<img/)
  assert.match(avatarMarkup({ ...base, name: '' }), /pavatar-fallback"></)
})
