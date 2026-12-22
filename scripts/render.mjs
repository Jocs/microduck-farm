import { build } from 'vite'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
await build({
  build: { ssr: 'src/web/prerender.tsx', outDir: '.work/ssr', emptyOutDir: true, copyPublicDir: false },
  logLevel: 'error',
})
const { html } = await import(pathToFileURL(resolve('.work/ssr/prerender.js')))
const base = await readFile('dist/index.html', 'utf8')
const fill = (page, content) =>
  page.replace('<div id="root"></div>', () => '<div id="root">' + content + '</div>')
const shell = base.replace(/<link rel="preload"[^>]+as="image"[^>]*>/g, '')
const docs = shell
  .replace(
    '<title>MicroDuck Farm — Your flock. One console.</title>',
    '<title>Setup, control &amp; privacy · MicroDuck Farm docs</title>',
  )
  .replaceAll('https://microduckfarm.dev/"', 'https://microduckfarm.dev/docs"')
  .replace(
    /<meta name="description".*?>/,
    '<meta name="description" content="Installation, one-duck pairing, GameSir controls, network troubleshooting and privacy in MicroDuck Farm."/>',
  )
const app = shell
  .replace(
    /<title>[^<]+<\/title>/,
    '<title>My farm · MicroDuck Farm</title><meta name="robots" content="noindex"/>',
  )
  .replace(/<link rel="canonical"[^>]+>/, '')
await Promise.all(
  [
    ['index', fill(base, html('home'))],
    ['docs', fill(docs, html('docs'))],
    ['app', app],
  ].map(([k, v]) => writeFile('dist/' + k + '.html', v)),
)
