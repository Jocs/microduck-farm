import { readFileSync, writeFileSync } from 'node:fs'

type GalleryIndex = {
  farmIOSModels: Record<string, string>
  farmCaptures: Record<string, string[]>
}
const page = 'docs/SCREENS.html'
const block = /<script type="application\/json" id="screen-index">([\s\S]*?)<\/script>/

export function readIndex(): GalleryIndex {
  const match = readFileSync(page, 'utf8').match(block)
  if (!match) throw new Error('Missing screenshot index')
  return JSON.parse(match[1])
}

export function writeIndex(index: GalleryIndex) {
  const html = readFileSync(page, 'utf8')
  if (!block.test(html)) throw new Error('Missing screenshot index')
  const json = JSON.stringify(index, null, 2).replaceAll('<', '\\u003c')
  writeFileSync(
    page,
    html.replace(
      block,
      () => '<script type="application/json" id="screen-index">\n' + json + '\n</script>',
    ),
  )
}
