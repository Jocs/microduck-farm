import { createRoot, hydrateRoot } from 'react-dom/client'
import { Home, Docs } from './site/Site'
import { isNative, route, url } from './api'
import './base.css'
import './views/media.css'
import './site/site.css'
import './site/sections.css'
const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
const path = route()
if (isNative()) {
  document.addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a') : null
    const href = a?.getAttribute('href')
    if (!href || href.startsWith('#') || href.startsWith('/index.html?route=')) return
    if (href.startsWith('/')) {
      e.preventDefault()
      location.href = url(href)
    }
    if (href.startsWith('https://')) {
      e.preventDefault()
      void navigator.clipboard
        .writeText(href)
        .then(() => {
          if (a) a.textContent = 'Link copied. Open it in your browser.'
        })
        .catch(() => {
          if (a) a.textContent = href
        })
    }
  })
  if (location.hash)
    setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView(), 200)
}
if (path.startsWith('/app')) {
  import('./console/App').then(({ App }) => createRoot(root).render(<App />))
} else {
  const node = path === '/docs' ? <Docs /> : <Home />
  if (root.hasChildNodes()) hydrateRoot(root, node)
  else createRoot(root).render(node)
}
