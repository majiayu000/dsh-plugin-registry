import { isPinnedCommitSha } from '../assets/bundle-manifest.js'
import { bundleDirectoryFromUrl, hasPublishableGithubIdentity, normalizeDiscovered } from './registry-core.mjs'

function portable(directory) {
  return directory && directory.split('/').every(part => part !== '.' && part !== '..' && /^[A-Za-z0-9._@+-]+$/.test(part))
}

export function normalizeDiscoveredChild(repo, directory, evidence, siblings, previous = null) {
  const commit = evidence.verifiedCommit
  if (!portable(directory) || !isPinnedCommitSha(commit)) return null
  const basename = directory.split('/').at(-1)
  const folded = directory.toLowerCase()
  const paths = siblings.filter(portable).map(path => path.toLowerCase())
  // The registry resolves IDs case-insensitively; never choose a winner for
  // distinct paths that differ only in case.
  if (paths.filter(path => path === folded).length !== 1) return null
  const collision = paths.filter(path => path.split('/').at(-1) === basename.toLowerCase()).length > 1
  // A top-level directory could otherwise inherit an old ambiguous short ID
  // (including any manual overrides). Fail closed for that collision group.
  if (collision && paths.includes(basename.toLowerCase())) return null
  const qualifier = collision ? directory : basename
  const id = repo.full_name + '#' + qualifier
  const url = 'https://github.com/' + repo.full_name + '/tree/' + commit + '/' + directory
  const spec = 'github:' + repo.full_name + '#path:/' + directory
  const plugin = normalizeDiscovered(repo, evidence.manifestShapeValid, evidence.patchExists, commit, {
    id: previous?.id || id,
    name: previous?.name || repo.full_name.split('/')[1] + '#' + qualifier,
    directory, url, spec, profile: evidence.profile, packageName: evidence.packageName,
  })
  if (!hasPublishableGithubIdentity(plugin)) return null
  // Old snapshots stored only the repository root. A basename is not evidence
  // of the directory; both the exact pinned URL and command must agree.
  if (previous && (previous.url !== url || previous.install !== plugin.install
    || ![id, repo.full_name + '#' + directory].includes(previous.id))) return null
  return plugin
}

export function recoverDiscoveredChildren(repo, plugins) {
  const directories = plugins.map(plugin => bundleDirectoryFromUrl(plugin.url))
  return plugins.flatMap((plugin, index) => {
    const normalized = normalizeDiscoveredChild(repo, directories[index], {
      manifestShapeValid: true, patchExists: true, verifiedCommit: plugin.verifiedCommit,
      profile: plugin.profile, packageName: plugin.packageName,
    }, directories, plugin)
    return normalized ? [normalized] : []
  })
}
