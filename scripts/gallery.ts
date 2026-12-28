import { readdirSync, readFileSync } from 'node:fs'
import { writeIndex } from './gallery-index.ts'
import { strict as assert } from 'node:assert'

const collections: Record<string, string[]> = {}
for (const name of ['production', 'preview', 'local', 'ios']) {
  const files = readdirSync('docs/evidence/' + name)
    .filter((file) => /\.(jpg|webp)$/.test(file))
    .sort()
  assert.ok(files.length)
  for (const f of files) assert.match(f, /^[a-z0-9-]+\.(?:jpg|webp)$/)
  collections[name] = files
}
// The primary phone has unprefixed captures. Additional simulator runs
// include the model in the filename so their screenshots never collide.
const apple: Record<string, string> = {}
for (const file of ['', ...readdirSync('docs/evidence/ios').filter((f) => f.endsWith('.json'))]) {
  const path = file ? 'ios/' + file : 'ios.json'
  const { devices } = JSON.parse(readFileSync('docs/evidence/' + path, 'utf8'))
  const { model, os } = devices[0]
  apple[file ? file.slice(0, -5) + '-' : 'main'] = model + ' · iOS ' + os
}
writeIndex({ farmIOSModels: apple, farmCaptures: collections })
console.log('Offline screenshot index', Object.values(collections).flat().length)
