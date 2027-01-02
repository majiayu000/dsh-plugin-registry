import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const base = await readFile('assets/styles/base.css', 'utf8')
const token = name => {
  const value = base.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})\\b`, 'i'))?.[1]
  assert.ok(value, `--${name} must stay a hex colour so its contrast can be checked`)
  return value
}
const channels = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16))

/** An opaque colour laid over a background with the given alpha, as the status pills do. */
const tint = (hex, alpha, background) => channels(hex).map((value, index) => value * alpha + channels(background)[index] * (1 - alpha))

function luminance(rgb) {
  const [r, g, b] = rgb.map(value => value / 255).map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [light, dark] = [a, b].map(luminance).sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

test('small text keeps a 4.5:1 contrast on every surface it appears on', () => {
  for (const surface of ['bg', 'surface', 'surface-warm']) {
    const ratio = contrast(channels(token('muted')), channels(token(surface)))
    assert.ok(ratio >= 4.5, `--muted on --${surface} is ${ratio.toFixed(2)}:1`)
  }
  // The status pills tint white with the brighter shade of their own colour.
  for (const [name, shade] of [['success', '#16a34a'], ['danger', '#dc2626']]) {
    const ratio = contrast(channels(token(name)), tint(shade, 0.1, token('bg')))
    assert.ok(ratio >= 4.5, `--${name} on its tint is ${ratio.toFixed(2)}:1`)
  }
})

test('text links keep a 4.5:1 contrast, before and after hovering', () => {
  for (const name of ['blue', 'blue-hover']) {
    const ratio = contrast(channels(token(name)), channels(token('bg')))
    assert.ok(ratio >= 4.5, `--${name} is ${ratio.toFixed(2)}:1`)
  }
})

test('the focus ring stands out from the page', () => {
  assert.match(base, /--focus-ring: [^;]*var\(--blue\);/)
  for (const surface of ['bg', 'surface', 'surface-warm']) assert.ok(contrast(channels(token('blue')), channels(token(surface))) >= 3)
})
