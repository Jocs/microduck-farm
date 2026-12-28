import { stripVTControlCharacters } from 'node:util'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { buildDigest } from './build-digest.ts'
import { strict as assert } from 'node:assert'

const stage = process.argv[2]
assert.ok(['preview', 'production'].includes(stage))
const file = 'docs/evidence/deployments.json'
const source = '.work/upload-' + stage + '.log'
const log = stripVTControlCharacters(readFileSync(source, 'utf8'))
const version = log.match(/Current Version ID:\s*([0-9a-f-]{36})/i)?.[1]
if (!version)
  throw new Error('No uploaded version in Wrangler log. Inspect the deployment before continuing.')
const address =
  stage === 'production'
    ? 'https://microduckfarm.dev'
    : log.includes('preview.microduckfarm.dev')
      ? 'https://preview.microduckfarm.dev'
      : log.match(/https:\/\/microduck-farm-preview\.[a-z0-9-]+\.workers\.dev/i)?.[0]
assert.ok(address, 'No preview URL returned')
const options = ['deployments', 'list', '--env', stage === 'preview' ? 'preview' : '', '--json']
const run = spawnSync('node_modules/.bin/wrangler', options, {
  encoding: 'utf8',
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
})
assert.equal(run.status, 0, 'Cannot read deployment list')
type Deployment = {
  id: string
  created_on: string
  versions: { version_id: string; percentage: number }[]
}
const raw: Deployment[] | { deployments: Deployment[] } = JSON.parse(run.stdout)
const rows = (Array.isArray(raw) ? raw : raw.deployments).sort(
  (a, b) => Date.parse(b.created_on) - Date.parse(a.created_on),
)
const row = rows.find((d) => d.versions?.some((v) => v.version_id === version && v.percentage === 100))
assert.ok(row, 'No 100% deployment matching the uploaded version')
assert.equal(rows[0].id, row.id, 'Latest deployment differs from this build')
const record = {
  stage,
  address,
  created: row.created_on,
  service: 'microduck-farm' + (stage === 'preview' ? '-preview' : ''),
  deployment: row.id,
  version,
  percent: 100,
  previous: rows[1]?.versions?.map((v) => v.version_id) || [],
  build: buildDigest(),
}
mkdirSync('docs/evidence', { recursive: true })
const all: (typeof record)[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
const existing = all.find((x) => x.deployment === row.id)
if (existing) {
  assert.equal(existing.version, version)
  assert.equal(existing.build, record.build, 'This workspace differs from the recorded deployment')
} else all.push(record)
writeFileSync(file, JSON.stringify(all, null, 2) + '\n')
writeFileSync('.work/' + stage + '.origin', address)
writeFileSync('.work/' + stage + '.version', version)
console.log(stage, record.created, address, record.deployment, version)
