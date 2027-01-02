import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { validateTrackPayload } from '../functions/api/track.js'
import { readStyles } from './helpers/styles.mjs'

test('publish flow uses semantic steps, code, and heading order', async () => {
  const html = await readFile('publish.html', 'utf8')
  assert.match(html, /<ol class="stepper[^>]+aria-label="站内审核提交流程"/)
  assert.match(html, /class="step-t"[\s\S]*class="step-d"/)
  assert.match(html, /<pre class="codeblock"><code>/)
  assert.doesNotMatch(html, /<main[\s\S]*<h3>/)
})

test('repository checker is an accessible keyboard-submittable form', async () => {
  const [html, script] = await Promise.all([
    readFile('publish.html', 'utf8'),
    readFile('assets/page-publish.js', 'utf8'),
  ])
  const source = html + '\n' + script
  assert.match(source, /<form id="repo-checker-form" novalidate>/)
  assert.match(source, /type="submit"/)
  assert.match(script, /addEventListener\('submit'/)
  assert.match(script, /aria-invalid/)
  assert.match(source, /role="status" aria-live="polite"/)
  assert.match(source, /class="check-state"/)
  assert.match(source, /id="review-fields" hidden/)
  assert.match(source, /id="review-submit" type="button" disabled/)
  assert.match(source, /id="submission-receipt" hidden tabindex="-1"/)
  assert.match(script, /buildGitHubSubmissionUrl/)
  assert.match(script, /enableSubmission\(repo, check\)/)
  assert.match(script, /addEventListener\('input', disableSubmission\)/)
  assert.match(source, /issues\/new\?template=plugin_submission\.yml/)
  assert.match(script, /fetch\('\/api\/submissions'/)
  assert.match(source, /plugin_submission/)
})

test('the turnstile token resets after both successful and failed submissions', async () => {
  const script = await readFile('assets/page-publish.js', 'utf8')
  // token 服务端一次性消费：成功与失败路径都必须 reset，否则第二次提交会被静默拒绝
  const calls = script.match(/(?<!function )resetTurnstile\(\);/g) || []
  assert.equal(calls.length, 2)
  assert.match(script, /catch \(error\) \{[\s\S]*?resetTurnstile\(\); updateSubmissionState\(\)/)
})

test('repository field and result states have matching styles', async () => {
  const css = await readStyles()
  assert.match(css, /\.field-label\s*\{/)
  assert.match(css, /\.field input, \.field select, \.field textarea/)
  assert.match(css, /\.repo-checker \.check-row\.fail/)
  assert.match(css, /\.check-state\s*\{/)
  assert.match(css, /\.pub-grid > \* \{ min-width: 0; \}/)
  assert.match(css, /\.review-fields\s*\{/)
  assert.match(css, /\.review-submit\s*\{/)
  assert.match(css, /\.submission-receipt\s*\{/)
  assert.match(css, /\.github-route\s*\{/)
})

test('no page promises a sync every two hours', async () => {
  for (const file of ['index.html', 'dashboard.html', 'publish.html', 'policy.html', 'assets/i18n.js', 'assets/repository-checker.js']) {
    assert.ok(!/每 ?2 ?小时|every (?:2|two) hours/i.test(await readFile(file, 'utf8')), file)
  }
})

test('the policy page tells visitors every field that an event records', async () => {
  const html = await readFile('policy.html', 'utf8')
  const section = html.slice(html.indexOf('id="analytics"'), html.indexOf('</article>'))
  const described = {
    event: /记录匿名事件/, pluginId: /插件 ID/, surface: /首页还是详情页/, origin: /搜索、分类、列表、本站其他页面，还是站外/,
    category: /当时的分类/, results: /结果数量/, narrowed: /有没有开筛选/, length: /关键词的长度/, script: /文字类型/, preset: /推荐词/,
  }
  const recorded = [{ event: 'copy', pluginId: 'acme/tool', surface: 'home', origin: 'site' }, { event: 'search' }]
    .flatMap(input => Object.keys(validateTrackPayload(input).value))
  assert.deepEqual([...new Set(recorded)].sort(), Object.keys(described).sort())
  for (const [field, text] of Object.entries(described)) assert.match(section, text, field)
  assert.match(section, /复制安装命令或来源/)
})

test('the policy page agrees with the plugin pages on what is checked in the community catalog', async () => {
  const entry = (await readFile('policy.html', 'utf8')).match(/来源：社区目录<\/span><\/dt><dd>([^<]*)/)[1]
  assert.match(entry, /按同一套规则检查 Manifest 和 Patch/)
  assert.doesNotMatch(entry, /没有检查/)
})
