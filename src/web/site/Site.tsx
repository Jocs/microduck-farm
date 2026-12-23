import { LanguagePicker, useTranslation } from '../i18n'
import { useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, CircleDot, Gamepad2, Menu, X, Zap } from 'lucide-react'
import { Brand, brand } from '../ui'
import { route, isNative } from '../api'
import { faq, features, guides, lead, nav, strap } from './copy'
import { Demo } from './Demo'
import { Workbench, Ticker, useMotion } from './Workbench'
import { Downloads, Start } from './Connect'
import { Games } from './Games'

function GitHubLink({ onClick }: { onClick?: () => void }) {
  return (
    <a
      className="github-link"
      href="https://github.com/Jocs/microduck-farm"
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
    >
      <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656" />
      </svg>
      GitHub <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}

function Nav() {
  const tr = useTranslation()
  useEffect(() => {
    if (route() === '/docs') {
      document.title = tr('Setup, control & privacy · MicroDuck Farm docs')
      return
    }
    document.title = brand + ' — ' + tr(strap)
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', document.title)
    for (const meta of document.querySelectorAll(
      'meta[name="description"], meta[property="og:description"]',
    )) {
      meta.setAttribute('content', tr(lead))
    }
  }, [tr])
  const [open, set] = useState(false)
  return (
    <header className="site-nav">
      <div className="nav-wrap">
        <Brand />
        <nav aria-label={tr('Main navigation')} id="main-nav" className={open ? 'shown' : ''}>
          {nav.map(([title, to]) => (
            <a href={to} key={title} onClick={() => set(false)}>
              {tr(title)}
            </a>
          ))}
          <Downloads />
          <GitHubLink onClick={() => set(false)} />
        </nav>
        <a className="button yellow small" href="/app">
          {tr('Open console')} <ArrowUpRight />
        </a>
        <button
          className="nav-toggle icon"
          aria-expanded={open}
          aria-controls="main-nav"
          aria-label={tr(open ? 'Close navigation' : 'Open navigation')}
          onClick={() => set(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  )
}
function Footer() {
  const tr = useTranslation()
  return (
    <footer className="footer">
      <div className="wrap">
        <Brand />
        <nav aria-label={tr('Footer')}>
          <a href="/docs#privacy">{tr('Privacy')}</a>
          <a rel="license" href={isNative() ? 'https://microduckfarm.dev/notices.txt' : '/notices.txt'}>
            {tr('Licenses')}
          </a>
          <a href="/docs">{tr('Docs')}</a>
          <GitHubLink />
          <a href="/app">
            {tr('Console')} <ArrowUpRight size={15} />
          </a>
        </nav>
        <LanguagePicker />
      </div>
    </footer>
  )
}
function Burst() {
  return (
    <svg className="burst" aria-hidden="true" width="86" height="80" viewBox="0 0 86 80">
      <g stroke="#08080c" strokeWidth="3.8" strokeLinejoin="round">
        <path d="m9 45 7-41 16 5Z" fill="#ff2fa8" />
        <path d="m22 53 33-42 13 16Z" fill="#2ff0e6" />
        <path d="m28 64 49-19 4 18Z" fill="#ffd23f" />
      </g>
    </svg>
  )
}
function Hero() {
  const tr = useTranslation()
  const motion = useMotion()
  return (
    <div className="hero">
      <Workbench playing={motion.playing} />
      <div className="hero-filter" />
      <Nav />
      <div className="wrap hero-inside">
        <div className="hero-copy">
          <div className="hero-title">
            <h1 aria-label={brand}>
              MicroDuck{' '}
              <span>
                Farm
                <Burst />
              </span>
            </h1>
            <p className="tagline">{tr(strap)}</p>
          </div>
          <p className="lead">
            {tr(lead)
              .split(/(?<=，)/)
              .map((clause) => (
                <span key={clause}>{clause}</span>
              ))}
          </p>
          <div className="cta">
            <a className="button primary" href="#demo">
              <Gamepad2 size={26} /> {tr('Try the demo')}
            </a>
            <a className="button dark" href="/app">
              {tr('Open console')} <ArrowUpRight />
            </a>
          </div>
          <p className="disclosure">
            <CircleDot size={16} />
            {tr('Simulated preview · No robot required')}
          </p>
        </div>
      </div>
      <Ticker {...motion} />
    </div>
  )
}
export function Home() {
  const tr = useTranslation()
  return (
    <div className="website">
      <a className="skip" href="#demo">
        {tr('Skip to demo')}
      </a>
      <main>
        <Hero />
        <Demo />
        <Games />
        <section className="stories section rays">
          <div className="wrap">
            <span className="kicker">
              <span className="num">03</span> {tr('How it works')}
            </span>
            <h2>
              {tr('One farm.')} <span>{tr('Anywhere.')}</span>
            </h2>
            {features.map(({ title, text, scene, label, alt, note, href }, i) => (
              <article key={scene}>
                <a
                  href={href}
                  className="panel-shot"
                  aria-label={tr('Fig. 0') + (i + 1) + ' · ' + tr(label)}
                >
                  <img
                    src={'/media/' + scene + '.webp'}
                    width="1120"
                    height="632"
                    alt={tr(alt)}
                    loading="lazy"
                  />
                  <span className="shot-label">
                    {tr('Fig. 0')}
                    {i + 1}
                  </span>
                </a>
                <div>
                  <h3>{tr(title)}</h3>
                  <p>{tr(text)}</p>
                  {note && <small className="feature-note">{tr(note)}</small>}
                  <a className="inline-link" href={href}>
                    {tr(label)}
                    <ArrowUpRight />
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>
        <Start />
        <section className="paper section questions">
          <div className="wrap split">
            <div>
              <span className="kicker">
                <Zap size={18} /> {tr('FAQ')}
              </span>
              <h2>
                {tr('Good')} <span>{tr('questions.')}</span>
              </h2>
            </div>
            <div>
              {faq.map(([q, a]) => (
                <details key={q}>
                  <summary>
                    {tr(q)}
                    <ChevronDown />
                  </summary>
                  <p>{tr(a)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  )
}
export function Docs() {
  const tr = useTranslation()
  return (
    <div className="website docs">
      <Nav />
      <main>
        <div className="docs-head rays">
          <div className="wrap">
            <span className="kicker">{tr('Field guide · Simulated preview')}</span>
            <h1>
              Farm <span>{tr('docs.')}</span>
            </h1>
            <p>{tr('From your first duck to a two-part chorus.')}</p>
          </div>
        </div>
        <div className="wrap docs-body">
          <aside>
            <nav aria-label={tr('Guide chapters')}>
              {guides.map(([id, title], i) => (
                <a key={id} href={'#' + id}>
                  <span>0{i + 1}</span>
                  {tr(title)}
                </a>
              ))}
            </nav>
            <a className="button small primary" href="/app/demo">
              {tr('Try the simulator')} <ArrowUpRight />
            </a>
          </aside>
          <div>
            {guides.map(([id, title, paras], i) => (
              <section key={id} id={id}>
                <h2>
                  <span>0{i + 1}</span>
                  {tr(title)}
                </h2>
                {paras.map((p) => (
                  <p key={p}>{tr(p)}</p>
                ))}
                {id === 'install' && (
                  <a
                    className="inline-link"
                    href="https://kissqy.github.io/Microduck-kissqy/build/start.html"
                    rel="noreferrer"
                  >
                    {tr('Upstream setup guide')} <ArrowUpRight />
                  </a>
                )}
                {id === 'pair' && (
                  <a className="inline-link" href="/app/add">
                    {tr('Add one duck')} <ArrowRight />
                  </a>
                )}
              </section>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
