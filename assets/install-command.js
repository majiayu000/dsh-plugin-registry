export const BUNDLE_PROFILES = ['web', 'tui', 'headless']
// Only an explicit install command can target the profile owned by Desktop.
export const INSTALL_PROFILES = [...BUNDLE_PROFILES, 'desktop']

const INSTALL_COMMAND = /^dsh plugin --profile ([A-Za-z0-9._-]+) add (\S+)$/
const GITHUB_SPEC = /^github:([^/#\s]+\/[^/#\s]+)(?:#([^#\s]+))?$/i
const COMMIT_SHA = /^[0-9a-f]{40}$/

// pnpm's path fragment is a directory selector, not a revision to discard.
// Accept only the same portable directory components as the Discover exporter.
function githubChild(spec) {
  const match = /^github:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#(?:([0-9a-f]{40})&)?path:\/(.+)$/i.exec(spec)
  if (!match || match[3].split('/').some(part => part === '.' || part === '..' || !/^[A-Za-z0-9._@+-]+$/.test(part))) return null
  return { repo: match[1], commit: match[2], directory: match[3] }
}

export function parseInstallCommand(install) {
  const match = String(install || '').match(INSTALL_COMMAND)
  if (!match) return null
  const argument = match[2]
  if (argument.startsWith('"') && argument.endsWith('"')) {
    const spec = argument.slice(1, -1)
    return githubChild(spec)?.commit ? { profile: match[1], spec } : null
  }
  if (/["'&]/.test(argument)) return null
  return { profile: match[1], spec: argument }
}

// Older public snapshots replaced a child's explicit path with just its repo SHA.
export function dropsGithubInstallDirectory(previous, next) {
  const child = githubChild(parseInstallCommand(previous)?.spec)
  if (!child) return false
  const target = GITHUB_SPEC.exec(parseInstallCommand(next)?.spec)
  return Boolean(target && COMMIT_SHA.test(target[2]) && target[1].toLowerCase() === child.repo.toLowerCase())
}

export function pinInstallSpec(spec, { verifiedCommit } = {}) {
  if (!COMMIT_SHA.test(String(verifiedCommit || ''))) return spec
  const github = String(spec || '').match(GITHUB_SPEC)
  if (!github) return spec
  const pin = `github:${github[1]}#${verifiedCommit}`
  if (!/(?:^|&)path:/i.test(github[2] || '')) return pin
  const child = githubChild(spec)
  if (!child) throw new TypeError('Invalid GitHub install directory')
  return `${pin}&path:/${child.directory}`
}

export function buildInstallCommand({ profile = 'web', spec, verifiedCommit } = {}) {
  const resolvedProfile = INSTALL_PROFILES.includes(profile) ? profile : 'web'
  const pinned = pinInstallSpec(spec, { verifiedCommit })
  // Quote the whole argument: a bare & would split the pasted shell command.
  const argument = githubChild(pinned)?.commit ? `"${pinned}"` : pinned
  return `dsh plugin --profile ${resolvedProfile} add ${argument}`
}

export function pinInstallCommand(install, { verifiedCommit } = {}) {
  const parsed = parseInstallCommand(install)
  if (!parsed) return install
  return buildInstallCommand({ ...parsed, verifiedCommit })
}

export function packageNameFromSpec(spec) {
  const value = String(spec || '').trim()
  if (!value || GITHUB_SPEC.test(value)) return ''
  if (value.startsWith('@')) {
    const scoped = value.match(/^(@[^/]+\/[^@]+)(?:@.+)?$/)
    return scoped ? scoped[1] : ''
  }
  return value.split('@')[0]
}

export function githubSpecIsPinned(spec, verifiedCommit, repositoryUrl) {
  if (!COMMIT_SHA.test(String(verifiedCommit || ''))) return false
  const github = String(spec || '').match(GITHUB_SPEC)
  if (github && github[2] === verifiedCommit) return true
  const child = githubChild(spec)
  if (!child || child.commit !== verifiedCommit) return false
  const target = /^https:\/\/github\.com\/([^/]+\/[^/?#]+)\/tree\/[^/]+\/(.+?)\/?$/.exec(repositoryUrl)
  return Boolean(target && child.repo.toLowerCase() === target[1].toLowerCase() && child.directory === target[2])
}
