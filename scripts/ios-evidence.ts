import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

// Keep captures from other window sizes alongside the primary phone run.
const layout = process.argv.includes('--layout')
const logs = '.work/ios-static/Logs/Test'
const name = readdirSync(logs)
  .filter((n) => n.endsWith('.xcresult'))
  .sort()
  .at(-1)
if (!name) throw new Error('Run scripts/ios-test.sh first')
const folder = mkdtempSync('.work/ios-export-')
const tool = (...args: string[]) =>
  execFileSync('xcrun', ['xcresulttool', ...args, '--path', join(logs, name)], { encoding: 'utf8' })
tool('export', 'attachments', '--output-path', folder)
const summary = JSON.parse(tool('get', 'test-results', 'summary'))
assert.equal(summary.failedTests, 0)
const results = JSON.parse(tool('get', 'test-results', 'tests'))
const passed = new Set()
type ResultNode = { nodeType: string; result: string; nodeIdentifier: string; children?: ResultNode[] }
function collectPassed(nodes: ResultNode[]) {
  for (const node of nodes) {
    if (node.nodeType === 'Test Case' && node.result === 'Passed') passed.add(node.nodeIdentifier)
    if (node.children) collectPassed(node.children)
  }
}
collectPassed(results.testNodes)
const required = [
  'testChorusStop',
  'testNavigationLayout',
  'testSimulationNavigation',
  'testChineseLayout',
]
if (!layout) required.push('testBundledFarm', 'testGuideLeavesConsole')
for (const test of required) {
  assert.ok(passed.has(`FarmTests/${test}()`), `Missing passing iOS test: ${test}`)
}
function checkReturns() {
  const timeline = JSON.parse(
    tool('get', 'test-results', 'activities', '--test-id', 'FarmTests/testBundledFarm()'),
  )
  const returns = []
  for (const run of timeline.testRuns) {
    for (const activity of run.activities) {
      const match = activity.title?.match(/^Return to view mode (\d+)$/)
      if (!match) continue
      const steps: string[] = activity.childActivities.map((a: { title: string }) => a.title)
      assert.ok(!activity.isAssociatedWithFailure)
      const home = steps.indexOf('Pressing Home button')
      assert.ok(home >= 0)
      assert.ok(steps.slice(home + 1).some((s) => s.includes('Running Background')))
      assert.ok(steps.slice(home + 1).some((s) => s.includes('"Take control"')))
      returns.push({
        cycle: Number(match[1]),
        started: new Date(1000 * activity.startTime),
        background: true,
        returnedToViewOnly: true,
      })
    }
  }
  assert.deepEqual(
    returns.map((r) => r.cycle),
    Array.from({ length: 20 }, (_, i) => i + 1),
  )
  return returns
}
const returns = layout ? undefined : checkReturns()
const { startTime, finishTime, passedTests, failedTests } = summary
const devices = summary.devicesAndConfigurations.map(
  ({ device: d }: { device: { modelName: string; platform: string; osVersion: string } }) => ({
    model: d.modelName,
    platform: d.platform,
    os: d.osVersion,
  }),
)
assert.equal(devices.length, 1)
const model = devices[0].model
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/-$/, '')
const prefix = layout ? model + '-' : ''
const path = 'docs/evidence/ios'
mkdirSync(path, { recursive: true })
const records = []
const wide = [
  'chinese-wide-controls',
  'chinese-wide-health',
  'rotated-controls',
  'chorus',
  'logs-landscape',
]
const tall = [
  'chinese-drawer',
  'chinese-health',
  'chinese-controls',
  'chinese-logs',
  'chinese-device',
  'chinese-farm',
  'search-keyboard',
]
if (!layout) {
  wide.push('chorus-waiting', 'chorus-stopped', 'landscape', 'health-landscape')
  tall.push(
    'chorus-ready',
    'scrolled-controls',
    'driving',
    'simulated-stop',
    'foreground',
    'invitation',
    'native-installer',
    'health',
    'welcome',
    'my-farm',
    'duck-list',
    'duck-logs',
    'controls',
    'overview',
    'device-settings',
    'app-settings',
    'joint-details',
    'chinese-welcome',
  )
}
for (const group of JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))) {
  for (const a of group.attachments) {
    const tag = a.suggestedHumanReadableName.split('_')[0].replaceAll(' ', '-').toLowerCase()
    if (!(wide.includes(tag) || tall.includes(tag)) || !a.exportedFileName.endsWith('.png')) continue
    const { width, height } = await sharp(join(folder, a.exportedFileName))
      .rotate()
      .resize({ width: 1360, height: 1900, fit: 'inside' })
      .webp({ quality: 87 })
      .toFile(join(path, prefix + tag + '.webp'))
    records.push({ name: tag, at: new Date(a.timestamp * 1000), width, height })
  }
}
for (const name of wide) {
  const record = records.find((item) => item.name === name)
  assert.ok(record && record.width > record.height, 'Missing landscape check ' + name)
}
for (const name of tall) {
  const record = records.find((item) => item.name === name)
  assert.ok(record && record.height > record.width, 'Missing portrait check ' + name)
}
writeFileSync(
  layout ? join(path, model + '.json') : 'docs/evidence/ios.json',
  JSON.stringify(
    { startTime, finishTime, devices, passedTests, failedTests, tests: required, returns, records },
    null,
    2,
  ),
)
console.log('iOS UI checks', passedTests, 'screens', records.length)
