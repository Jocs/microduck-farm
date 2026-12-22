import { renderToString } from 'react-dom/server'
import { Docs, Home } from './site/Site'
export function html(page: 'home' | 'docs') {
  return renderToString(page === 'home' ? <Home /> : <Docs />)
}
