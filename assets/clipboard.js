export async function writeClipboardText(text, clipboard = globalThis.navigator?.clipboard) {
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    throw new Error('Clipboard access is unavailable.')
  }
  await clipboard.writeText(String(text))
}

/** Copy text for a button and show the outcome on it for a moment. Resolves to whether it worked. */
export async function copyWithFeedback(button, text, english) {
  // A second click within the delay must not take the outcome for the label.
  const original = button.dataset.copyLabel || button.textContent
  button.dataset.copyLabel = original
  let copied = true
  button.setAttribute('aria-live', 'polite')
  try {
    await writeClipboardText(text)
    button.textContent = english ? 'Copied ✓' : '已复制 ✓'
    button.classList.add('done')
  } catch {
    copied = false
    button.textContent = english ? 'Copy failed' : '复制失败'
    button.classList.add('error')
  }
  setTimeout(() => {
    button.textContent = original
    button.classList.remove('done', 'error')
    delete button.dataset.copyLabel
  }, 1500)
  return copied
}
