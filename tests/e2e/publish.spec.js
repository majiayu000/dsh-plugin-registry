import { expect, test } from '@playwright/test'
import { pluginShardFilename } from '../../assets/plugin-route.js'

const SHA = '0123456789abcdef0123456789abcdef01234567'

async function openPublish(page, { locale = 'zh-CN', documents = {}, repositories = {}, shardStatus = 200, githubStatus = 200, channel = false, fullName = 'acme/dsh-plugin', topics = ['dsh-plugin'], repository = {}, sha = SHA, dsh = { bundle: { patch: './cordis.patch.yml' } }, patch = '[]' } = {}) {
  const requests = []
  page.on('request', request => requests.push(`${request.method()} ${new URL(request.url()).pathname}`))
  await page.addInitScript(value => localStorage.setItem('harness-registry-locale', value), locale)
  await page.route('**/data/plugin-shards/*.json', route => route.fulfill({ status: shardStatus, json: { documents, repositories } }))
  await page.route(url => url.hostname === 'api.github.com', route => {
    const path = new URL(route.request().url()).pathname
    if (githubStatus !== 200) return route.fulfill({ status: githubStatus, json: {} })
    if (path.endsWith('/package.json')) return route.fulfill({ json: { name: 'dsh-plugin', dsh } })
    if (path.endsWith('/cordis.patch.yml')) return patch === null ? route.fulfill({ status: 404, json: {} }) : route.fulfill({ contentType: 'text/yaml', body: patch })
    if (path.includes('/branches/')) return route.fulfill({ json: { commit: { sha } } })
    return route.fulfill({ json: { full_name: fullName, private: false, archived: false, fork: false, topics, default_branch: 'main', ...repository } })
  })
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({
    contentType: 'text/javascript',
    // Like the real widget, a reset verifies again and calls back with a new token.
    body: 'let verified; window.turnstile = { render: (selector, options) => { verified = () => options.callback("token"); setTimeout(verified, 0); return "1" }, reset: () => setTimeout(verified, 200) }',
  }))
  await page.route('**/api/submissions', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 502, json: { error: '仓库检查已完成，但审核 Issue 没有创建成功。', errorEn: 'The repository was checked, but the review issue could not be created.' } })
    : route.fulfill({ json: { enabled: channel, turnstileSiteKey: channel ? 'site-key' : null } }))
  await page.goto('/publish.html')
  return requests
}

async function check(page, value = 'acme/dsh-plugin') {
  await page.locator('#repo-input').fill(value)
  await page.locator('#repo-checker-form').evaluate(form => form.requestSubmit())
}

const root = { 'acme/dsh-plugin': { plugin: { id: 'Acme/dsh-plugin', source: 'discovered' } } }

test('a listed repository gets a link to its page instead of a form', async ({ page }) => {
  const requests = await openPublish(page, { documents: root })
  await check(page)
  await expect(page.locator('#check-message')).toContainText('已经收录，不需要再提交')
  await expect(page.locator('#listed-links a')).toHaveText('查看 Acme/dsh-plugin 的详情页')
  await expect(page.locator('#listed-links a')).toHaveAttribute('href', 'plugins/Acme/dsh-plugin/')
  await expect(page.locator('#review-fields')).toBeHidden()
  await expect(page.locator('#submission-actions')).toBeHidden()
  // Only one small static file is read, and no Function runs.
  expect(requests.filter(request => request.includes('/data/'))).toEqual([`GET /data/plugin-shards/${pluginShardFilename('acme/dsh-plugin')}.json`])
  expect(requests.filter(request => request.includes('/api/'))).toEqual([])
  await page.locator('#repo-input').fill('acme/other')
  await expect(page.locator('#listed-panel')).toBeHidden()
})

test('plugins in subdirectories are found by repository, also from a directory address', async ({ page }) => {
  const repositories = { 'acme/dsh-plugin': [{ id: 'acme/dsh-plugin#packages/a', source: 'curated' }, { id: 'acme/dsh-plugin#b', source: 'curated' }] }
  await openPublish(page, { locale: 'en-US', repositories })
  const links = page.locator('#listed-links a')
  await check(page)
  await expect(links).toHaveText(['Open the page for acme/dsh-plugin#packages/a', 'Open the page for acme/dsh-plugin#b'])
  await expect(links.first()).toHaveAttribute('href', 'plugins/acme/dsh-plugin/packages/a/')
  await check(page, 'https://github.com/acme/dsh-plugin/tree/main/packages/a')
  await expect(page.locator('#check-message')).toContainText('To check the root, enter acme/dsh-plugin')
  await expect(page.locator('#check-results')).toBeHidden()
  await expect(links).toHaveCount(2)
})

test('a renamed repository is found under its current name', async ({ page }) => {
  await openPublish(page, { documents: root })
  await check(page, 'acme/old-name')
  await expect(page.locator('#listed-links a')).toHaveText('查看 Acme/dsh-plugin 的详情页')
})

test('a new repository learns that submitting is optional', async ({ page }) => {
  const requests = await openPublish(page)
  expect(requests.filter(request => request.includes('/api/'))).toEqual([])
  await check(page)
  await expect(page.locator('#check-message')).toContainText('还没有收录')
  await expect(page.locator('#check-message')).toContainText('不需要提交')
  await expect(page.locator('#review-fields')).toBeVisible()
  await expect(page.locator('#submission-help')).toContainText('站内提交暂时不可用')
  await expect(page.locator('#listed-panel')).toBeHidden()
})

test('an unreachable listing lookup is reported as unknown, not as unlisted', async ({ page }) => {
  await openPublish(page, { shardStatus: 503 })
  await check(page)
  await expect(page.locator('#check-message')).toContainText('暂时查不到这个仓库是否已经收录')
})

test('a listed repository keeps its link while GitHub limits the check', async ({ page }) => {
  await openPublish(page, { documents: root, githubStatus: 403 })
  await check(page)
  await expect(page.locator('#check-message')).toContainText('GitHub 暂时限制了检查频率')
  await expect(page.locator('#listed-links a')).toHaveCount(1)
})

for (const locale of ['zh-CN', 'en-US']) {
  test(`a failed submission keeps the check result and every field (${locale})`, async ({ page }) => {
    await openPublish(page, { locale, channel: true })
    await check(page)
    const summary = 'Exports a session as Markdown for sharing.'
    await page.locator('#submitter-input').fill('octocat')
    await page.locator('#summary-input').fill(summary)
    await page.locator('#ownership-confirmed').check()
    await page.locator('#public-review-confirmed').check()
    await page.locator('#review-submit').click()
    await expect(page.locator('#submission-help')).toHaveText(locale === 'en-US'
      ? 'The repository was checked, but the review issue could not be created. Your check results and details are still on this page. Try again, or use the GitHub link below.'
      : '仓库检查已完成，但审核 Issue 没有创建成功。 预检结果和你填的资料都还在本页，可以重试，或改用下面的 GitHub 提交。')
    // The message stays after the widget has verified again and the author edits a field.
    await expect(page.locator('#review-submit')).toBeEnabled()
    await page.locator('#notes-input').fill('Known limits: none.')
    await expect(page.locator('#submission-help')).toContainText(locale === 'en-US' ? 'could not be created' : '没有创建成功')
    await expect(page.locator('#review-submit')).toContainText(locale === 'en-US' ? 'Try again' : '重新提交')
    await expect(page.locator('.check-row.ok')).toHaveCount(5)
    await expect(page.locator('#summary-input')).toHaveValue(summary)
    const body = new URL(await page.locator('#github-submit').getAttribute('href')).searchParams.get('body')
    expect(body).toContain(summary)
    expect(body.match(/- \[x\]/g)).toHaveLength(5)
  })
}

test('an accepted submission shows a receipt that says how to follow the review', async ({ page }) => {
  await openPublish(page, { channel: true })
  const issueUrl = 'https://github.com/majiayu000/dsh-plugin-registry/issues/7'
  await page.route('**/api/submissions', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 201, json: { ok: true, duplicate: false, issueNumber: 7, issueUrl } })
    : route.fallback())
  await check(page)
  await page.locator('#submitter-input').fill('octocat')
  await page.locator('#summary-input').fill('Exports a session as Markdown for sharing.')
  await page.locator('#ownership-confirmed').check()
  await page.locator('#public-review-confirmed').check()
  await page.locator('#review-submit').click()
  await expect(page.locator('#receipt-copy')).toContainText('审核工单 #7')
  await expect(page.locator('#receipt-copy')).toContainText('Subscribe')
  await expect(page.locator('#receipt-link')).toHaveAttribute('href', issueUrl)
  await expect(page.locator('#review-fields')).toBeHidden()
  await page.waitForTimeout(300)
  await expect(page.locator('.step.on')).toHaveAttribute('data-step', 'track')
  // Hiding the form shortens the page; the sticky header must not cover the receipt.
  await expect(page.locator('#submission-receipt')).toBeFocused()
  await expect.poll(() => page.evaluate(() => document.getElementById('submission-receipt').getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0)
})

const bundleRow = page => page.locator('[data-check="bundle"]')
const patchRow = page => page.locator('[data-check="patch"]')

test('a repository that only declares dsh.bundles is not called broken', async ({ page }) => {
  const dsh = { bundles: ['./plugins/a', './plugins/b'] }
  await openPublish(page, { dsh, repositories: { 'acme/dsh-plugin': [{ id: 'acme/dsh-plugin#a', source: 'discovered' }] } })
  await check(page)
  await expect(page.locator('#check-message')).toHaveText('这个仓库已经收录，不需要再提交。 根目录的 dsh.bundles 声明了子目录里的插件。网页只检查根目录；同步任务会逐个检查子目录，符合条件的会自动收录。')
  await expect(page.locator('#listed-links a')).toHaveCount(1)
  for (const row of [bundleRow(page), patchRow(page)]) {
    await expect(row).toHaveClass('check-row')
    await expect(row).toContainText('未检查')
  }
})

test('a SHA-256 repository is read at its commit', async ({ page }) => {
  await openPublish(page, { documents: root, sha: '0123456789abcdef'.repeat(4) })
  await check(page)
  await expect(page.locator('#check-message')).toHaveText('检查通过。 这个仓库已经收录，不需要再提交。')
  await expect(page.locator('.check-row.ok')).toHaveCount(5)
})

test('every failed check comes with its reason', async ({ page }) => {
  await openPublish(page, { patch: null, topics: [], repository: { archived: true } })
  await check(page)
  await expect(page.locator('#check-message')).toHaveText('还有项目没通过，修好后请重新检查。 仓库没有 dsh-plugin Topic。请在 GitHub 仓库首页点 About 旁的齿轮添加。 Patch 未通过（./cordis.patch.yml）：引用的 Patch 文件在仓库中不存在。 仓库已归档，本站不收录已归档的仓库。')
  await expect(page.locator('.check-row.fail')).toHaveCount(3)
})

test('text links use the site colour, and the requirements grid has no empty cell', async ({ page }) => {
  await page.goto('/publish.html')
  const colours = await page.locator('.psub a').evaluateAll(links => links.map(link => getComputedStyle(link).color))
  expect(new Set(colours)).toEqual(new Set(['rgb(37, 99, 235)']))
  await page.goto('/policy.html')
  const [grid, last] = await page.locator('.policy-requirements').evaluate(list => [list, list.lastElementChild].map(element => element.getBoundingClientRect().right))
  expect(grid - last).toBeLessThanOrEqual(1)
})

test('the policy and publish pages have complete English copy', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('harness-registry-locale', 'en-US'))
  for (const path of ['/policy.html', '/publish.html']) {
    await page.goto(path)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
    // textContent also covers the parts that only appear after a check.
    expect((await page.locator('main').textContent()).match(/\p{Script=Han}+/gu), path).toBeNull()
  }
})
