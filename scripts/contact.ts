import sharp from 'sharp'
import { readdirSync, mkdirSync } from 'node:fs'
const stage = process.argv[2] || 'local',
  folder = 'docs/evidence/' + stage
mkdirSync('.work/sheets', { recursive: true })
for (const engine of ['chromium', 'webkit']) {
  const all = readdirSync(folder).filter((x) => x.startsWith(engine + '-') && x.endsWith('.jpg'))
  const group = (s: string) => s.slice(engine.length + 1).match(/^(?:tour-)?\d+(?=-)/)?.[0] || 'extras'
  const items = [...new Set(all.map(group))]
  for (const key of items) {
    const files = all.filter((s) => group(s) === key)
    const size = key.replace('tour-', '')
    const w = size === '390' ? 260 : size === '768' ? 352 : 516,
      cols = size === '390' ? 5 : size === '768' ? 3 : 2
    const h = size === '390' ? 563 : size === '768' ? 471 : size === '844' ? 245 : 341
    if (!files.length) continue
    const tiles = await Promise.all(
      files.map(async (f, i) => ({
        input: await sharp(folder + '/' + f)
          .resize({ width: w, height: h, fit: 'contain', background: '#45454c' })
          .png()
          .toBuffer(),
        left: (i % cols) * (w + 4),
        top: Math.floor(i / cols) * (h + 4),
      })),
    )
    await sharp({
      create: {
        width: (w + 4) * cols,
        height: (h + 4) * Math.ceil(files.length / cols),
        channels: 3,
        background: '#45454c',
      },
    })
      .composite(tiles)
      .jpeg({ quality: 86 })
      .toFile('.work/sheets/' + engine + '-' + key + '.jpg')
  }
}
