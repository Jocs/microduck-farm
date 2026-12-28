/** Hash the exact deployed web tree, shared protocol, Worker and configuration.
 * Workspace and archived releases use the same path names, on every platform. */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export type Release = {
  created: string
  stage: string
  address: string
  version: string
  build: string
  deployment: string
  percent: number
}

export function buildDigest(root = '.') {
  const h = createHash('sha256')
  for (const dir of ['dist', 'src/core', 'src/worker']) {
    const files = readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .map((name) => name.replaceAll('\\', '/'))
      .sort()
    for (const relative of files) {
      const label = dir + '/' + relative
      const file = join(root, label)
      if (statSync(file).isFile()) h.update(label + '\0').update(readFileSync(file))
    }
  }
  h.update(readFileSync(join(root, 'wrangler.jsonc')))
  return h.digest('hex')
}
