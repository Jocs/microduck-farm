import { createRoot } from 'react-dom/client'
import './base.css'
import './views/media.css'
import { App } from './console/App'
import { LanguageProvider } from './i18n'

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(
  <LanguageProvider>
    <App />
  </LanguageProvider>,
)
