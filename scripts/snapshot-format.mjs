// GitHub rejects pushes that contain a file over 100 MiB.
const GIT_MAX_FILE_BYTES = 100 * 1024 * 1024
const GIT_WARN_FILE_BYTES = GIT_MAX_FILE_BYTES * 0.8

/**
 * Serialize a snapshot with one line per top-level field and one line per row of
 * a top-level list. This takes about a fifth less space than indented JSON while
 * a git diff still shows which rows changed.
 */
export function formatSnapshot(document) {
  const fields = Object.entries(document)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      const text = Array.isArray(value) && value.length
        ? `[\n${value.map(row => JSON.stringify(row)).join(',\n')}\n]`
        : JSON.stringify(value)
      return `${JSON.stringify(key)}:${text}`
    })
  return `{\n${fields.join(',\n')}\n}\n`
}

/** Say so in the Actions log while there is still time to split the file. */
export function warnBeforeGitFileLimit(name, text) {
  const bytes = Buffer.byteLength(text)
  if (bytes < GIT_WARN_FILE_BYTES) return false
  console.warn(`::warning title=Git file size::${name} is ${bytes} bytes; GitHub rejects pushes with a file above ${GIT_MAX_FILE_BYTES} bytes.`)
  return true
}
