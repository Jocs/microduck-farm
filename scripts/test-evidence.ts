/** Keep only known build metadata and passing test names, never raw CI or browser logs. */
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
const kind = process.argv[2]
assert.ok(['device', 'worker', 'bridge', 'rust', 'clean-build'].includes(kind))
const source = stripVTControlCharacters(readFileSync('.work/check-' + kind + '.log', 'utf8')).replaceAll(
  '\r',
  '',
)
const lines = source.split('\n').map((s) => s.trimEnd())
let keep: string[],
  extension = '.log.txt'
if (kind === 'device' || kind === 'worker') {
  extension = '.tap'
  const start = lines.indexOf('TAP version 13')
  const end = lines.findIndex((line) => line.startsWith('# duration_ms '))
  assert.ok(start >= 0 && end > start)
  keep = lines
    .slice(start, end + 1)
    .filter((s) =>
      /^(TAP version 13|# (?:Subtest: |tests |suites |pass |fail |cancelled |skipped |todo |duration_ms |[{}]| {2}(?:counts:|maxZero:|maxExit:))|ok \d+ - | {2}(?:---|\.\.\.|duration_ms:|type:)|1\.\.)/.test(
        s,
      ),
    )
  assert.ok(keep.includes('# fail 0') && keep.includes('# skipped 0') && keep.includes('# cancelled 0'))
  assert.equal(
    keep.filter((l) => l.startsWith('ok ')).length,
    Number(keep.find((l) => l.startsWith('# pass '))?.slice(7)),
  )
} else if (kind === 'bridge') {
  keep = lines.filter((s) =>
    /^(?:\s*(?:=== RUN|--- PASS:)\s+Test[\w/]+|\s*guard_test\.go:\d+: (?:bridge-kill|heartbeat-loss) #\d+ (?:zero|exit) [\d.]+ ms|(?:\?|ok)\s+microduckfarm\.dev\/bridge\/|PASS$)/.test(
      s,
    ),
  )
  assert.equal(keep.filter((s) => s.includes('guard_test.go:')).length, 80)
  assert.ok(keep.includes('PASS'))
} else if (kind === 'rust') {
  keep = lines.filter((s) => /^test (?:[\w:]+ \.\.\. ok|result: ok\.)/.test(s))
  assert.ok(keep.some((s) => s.includes(' passed; 0 failed')))
} else {
  extension = '.txt'
  keep = lines.filter((s) =>
    /^(Checked \d+ files|\$ (pnpm |tsc|biome|tsx|node scripts\/notices)|# (pass|fail|skipped|tests)|Total Upload|Independent web|vite v|✓ built|Your Worker|env\.(DUCKS|TICKETS|ASSETS|VERSION|STAGE)|--dry-run|Lockfile|Packages:)/.test(
      s,
    ),
  )
  assert.equal(keep.filter((s) => s.startsWith('Total Upload')).length, 2)
  assert.ok(keep.includes('Independent web build matches every byte of dist.'))
}
assert.ok(
  !keep.some((s) =>
    /\/Users\/|\/home\/|#(?:sandbox|ticket)=|(?:cookie|authorization)\s*:|[a-f0-9]{32}/i.test(s),
  ),
)
writeFileSync('docs/evidence/' + kind + extension, keep.join('\n') + '\n')
