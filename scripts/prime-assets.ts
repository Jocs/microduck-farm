/** Stage an additive asset rollout when the Worker and bindings are unchanged.
 * Keep the serving HTML and every current file intact. Do not publish here. */
import { strict as assert } from 'node:assert'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { buildDigest, type Release } from './build-digest.ts'

const history = 'docs/evidence/deployments.json'
const records: Release[] = JSON.parse(readFileSync(history, 'utf8'))
const live = records.findLast((r) => r.stage === 'production')
const preview = records.findLast((r) => r.stage === 'preview')
assert.ok(live && preview)
assert.equal(live.address, 'https://microduckfarm.dev')
assert.equal(preview.address, 'https://preview.microduckfarm.dev')
assert.equal(buildDigest(), preview.build, 'Prepare the previewed build before staging assets')
assert.match(live.version, /^[a-f0-9-]{36}$/)
const prior = join('artifacts/releases', live.version)
assert.equal(buildDigest(prior), live.build)
const release = JSON.parse(readFileSync(join(prior, 'release.json'), 'utf8'))
assert.equal(release.deployment, live.deployment)
const staging = mkdtempSync(resolve('.work', 'assets-only-'))
for (const name of ['wrangler.jsonc', 'package.json', 'pnpm-lock.yaml', 'src/core', 'src/worker'])
  cpSync(name, join(staging, name), { recursive: true })
cpSync(join(prior, 'dist'), join(staging, 'dist'), { recursive: true })
assert.equal(buildDigest(staging), live.build, 'Worker, protocol or configuration changed')
const added = []
for (const file of readdirSync('dist/assets')) {
  assert.match(file, /^[a-zA-Z0-9_.-]+-[a-zA-Z0-9_-]{8,}\.(?:js|css)$/)
  const from = join('dist/assets', file)
  const to = join(staging, from)
  if (readdirSync(join(staging, 'dist/assets')).includes(file)) {
    assert.ok(readFileSync(from).equals(readFileSync(to)), 'Refusing a filename collision')
  } else {
    cpSync(from, to, { errorOnExist: true, force: false })
    added.push(file)
  }
}
assert.ok(added.length, 'No new hashed assets to prime')
// The HTML still refers to the old generation. Keep that native chunk list
// for the next real release, rather than indefinitely retaining every chunk.
mkdirSync(join(staging, '.work'))
writeFileSync(join(staging, '.work/current-production-assets.json'), JSON.stringify(release.chunks))
mkdirSync(join(staging, 'docs/evidence'), { recursive: true })
for (const name of ['artifacts', 'node_modules', history]) symlinkSync(resolve(name), join(staging, name))
writeFileSync(
  join(staging, '.work/primed.json'),
  JSON.stringify({ old: live.version, next: preview.build, added }),
)
console.log(staging)
