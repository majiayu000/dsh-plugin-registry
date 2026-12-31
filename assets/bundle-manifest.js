import { BUNDLE_PROFILES } from './install-command.js'

const PINNED_COMMIT_SHA = /^[0-9a-f]{40}$/
// GitHub also hosts repositories whose commits use SHA-256 names.
const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
// Query and fragment delimiters retarget the contents API; whitespace and controls do not survive a path segment.
const FORBIDDEN_DECODED_SEGMENT = /[?#&=[\]\s\u0000-\u001F\u007F]/u

function isSafeDecodedPathSegment(segment) {
  if (typeof segment !== 'string' || segment === '') return false

  let decoded
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    return false
  }

  return decoded !== ''
    && decoded !== '.'
    && decoded !== '..'
    && !decoded.includes('%')
    && !decoded.includes('\\')
    && !decoded.includes('/')
    && !FORBIDDEN_DECODED_SEGMENT.test(decoded)
}

/** A commit that an install command may name. */
export function isPinnedCommitSha(value) {
  return typeof value === 'string' && PINNED_COMMIT_SHA.test(value)
}

/** A commit that files can be read at. */
export function isCommitSha(value) {
  return typeof value === 'string' && COMMIT_SHA.test(value)
}

export function unpinnedRefCheck() {
  return {
    valid: false,
    reason_code: 'ref_unpinned',
    reason: 'GitHub did not return the latest commit of the default branch, so package.json and the patch files were not checked.',
  }
}

/** Whether a check never looked at the author's bundle, so that nothing is known to be wrong with it. */
export function isSkippedCheck(check) {
  return check?.reason_code === 'ref_unpinned' || check?.reason_code === 'bundles_only'
}

export function githubContentsUrl(repository, relativePath, ref) {
  const parts = String(repository).split('/')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new TypeError('repository must be owner/name')
  }
  const [owner, repo] = parts
  const normalized = String(relativePath).replace(/^\.\//, '').replace(/\/+$/, '')
  const encodedPath = normalized.split('/').map(segment => encodeURIComponent(decodeURIComponent(segment))).join('/')
  const url = new URL(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`)
  if (isCommitSha(ref)) url.searchParams.set('ref', ref)
  return url.href
}

function isSafeRelativePath(value) {
  if (typeof value !== 'string' || !value.startsWith('./')) return false
  // Trailing slashes are common for monorepo bundle directories (./packages/foo/);
  // strip them before segment checks so split('/') does not yield an empty segment.
  const remainder = value.slice(2).replace(/\/+$/, '')
  if (!remainder) return false
  return remainder.split('/').every(isSafeDecodedPathSegment)
}

function isSafeRelativeDirectory(value) {
  return isSafeRelativePath(value)
}

export function listBundleDirectories(value) {
  let manifest = value
  if (typeof value === 'string') {
    try {
      manifest = JSON.parse(value)
    } catch {
      return []
    }
  }
  const bundles = manifest?.dsh?.bundles
  if (!Array.isArray(bundles)) return []
  return [...new Set(bundles.filter(isSafeRelativeDirectory).map(path => path.replace(/^\.\//, '').replace(/\/+$/, '')))]
}

export function validateBundleManifest(value) {
  let manifest = value
  if (typeof value === 'string') {
    try {
      manifest = JSON.parse(value)
    } catch {
      return { valid: false, reason_code: 'invalid_json', reason: 'package.json is not valid JSON.' }
    }
  }

  const bundle = manifest?.dsh?.bundle
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    const directories = manifest?.dsh?.bundles
    if (bundle === undefined && Array.isArray(directories) && directories.length) {
      return listBundleDirectories(manifest).length
        ? { valid: false, declaresBundles: true, reason_code: 'bundles_only', reason: 'The root declares plugins in subdirectories with dsh.bundles. Check each of those directories on its own.' }
        : { valid: false, declaresBundles: true, reason_code: 'bundles_unsafe', reason: 'dsh.bundles must list safe relative directories beginning with "./".' }
    }
    return { valid: false, reason_code: 'bundle_not_object', reason: 'dsh.bundle must be an object.' }
  }

  const patch = Array.isArray(bundle.patch) ? bundle.patch : [bundle.patch]
  if (!patch.length || patch.some(path => typeof path !== 'string' || !path.trim())) {
    return { valid: false, reason_code: 'patch_missing', reason: 'dsh.bundle.patch must be a non-empty string or list of non-empty strings.' }
  }
  if (!patch.every(isSafeRelativePath)) {
    return { valid: false, reason_code: 'patch_unsafe', reason: 'dsh.bundle.patch must be a safe relative path beginning with "./".' }
  }

  const profile = bundle.profile
  if (profile !== undefined && !BUNDLE_PROFILES.includes(profile)) {
    return { valid: false, reason_code: 'profile_invalid', reason: 'dsh.bundle.profile must be web, tui, or headless.' }
  }

  const packageName = typeof manifest?.name === 'string' && manifest.name.trim() ? manifest.name.trim() : undefined
  return {
    valid: true,
    patch,
    profile: profile || 'web',
    ...(packageName ? { packageName } : {}),
  }
}
