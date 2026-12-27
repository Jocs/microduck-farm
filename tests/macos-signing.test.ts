import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// Run the packager against a scratch tree with fake tools, never a real signing key.
const script = readFileSync('scripts/macos.sh', 'utf8')
const mock = `
uname() { echo Darwin; }
security() {
  case "$MOCK" in
    denied) return 1 ;;
    none) return 0 ;;
    expired) if [ "$2" = -v ]; then return 0; fi ;;
    multiple) echo '  1) BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB "Apple Development: Private"' ;;
  esac
  echo '  2) AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA "Apple Development: Private"'
}
codesign() {
  case "$1 $2" in
    '-dvv -r-')
      if [ "$MOCK" = migration ]; then echo 'Signature=adhoc' >&2
      else echo 'designated => identifier "mock"' >&2; fi ;;
    '--force --sign')
      echo 'Private' >&2
      [[ "$3" = "$EXPECTED" && "$4" = --timestamp=none && "$MOCK" != failed ]] ;;
    '--verify --strict') [[ "$3" = --deep && "$MOCK" != invalid ]] ;;
    '--verify -R') [[ "$2" = -R && "$3" = '=identifier "mock"' && "$MOCK" != changed ]] ;;
    *) return 1 ;;
  esac
}
ditto() { if [ "$1" = -c ]; then touch "$5"; else mkdir -p "$2"; fi; }
shasum() { :; }
python3() {
  case "$1 $2" in
    'scripts/macos-release.py v1.2.3')
      if [ "$3" = --check ]; then return 0; fi
      [[ "$3" = --app && -s "$4/Contents/Resources/THIRD-PARTY-NOTICES.txt" ]] && echo packaged ;;
    'scripts/native-notices.py --macos')
      mkdir -p "$(dirname "$3")" && echo notices > "$3" ;;
    *) return 1 ;;
  esac
}
`

test('Mac signing preserves the previous app on identity errors and hides signer details', () => {
  const check = (mode: string, expected: string, prior = false, identity = '', ci = '') => {
    const cwd = mkdtempSync(join(tmpdir(), 'farm-sign-'))
    try {
      mkdirSync(join(cwd, 'scripts'))
      mkdirSync(join(cwd, 'node_modules/.bin'), { recursive: true })
      writeFileSync(join(cwd, 'scripts/tools.sh'), '')
      writeFileSync(join(cwd, 'scripts/native-paths.sh'), '')
      writeFileSync(join(cwd, 'node_modules/.bin/tauri'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
      const target = join(cwd, 'artifacts/macos/MicroDuck Farm.app')
      if (prior) {
        mkdirSync(target, { recursive: true })
        writeFileSync(join(target, 'previous'), 'original')
      }
      const args = mode === 'release' ? ['--release', 'v1.2.3'] : []
      const result = spawnSync('bash', ['-c', mock + script, 'macos.sh', ...args], {
        cwd,
        encoding: 'utf8',
        env: {
          PATH: '/usr/bin:/bin',
          MOCK: mode,
          EXPECTED: expected || 'A'.repeat(40),
          FARM_MAC_SIGN_IDENTITY: identity,
          CI: ci,
        },
      })
      const output = result.stdout + result.stderr
      assert.doesNotMatch(output, /Private|[A-F]{40}/)
      assert.equal(result.status, expected ? 0 : 1, mode + ' ' + output)
      if (!expected) {
        const errors: Record<string, RegExp> = {
          denied: /Cannot list valid/,
          multiple: /Multiple Apple Development/,
          none: /Previous build requires/,
          expired: /unavailable or expired/,
          failed: /Signing failed/,
          invalid: /signature verification/,
          changed: /does not match the previous/,
        }
        assert.match(output, errors[mode])
      }
      if (mode === 'release') assert.match(output, /packaged/)
      if ((!expected || mode === 'release') && prior)
        assert.equal(readFileSync(join(target, 'previous'), 'utf8'), 'original')
      if (expected === '-') assert.match(output, /ad hoc signing/)
    } finally {
      rmSync(cwd, { force: true, recursive: true })
    }
  }
  check('single', 'A'.repeat(40), true)
  check('migration', 'A'.repeat(40), true)
  check('multiple', '')
  check('multiple', 'Apple Development: Private', false, 'Apple Development: Private')
  check('none', '-')
  check('none', '', true)
  check('denied', '')
  check('expired', '')
  check('failed', '', true)
  check('invalid', '', true)
  check('changed', '', true)
  check('single', '-', true, '-')
  check('denied', '-', false, '', 'true')
  check('release', '-', true, 'Apple Development: Private')
})
