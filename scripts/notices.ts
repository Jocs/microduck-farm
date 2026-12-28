/** Regenerate the distributable notice from the exact, locked packages. */
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { readFileSync, realpathSync, writeFileSync, existsSync } from 'node:fs'
import { strict as assert } from 'node:assert'
const file = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim()
const pkg = (path: string): { name: string; version: string } =>
  JSON.parse(file(join(path, 'package.json')))
function modulePath(name: string, parent?: string | null): string {
  if (!parent) return realpathSync(resolve('node_modules', name))
  const req = createRequire(join(modulePath(parent), 'package.json'))
  let dir = dirname(req.resolve(name))
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, 'package.json')) && pkg(dir).name === name) return dir
    dir = dirname(dir)
  }
  throw new Error('Missing package ' + name)
}
const entries: [name: string, parent?: string | null, license?: string][] = [
  ['react'],
  ['react-dom'],
  ['scheduler', 'react-dom'],
  ['lucide-react'],
  ['@radix-ui/react-slot'],
  ['@radix-ui/react-compose-refs', '@radix-ui/react-slot'],
  ['@radix-ui/utils', '@radix-ui/react-slot'],
  ['class-variance-authority'],
  ['clsx', null, 'license'],
  ['tailwind-merge', null, 'LICENSE.md'],
  ['tailwindcss'],
  ['@tauri-apps/api', null, 'LICENSE-MIT'],
  ['three'],
  ['meshoptimizer', '@types/three', 'LICENSE.md'],
  ['vite', null, 'LICENSE.md'],
  ['rolldown', 'vite'],
  ['@fontsource/anton'],
  ['@fontsource-variable/dm-sans'],
]
const parts = [
  'Microduck Farm\nThird-party notices for the web interface and embedded client UI',
  'Includes the Three.js meshoptimizer decoder 1.1, Copyright (C) 2016-2026, by Arseny Kapoulkine. See the meshoptimizer MIT license below. The build uses the Vite preload helper and Rolldown runtime.',
]
for (const [name, parent, license = 'LICENSE'] of entries) {
  const dir = modulePath(name, parent)
  const info = pkg(dir)
  let notice = file(join(dir, license))
  if (name === 'vite') notice = notice.split('# Licenses of bundled dependencies')[0].trim()
  assert.ok(/copyright/i.test(notice), name)
  parts.push(name + ' ' + info.version + '\n' + notice)
}
parts.push(
  'Glow Sans SC Normal 0.93 (Chinese UI subsets)\n' + file('public/fonts/GlowSans-OFL.txt'),
  'shadcn/ui (adapted components)\n' + file('scripts/licenses/shadcn-MIT.txt'),
  'GitHub Octicons (mark-github-16)\n' + file('scripts/licenses/Octicons-MIT.txt'),
)
const text = parts.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n'
const output = 'public/notices.txt'
if (process.argv.includes('--check')) {
  assert.ok(file(output) === text.trim(), 'Update public notices with node scripts/notices.ts')
} else {
  writeFileSync(output, text)
}
