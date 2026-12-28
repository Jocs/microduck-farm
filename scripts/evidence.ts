/** Publish only non-sensitive test metadata. Never copy Playwright call logs or pages. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { basename } from 'node:path'
import type { JSONReport, JSONReportSuite } from '@playwright/test/reporter'
export type BrowserRun = {
  file: string
  name: string
  browser: string
  start: string
  elapsedMs: number
  status?: string
  retry: number
}
const [label, ...names] = process.argv.slice(2)
assert.match(label || '', /^[a-z0-9-]+$/)
assert.ok(names.length > 0, 'Pass at least one Playwright JSON report')
const runs = []
for (const name of names) {
  const { config, suites, stats }: JSONReport = JSON.parse(readFileSync(name, 'utf8'))
  const tests: BrowserRun[] = []
  function visit(suite: JSONReportSuite) {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests) {
        for (const run of t.results) {
          tests.push({
            file: basename(spec.file),
            name: spec.title,
            browser: t.projectName,
            start: run.startTime,
            elapsedMs: run.duration,
            status: run.status,
            retry: run.retry,
          })
        }
      }
    }
    for (const sub of suite.suites || []) visit(sub)
  }
  for (const suite of suites) visit(suite)
  runs.push({ playwright: config.version, stats, tests })
}
const aggregate = {
  passed: runs.flatMap((r) => r.tests).filter((t) => t.status === 'passed').length,
  total: runs.flatMap((r) => r.tests).length,
  ok: runs.every(
    (r) =>
      r.stats.expected > 0 &&
      !r.stats.unexpected &&
      !r.stats.skipped &&
      !r.stats.flaky &&
      r.tests.every((t) => t.status === 'passed' && !t.retry),
  ),
  runs,
}
mkdirSync('docs/evidence', { recursive: true })
writeFileSync('docs/evidence/browser-' + label + '.json', JSON.stringify(aggregate, null, 2) + '\n')
console.log(label, aggregate.passed + '/' + aggregate.total, 'passed')
if (!aggregate.ok) process.exitCode = 1
