// Matched against one trimmed line. A pattern that also skips the spaces takes minutes
// on a file of them, and strangers write these files.
const NAME_LINE = /^(?:-[ \t]*)?name:(.*)$/
const NAME_VALUE = /^(['"]?)([^'"]+)\1$/

function stripCommentsAndBlanks(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(line => line.replace(/(^|\s)#.*$/, '').trimEnd())
    .filter(line => line.trim())
}

export function patchPluginNames(text) {
  return String(text || '').split('\n').flatMap(line => {
    const value = NAME_LINE.exec(line.trim())?.[1].split('#')[0].trim() || ''
    const name = NAME_VALUE.exec(value)?.[2].trim()
    return name ? [name] : []
  })
}

function isTopLevelYamlArray(lines) {
  const body = lines.join('\n').trim()
  if (body.startsWith('[')) return true
  return lines.some(line => line.trimStart().startsWith('-'))
}

export function validateBundlePatch(text) {
  const lines = stripCommentsAndBlanks(text)
  if (!lines.length) {
    return { valid: false, reason_code: 'patch_empty', reason: 'The patch file is empty.' }
  }
  if (!isTopLevelYamlArray(lines)) {
    return { valid: false, reason_code: 'patch_not_array', reason: 'The patch file must be a top-level YAML array.' }
  }

  return { valid: true, names: patchPluginNames(text) }
}
