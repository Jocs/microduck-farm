import { cp, rename } from 'node:fs/promises'
import { build } from 'vite'

// Use a separate entry graph so no native route can render the website.
await build({
  build: {
    outDir: 'dist-native',
    emptyOutDir: true,
    copyPublicDir: false,
    rolldownOptions: { input: 'native.html' },
  },
})
await rename('dist-native/native.html', 'dist-native/index.html')
for (const file of [
  'fonts',
  'favicon.svg',
  'notices.txt',
  'media/duck-console.glb',
  ...['pip', 'echo', 'dot', 'chorus-art', 'explore-art', 'football-art', 'laser-art'].map(
    (name) => 'media/' + name + '.webp',
  ),
]) {
  await cp('public/' + file, 'dist-native/' + file, { recursive: true })
}
