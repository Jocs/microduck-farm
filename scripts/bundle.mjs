import { cp, rm, rename } from 'node:fs/promises'
await rm('dist-native', { recursive: true, force: true })
await cp('dist', 'dist-native', { recursive: true })
await rename('dist-native/app.html', 'dist-native/index.html')
