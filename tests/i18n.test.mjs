import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { i18n } from '../assets/i18n.js'

const PAGES = ['404.html', 'index.html', 'dashboard.html', 'plugin-detail.html', 'publish.html', 'policy.html']
const HAN = /\p{Script=Han}/u

/** Every Chinese text a reader can see or hear on a page, as the text nodes the browser creates. */
function chineseTexts(html) {
  const visible = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|code)\b[\s\S]*?<\/\1>/g, '<$1>')
  const texts = visible.split(/<[^>]*>/)
  const attributes = [...visible.matchAll(/\s(?:placeholder|title|aria-label)="([^"]*)"/g)].map(match => match[1])
  return [...texts, ...attributes].map(text => text.trim()).filter(text => HAN.test(text))
}

test('every Chinese text on the static pages has an English version', async () => {
  for (const page of PAGES) {
    const missing = chineseTexts(await readFile(page, 'utf8')).filter(text => !i18n.toEnglish(text))
    assert.deepEqual(missing, [], `${page}: add these texts to assets/i18n.js`)
  }
})

test('English versions contain no Chinese', async () => {
  for (const page of PAGES) {
    for (const text of chineseTexts(await readFile(page, 'utf8'))) assert.doesNotMatch(i18n.toEnglish(text), HAN, text)
  }
})

test('texts are translated as a whole or left alone', () => {
  assert.equal(i18n.toEnglish(' 插件 '), 'Plugins')
  // Each of these contains a word that has its own entry.
  for (const text of ['插件管理器', '最好的插件搜索工具', '记忆与检索', '数据更新于昨天']) assert.equal(i18n.toEnglish(text), null, text)
  // Names every object inherits are not entries.
  for (const text of ['constructor', 'toString', '__proto__', '']) assert.equal(i18n.toEnglish(text), null, text)
})

test('texts with numbers keep their numbers', () => {
  assert.equal(i18n.toEnglish('36,239 个结果'), '36,239 results')
  assert.equal(i18n.toEnglish('数据更新于 4 小时前'), 'Data updated 4h ago')
  assert.equal(i18n.toEnglish('数据更新于 2 天前'), 'Data updated 2d ago')
  assert.equal(i18n.toEnglish('更新于 2026-12-30'), 'Updated 2026-12-30')
  assert.equal(i18n.toEnglish('默认列表：共 37,860 个可安装条目，隐藏 1,621 个低信号条目'), 'Default list: 37,860 installable entries, 1,621 low-signal entries hidden')
  assert.equal(i18n.toEnglish('06 匿名使用统计'), '06 Anonymous usage statistics')
})
