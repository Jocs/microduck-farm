/** Archive immutable releases locally and carry forward the last production
 * chunk set. Each archive records its native chunks separately to bound growth. */
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
  cpSync,
} from 'node:fs'
import { join } from 'node:path'
import { buildDigest, type Release } from './build-digest.ts'

const [action, stage] = process.argv.slice(2)
assert.ok(['prepare', 'archive'].includes(action))
assert.ok(['preview', 'production'].includes(stage) || (action === 'prepare' && stage === 'local'))
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const log = 'docs/evidence/deployments.json'
const records: Release[] = existsSync(log) ? read(log) : []
const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const versionPath = (version: string) => {
  assert.match(version, /^[a-f0-9-]{36}$/)
  return join('artifacts', 'releases', version)
}
const list = (path: string) =>
  Object.fromEntries(
    readdirSync(path)
      .sort()
      .map((n) => [n, digest(join(path, n))]),
  )
const native = '.work/current-' + stage + '-assets.json'
const assets = 'dist/assets'
mkdirSync('.work', { recursive: true })
if (action === 'prepare') {
  const entry = list(assets)
  if (stage !== 'local') writeFileSync(native, JSON.stringify(entry))
  const prior = records.findLast((x) => x.stage === 'production')
  if (prior) {
    const root = versionPath(prior.version)
    const index = join(root, 'release.json')
    if (existsSync(index)) {
      const saved = read(index)
      assert.equal(saved.version, prior.version)
      assert.equal(saved.build, prior.build)
      assert.equal(buildDigest(root), prior.build, 'Production backup has changed')
      // A clean rebuild of an already published release also needs that
      // release's compatibility chunks to reproduce its exact deployed tree.
      // For a new bundle, carry only the previous generation of native chunks.
      const identical = JSON.stringify(saved.chunks) === JSON.stringify(entry)
      const retained = identical ? list(join(root, assets)) : saved.chunks
      let added = 0
      for (const [name, hash] of Object.entries(retained)) {
        assert.match(name, /^[a-zA-Z0-9_.-]+-[a-zA-Z0-9_-]{8,}\.(?:css|js)$/)
        if (name in entry) {
          assert.equal(entry[name], hash)
          continue
        }
        const source = join(root, assets, name)
        assert.equal(digest(source), hash)
        copyFileSync(source, join(assets, name))
        added++
      }
      console.log('Prior production chunks retained', added)
    } else {
      console.warn(
        'Previous local archive unavailable. Restore its artifacts/releases directory to carry forward old chunks.',
      )
    }
  }
} else {
  const data = records.findLast((x) => x.stage === stage)
  assert.ok(data)
  assert.equal(data.version, readFileSync('.work/' + stage + '.version', 'utf8').trim())
  const chunks = existsSync(native) ? read(native) : list(assets)
  assert.equal(buildDigest(), data.build, 'Inputs changed after publishing')
  for (const [name, hash] of Object.entries(chunks)) assert.equal(digest(join(assets, name)), hash)
  const root = versionPath(data.version)
  mkdirSync(root, { recursive: true })
  const release = join(root, 'release.json')
  if (existsSync(release)) {
    assert.equal(read(release).build, data.build)
  } else {
    cpSync('dist', join(root, 'dist'), { recursive: true })
    for (const p of ['wrangler.jsonc', 'pnpm-lock.yaml', 'package.json']) copyFileSync(p, join(root, p))
    for (const p of ['core', 'worker']) cpSync('src/' + p, join(root, 'src', p), { recursive: true })
    copyFileSync('.work/dry-' + stage + '/index.js', join(root, 'worker.js'))
    writeFileSync(release, JSON.stringify({ ...data, chunks }, null, 2) + '\n')
  }
  assert.equal(buildDigest(root), data.build, 'Release backup differs from deployment')
  console.log('Local release copy', root)
}
