import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { githubContentsUrl, isCommitSha, isSkippedCheck, unpinnedRefCheck, validateBundleManifest } from '../assets/bundle-manifest.js'
import { validateBundlePatch } from '../assets/bundle-patch.js'

function printResult(label, result) {
  const status = result.valid ? 'pass' : isSkippedCheck(result) ? 'skip' : 'fail'
  const detail = result.valid
    ? (result.patch?.join(', ') || result.names?.join(', ') || 'ok')
    : `${result.reason_code}: ${result.reason}`
  console.log(`${status}\t${label}\t${detail}`)
}

export async function checkLocalPlugin(directory) {
  const root = resolve(directory)
  const manifestText = await readFile(resolve(root, 'package.json'), 'utf8')
  const manifest = validateBundleManifest(manifestText)
  if (!manifest.valid) return { ok: false, manifest, patch: null }
  const names = []
  for (const path of manifest.patch) {
    const patch = validateBundlePatch(await readFile(resolve(root, path), 'utf8'))
    if (!patch.valid) return { ok: false, manifest, patch }
    names.push(...patch.names)
  }
  return { ok: true, manifest, patch: { valid: true, names } }
}

function githubStatusResult({ status, headers }, resource, notFoundCode, manifest = null) {
  let code = 'github_request_failed'
  if (status === 404 && notFoundCode) code = notFoundCode
  else if (status === 401) code = 'github_unauthorized'
  else if (status === 429) code = 'github_rate_limited'
  else if (status === 403) {
    // A 403 alone does not establish that the caller was rate limited.
    const limited = headers?.get?.('x-ratelimit-remaining') === '0' || headers?.get?.('retry-after')
    code = limited ? 'github_rate_limited' : 'github_forbidden'
  }

  const failure = { valid: false, reason_code: code, reason: `GitHub returned ${status} for ${resource}` }
  return manifest ? { ok: false, manifest, patch: failure } : { ok: false, manifest: failure, patch: null }
}

export async function checkGitHubPlugin(repository, fetcher = fetch) {
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'harness-registry-check',
  }
  const rawHeaders = {
    accept: 'application/vnd.github.raw+json',
    'user-agent': 'harness-registry-check',
  }
  const encodedRepository = String(repository).split('/').map(encodeURIComponent).join('/')
  const repoResponse = await fetcher(`https://api.github.com/repos/${encodedRepository}`, { headers })
  if (!repoResponse.ok) return githubStatusResult(repoResponse, 'repository metadata', 'repository_unavailable')
  const metadata = await repoResponse.json()
  const branch = metadata?.default_branch
  let sha = null
  if (typeof branch === 'string' && branch) {
    const branchResponse = await fetcher(`https://api.github.com/repos/${encodedRepository}/branches/${encodeURIComponent(branch)}`, { headers })
    if (branchResponse.ok) {
      const branchData = await branchResponse.json()
      sha = branchData?.commit?.sha
    } else if (branchResponse.status !== 404) {
      return githubStatusResult(branchResponse, 'default branch')
    }
  }
  if (!isCommitSha(sha)) {
    return { ok: false, manifest: unpinnedRefCheck(), patch: unpinnedRefCheck() }
  }
  const packageResponse = await fetcher(githubContentsUrl(repository, 'package.json', sha), { headers: rawHeaders })
  if (!packageResponse.ok) return { ...githubStatusResult(packageResponse, 'package.json', 'package_missing'), commit: sha }
  const manifest = validateBundleManifest(await packageResponse.text())
  if (!manifest.valid) return { ok: false, manifest, patch: null, commit: sha }
  const names = []
  for (const path of manifest.patch) {
    const patchResponse = await fetcher(githubContentsUrl(repository, path, sha), { headers: rawHeaders })
    if (!patchResponse.ok) {
      return { ...githubStatusResult(patchResponse, path, 'patch_file_missing', manifest), commit: sha }
    }
    const patch = validateBundlePatch(await patchResponse.text())
    if (!patch.valid) return { ok: false, manifest, patch, commit: sha }
    names.push(...patch.names)
  }
  return { ok: true, manifest, patch: { valid: true, names }, commit: sha }
}

async function main() {
  const target = process.argv[2]
  if (!target) {
    console.error('Usage: npm run check:plugin -- <./local-plugin | owner/repo>')
    process.exitCode = 1
    return
  }
  const result = target.includes('/') && !target.startsWith('.') && !target.startsWith('/')
    ? await checkGitHubPlugin(target)
    : await checkLocalPlugin(target)
  printResult('manifest', result.manifest)
  if (result.patch) printResult('patch', result.patch)
  if (!result.ok) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
