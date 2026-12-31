// Plugin submission intake: checks a `plugin-submission` issue and, when the
// plugin passes, adds it to sources/curated.json with `origin: "issue"` so a
// maintainer can review a ready pull request instead of writing the entry by hand.
//
// The issue text is untrusted. It is only parsed here and never passed to a
// shell. Nothing from the submitted repository runs: package.json and the patch
// files are fetched as text at one pinned commit and validated by the same code
// as `npm run check:plugin`.
//
// Usage:
//   node scripts/intake-from-issue.mjs check --repo owner/name --issue 123 --report-out report.md --body-out pr.md
//   node scripts/intake-from-issue.mjs comment --repo owner/name --issue 123 --body-file report.md
//
// `check` exit codes: 0 = curated entry written (open the PR), 3 = report only
// (nothing to add, or the checks failed), anything else = the run itself failed.
// Needs GITHUB_TOKEN (or GH_TOKEN) for the GitHub REST API.

import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isPinnedCommitSha, isSkippedCheck } from '../assets/bundle-manifest.js'
import { buildInstallCommand } from '../assets/install-command.js'
import { pluginRoute } from '../assets/plugin-route.js'
import { checkGitHubPlugin } from './check-repository.mjs'
import { REGISTRY_CATEGORIES, inferCategory, repositoryKey } from './registry-core.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const API = process.env.GITHUB_API_URL || 'https://api.github.com'
const SITE = 'https://plugin.dshdesk.com/'
export const REPORT_MARKER = '<!-- dsh-intake-report -->'
const BOT_LOGIN = 'github-actions[bot]'
const SUMMARY_LIMIT = 300
const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const GITHUB_REPOSITORY = /^[A-Za-z0-9._-]{1,100}$/
const REPOSITORY_HEADINGS = ['插件仓库', 'plugin repository']
const SUMMARY_HEADINGS = ['插件简介', 'what does this plugin add?']

export function normalizeRepository(value) {
  const text = String(value || '')
  const url = text.match(/https?:\/\/github\.com\/[^\s<>()\]]+/i)?.[0]
  let candidate = url || text.trim().split(/\s+/)[0] || ''
  if (/^https?:\/\//i.test(candidate)) {
    let parsed
    try {
      parsed = new URL(candidate)
    } catch {
      return null
    }
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return null
    candidate = parsed.pathname.replace(/^\/+/, '').split('/').slice(0, 2).join('/')
  }
  const [owner, name, ...rest] = candidate.replace(/\.git$/i, '').split('/')
  if (rest.length || !GITHUB_OWNER.test(owner || '') || !GITHUB_REPOSITORY.test(name || '')) return null
  if (name === '.' || name === '..') return null
  return `${owner}/${name}`
}

function headingFields(body) {
  const fields = new Map()
  let heading = null
  let lines = []
  const flush = () => {
    if (heading !== null && !fields.has(heading)) {
      const value = lines.join('\n').replace(/<!--[\s\S]*?-->/g, '').trim()
      fields.set(heading, value === '_No response_' ? '' : value)
    }
  }
  for (const line of String(body || '').replace(/\r\n?/g, '\n').split('\n')) {
    const match = line.match(/^#{2,3}\s+(.+?)\s*$/)
    if (match) {
      flush()
      heading = match[1].toLowerCase()
      lines = []
    } else if (heading !== null) {
      lines.push(line)
    }
  }
  flush()
  return fields
}

function firstField(fields, names) {
  for (const name of names) if (fields.get(name)) return fields.get(name)
  return ''
}

export function clipSummary(text, limit = SUMMARY_LIMIT) {
  const value = String(text || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim()
  return value.length <= limit ? value : `${value.slice(0, limit - 1).trimEnd()}…`
}

// Reads both submission shapes: the site form (`## 插件仓库`) and the GitHub
// issue template (`### Plugin repository`). The visible field wins over the
// hidden marker because anyone can type the marker into a template issue.
export function parseSubmission(body) {
  const fields = headingFields(body)
  const marker = String(body || '').match(/<!-- submission-repository: (\S+) -->/)?.[1]
  return {
    repository: normalizeRepository(firstField(fields, REPOSITORY_HEADINGS)) || normalizeRepository(marker),
    summary: clipSummary(firstField(fields, SUMMARY_HEADINGS)),
  }
}

// Markdown we post must not ping people or hide text in HTML comments. GitHub
// decodes entities before it looks for mentions, so `&#64;name` pings as well.
export function safeMarkdown(value) {
  return String(value || '').replace(/&(?=#?\w+;)/g, '&amp;').replaceAll('@', '@​').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

// Tags and branch names may contain backticks, which would end the code span and
// let the rest of the name ping people.
function codeSpan(value) {
  return `\`${String(value).replaceAll('`', "'")}\``
}

export function buildCuratedEntry({ fullName, summary, category, profile = 'web', today }) {
  const [owner, name] = fullName.split('/')
  return {
    id: fullName,
    name,
    url: `https://github.com/${fullName}`,
    description: { zh: summary, en: summary },
    category,
    install: buildInstallCommand({ profile, spec: `github:${fullName}` }),
    icon: `https://github.com/${owner}.png?size=96`,
    added: today,
  }
}

function serialize(data) {
  return `${JSON.stringify(data, null, 2)}\n`
}

// Appends at the end so the pull request diff is one new object, like a hand-written intake.
export function appendCuratedEntry(text, entry) {
  const data = JSON.parse(text)
  if (!Array.isArray(data.plugins)) throw new Error('sources/curated.json must contain a plugins array.')
  const key = repositoryKey(entry)
  if (data.plugins.some(plugin => repositoryKey(plugin) === key)) return null
  data.plugins.push(entry)
  return serialize(data)
}

// applyGovernance looks overrides up by lowercase owner/repo, so the key is written lowercase.
export function addIssueOrigin(text, fullName) {
  const data = JSON.parse(text)
  const key = fullName.toLowerCase()
  data.plugins = { ...data.plugins, [key]: { ...data.plugins?.[key], origin: 'issue' } }
  return serialize(data)
}

function checkLine(passed, zh, en) {
  return `- [${passed ? 'x' : ' '}] ${zh} / ${en}`
}

export function buildReport({ repository, commit, metadata, check, license, outcome, listed = [] }) {
  const lines = [REPORT_MARKER, `**自动预检 / Automated check:** \`${repository}\`${commit ? ` @ \`${commit.slice(0, 12)}\`` : ''}`, '']
  const subdirectories = check?.manifest?.declaresBundles
  const unread = check?.manifest?.reason_code === 'ref_unpinned'
  if (metadata) {
    lines.push(
      checkLine(!metadata.private && !metadata.archived && !metadata.fork, '公开仓库，未归档，不是 Fork', 'public, not archived, not a fork'),
      ...(subdirectories ? ['- 根目录声明了 `dsh.bundles`，预检未检查子目录。/ The root declares `dsh.bundles`. This check does not inspect subdirectories.'] : unread ? ['- 没有检查 package.json 和 Patch 文件。/ package.json and the patch files were not checked.'] : [
        checkLine(Boolean(check?.manifest?.valid), '根目录 package.json 声明了有效的 dsh.bundle', 'valid dsh.bundle in the root package.json'),
        checkLine(Boolean(check?.patch?.valid), 'Patch 文件存在且是顶层 YAML 数组', 'patch files exist and are top-level YAML arrays'),
      ]),
      checkLine((metadata.topics || []).map(topic => String(topic).toLowerCase()).includes('dsh-plugin'), '带 dsh-plugin Topic（自动发现需要）', 'dsh-plugin topic (needed for automatic discovery)'),
      `- 许可证 / License: ${license ? codeSpan(license) : '未检测到 / none detected'}`,
    )
    const failure = !check?.manifest?.valid ? check?.manifest : (check?.patch && !check.patch.valid ? check.patch : null)
    if (failure?.reason_code && !isSkippedCheck(failure)) lines.push('', `> \`${failure.reason_code}\`: ${safeMarkdown(failure.reason)}`)
    lines.push('')
  }
  const outcomes = {
    // The workflow adds what became of the pull request, which this script cannot know.
    pr: '结果：检查通过。/ Result: passed.',
    failed: '结果：还不能收录。修好后编辑这个 issue 会重新检查。/ Result: not ready to list yet. Edit this issue after fixing it to re-run the check.',
    unread: '结果：GitHub 没有给出默认分支的最新提交，这次没能检查。如果仓库还是空的，请先推送代码。编辑这个 issue 会重新检查。/ Result: GitHub did not return the latest commit of the default branch, so nothing was checked. If the repository is still empty, push your code first. Edit this issue to re-run the check.',
    curated: '结果：这个仓库已经在精选目录里，维护者会人工看是否需要更新。/ Result: this repository is already curated; a maintainer will check whether it needs an update.',
    blocked: '结果：这个仓库在排除列表里，维护者会人工复核。/ Result: this repository is on the exclusion list; a maintainer will review it by hand.',
    unreadable: '结果：没找到有效的公开 GitHub 仓库地址，请在 issue 里填 `https://github.com/owner/repo` 形式的地址。/ Result: no valid public GitHub repository URL was found; please give one like `https://github.com/owner/repo`.',
    held: '结果：收录 PR 里已经有维护者的修改，这次没有覆盖。/ Result: the listing pull request already has maintainer changes, so this run left it as is.',
    subdirectory: '请在申请中注明插件目录，供维护者人工核验。/ Please include the plugin directory in the issue for manual review.',
  }
  lines.push(outcomes[outcome] || outcome)
  if (listed.length) lines.push('', '这个仓库里已收录的插件 / Plugins already listed from this repository:', ...listed.map(plugin => `- ${SITE}${pluginRoute(plugin)}`))
  lines.push('', '格式检查不等于安全背书。/ Format checks are not a security review.')
  return `${lines.join('\n')}\n`
}

export function buildPullRequestBody({ issue, fullName, commit, defaultBranch, license, discovered, latestRelease, category, inferredCategory = category }) {
  const categorySource = !discovered
    ? 'is inferred from the name, summary and topics'
    : `comes from the current snapshot${inferredCategory !== category ? ` (the name, summary and topics suggest \`${inferredCategory}\`; pick one)` : ''}`
  return [
    `Automated intake for #${issue}. Review before merging: the descriptions are the submitter's own words.`,
    '',
    `- Checked \`${fullName}\` at \`${commit}\` (default branch ${codeSpan(defaultBranch)}): the manifest and every patch pass \`check:plugin\`.`,
    `- License: ${license ? codeSpan(license) : 'none detected'}.`,
    `- Already listed by automatic discovery: ${discovered ? 'yes' : 'no'}. Category \`${category}\` ${categorySource}.`,
    `- Latest GitHub Release: ${latestRelease ? codeSpan(latestRelease) : 'none'}.`,
    `- \`install\` uses \`github:${fullName}\`, which the sync ${isPinnedCommitSha(commit) ? 'pins to the commit it verifies' : 'cannot pin, because this repository uses SHA-256 commits'}. To pin an npm version or a Release package instead (as in #167), change it before merging.`,
    '- `description.zh` and `description.en` both hold the submitted summary. Rewrite them and say what the plugin reaches over the network, which processes it starts and which files it touches, as in `docs/submissions-*.md`.',
    '- `sources/overrides.json` marks the entry `origin: "issue"`.',
    '',
    `Closes #${issue}`,
    '',
  ].join('\n')
}

function token() {
  return process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''
}

function withAuth(init = {}) {
  const auth = token()
  return {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'dsh-plugin-registry-intake',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(auth ? { authorization: `Bearer ${auth}` } : {}),
      ...init.headers,
    },
  }
}

// checkGitHubPlugin sets its own accept headers; this adds the token without changing them.
async function authorizedFetch(url, init = {}) {
  const auth = token()
  return fetch(url, auth ? { ...init, headers: { ...init.headers, authorization: `Bearer ${auth}` } } : init)
}

async function api(path, init) {
  const response = await fetch(`${API}${path}`, withAuth(init))
  if (!response.ok) {
    const error = new Error(`GitHub ${init?.method || 'GET'} ${path} returned ${response.status}`)
    error.status = response.status
    throw error
  }
  return response.status === 204 ? null : response.json()
}

async function latestReleaseTag(fullName) {
  try {
    return (await api(`/repos/${fullName}/releases/latest`)).tag_name || ''
  } catch (error) {
    if (error.status === 404) return ''
    throw error
  }
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

export function intakeBranch(issue) {
  return `intake/issue-${issue}`
}

// A maintainer who already pushed edits to the intake branch keeps them: a later
// edit of the issue must not force-push over the reviewed entry.
async function branchHasMaintainerCommits(registry, issue) {
  try {
    const comparison = await api(`/repos/${registry}/compare/main...${intakeBranch(issue)}`)
    return (comparison.commits || []).some(commit => commit.author?.login !== BOT_LOGIN)
  } catch (error) {
    if (error.status === 404) return false
    throw error
  }
}

export async function runCheck({ registry, issue, reportOut, bodyOut, root = ROOT, today = new Date().toISOString().slice(0, 10) }) {
  const data = await api(`/repos/${registry}/issues/${issue}`)
  if (data.pull_request) throw new Error(`#${issue} is a pull request.`)
  const { repository, summary } = parseSubmission(data.body)
  if (!repository) {
    await writeFile(reportOut, buildReport({ repository: 'unknown', outcome: 'unreadable' }))
    return 3
  }

  let metadata
  try {
    metadata = await api(`/repos/${repository}`)
  } catch (error) {
    if (error.status !== 404) throw error
    await writeFile(reportOut, buildReport({ repository, outcome: 'unreadable' }))
    return 3
  }
  const fullName = metadata.full_name
  const license = metadata.license?.spdx_id && metadata.license.spdx_id !== 'NOASSERTION' ? metadata.license.spdx_id : ''
  const check = await checkGitHubPlugin(fullName, authorizedFetch)
  const snapshot = await readJson(resolve(root, 'public/data/plugins.json'))
  const listed = snapshot.plugins.filter(plugin => repositoryKey(plugin) === fullName.toLowerCase())
  const report = outcome => buildReport({ repository: fullName, commit: check.commit, metadata, check, license, outcome, listed })

  const curatedPath = resolve(root, 'sources/curated.json')
  const overridesPath = resolve(root, 'sources/overrides.json')
  const curatedText = await readFile(curatedPath, 'utf8')
  const blocklist = await readJson(resolve(root, 'sources/blocklist.json'))
  if ((blocklist.repositories || []).some(entry => String(entry.repo).toLowerCase() === fullName.toLowerCase())) {
    await writeFile(reportOut, report('blocked'))
    return 3
  }
  if (JSON.parse(curatedText).plugins.some(plugin => repositoryKey(plugin) === fullName.toLowerCase())) {
    await writeFile(reportOut, report('curated'))
    return 3
  }
  const ineligible = metadata.private || metadata.archived || metadata.fork
  if (ineligible || !check.ok) {
    const outcome = check.manifest?.declaresBundles ? 'subdirectory' : check.manifest?.reason_code === 'ref_unpinned' ? 'unread' : 'failed'
    await writeFile(reportOut, report(ineligible ? 'failed' : outcome))
    return 3
  }
  if (await branchHasMaintainerCommits(registry, issue)) {
    await writeFile(reportOut, report('held'))
    return 3
  }

  const discovered = listed.find(plugin => !String(plugin.id).includes('#'))
  const inferredCategory = inferCategory({ id: fullName, name: metadata.name, description: summary || metadata.description || '', topics: metadata.topics || [] })
  const category = Object.hasOwn(REGISTRY_CATEGORIES, discovered?.category) ? discovered.category : inferredCategory
  const entry = buildCuratedEntry({ fullName, summary: summary || clipSummary(metadata.description), category, profile: check.manifest.profile, today })
  await writeFile(curatedPath, appendCuratedEntry(curatedText, entry))
  await writeFile(overridesPath, addIssueOrigin(await readFile(overridesPath, 'utf8'), fullName))
  await writeFile(bodyOut, buildPullRequestBody({
    issue,
    fullName,
    commit: check.commit,
    defaultBranch: metadata.default_branch,
    license,
    discovered: Boolean(discovered),
    latestRelease: await latestReleaseTag(fullName),
    category,
    inferredCategory,
  }))
  await writeFile(reportOut, report('pr'))
  return 0
}

// One report comment per issue, updated in place so re-checks do not pile up.
export async function upsertComment({ registry, issue, body }) {
  const comments = await api(`/repos/${registry}/issues/${issue}/comments?per_page=100`)
  const existing = comments.find(comment => comment.user?.login === BOT_LOGIN && String(comment.body || '').includes(REPORT_MARKER))
  if (existing) {
    if (existing.body === body) return
    await api(`/repos/${registry}/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body }) })
  } else {
    await api(`/repos/${registry}/issues/${issue}/comments`, { method: 'POST', body: JSON.stringify({ body }) })
  }
}

function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  for (let index = 0; index < rest.length; index += 2) {
    if (!rest[index]?.startsWith('--') || rest[index + 1] === undefined) throw new Error(`Unexpected argument: ${rest[index]}`)
    options[rest[index].slice(2)] = rest[index + 1]
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(options.repo || '')) throw new Error('--repo must be owner/name.')
  if (!/^[1-9]\d*$/.test(options.issue || '')) throw new Error('--issue must be an issue number.')
  return { command, options: { ...options, issue: Number(options.issue) } }
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (command === 'check') {
    if (!options['report-out'] || !options['body-out']) throw new Error('check needs --report-out and --body-out.')
    process.exitCode = await runCheck({ registry: options.repo, issue: options.issue, reportOut: options['report-out'], bodyOut: options['body-out'] })
  } else if (command === 'comment') {
    if (!options['body-file']) throw new Error('comment needs --body-file.')
    await upsertComment({ registry: options.repo, issue: options.issue, body: await readFile(options['body-file'], 'utf8') })
  } else {
    throw new Error('Usage: intake-from-issue.mjs check|comment --repo owner/name --issue N ...')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
