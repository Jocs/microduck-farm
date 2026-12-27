import { LanguageProvider } from './i18n'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { Home, Docs } from './site/Site'
import { route } from './api'
import './base.css'
import './views/media.css'
import './site/site.css'
import './site/sections.css'
const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
const path = route()
if (path.startsWith('/app')) {
  import('./console/App').then(({ App }) =>
    createRoot(root).render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    ),
  )
} else {
  const node = <LanguageProvider>{path === '/docs' ? <Docs /> : <Home />}</LanguageProvider>
  if (root.hasChildNodes()) hydrateRoot(root, node)
  else createRoot(root).render(node)
}
