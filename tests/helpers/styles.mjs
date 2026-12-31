import { readFile } from 'node:fs/promises'

/** The shared stylesheet with its imports in cascade order, as pages receive it. */
export async function readStyles() {
  const index = await readFile('assets/registry.css', 'utf8')
  const files = [...index.matchAll(/@import '\.\/([^']+)';/g)].map(match => `assets/${match[1]}`)
  return (await Promise.all(files.map(file => readFile(file, 'utf8')))).join('\n')
}
