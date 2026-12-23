import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, CircleDot, Gamepad2, Menu, X, Zap } from 'lucide-react'
import { Brand, brand } from '../ui'
import { isNative } from '../api'
import { faq, features, guides, lead, nav, strap } from './copy'
import { Demo } from './Demo'
import { Workbench, Ticker, useMotion } from './Workbench'
import { Downloads, Start } from './Connect'
import { Games } from './Games'

function GitHubLink({ onClick }: { onClick?: () => void }) {
  return (
    <a
      href="https://github.com/Jocs/microduck-farm"
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
    >
      GitHub <ArrowUpRight size={15} aria-hidden="true" />
    </a>
  )
}

function Nav() {
  const [open, set] = useState(false)
  return (
    <header className="site-nav">
      <div className="nav-wrap">
        <Brand />
        <nav aria-label="Main navigation" id="main-nav" className={open ? 'shown' : ''}>
          {nav.map(([title, to]) => (
            <a href={to} key={title} onClick={() => set(false)}>
              {title}
            </a>
          ))}
          <Downloads />
          <GitHubLink onClick={() => set(false)} />
        </nav>
        <a className="button yellow small" href="/app">
          Open console <ArrowUpRight />
        </a>
        <button
          className="nav-toggle icon"
          aria-expanded={open}
          aria-controls="main-nav"
          aria-label={open ? 'Close navigation' : 'Open navigation'}
          onClick={() => set(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  )
}
function Footer() {
  return (
    <footer className="footer">
      <div className="wrap">
        <Brand />
        <p>
          Unofficial app for{' '}
          <a rel="noreferrer" href="https://github.com/kissqy/Microduck-kissqy">
            kissqy
          </a>
          ’s{' '}
          <a
            rel="noreferrer"
            href="https://github.com/pollen-robotics/microduck"
            aria-label="Microduck by Pollen Robotics"
          >
            Microduck
          </a>
        </p>
        <nav aria-label="Footer">
          <a href="/docs#privacy">Privacy</a>
          <a rel="license" href={isNative() ? 'https://microduckfarm.dev/notices.txt' : '/notices.txt'}>
            Licenses
          </a>
          <a href="/docs">Docs</a>
          <GitHubLink />
          <a href="/app">
            Console <ArrowUpRight size={15} />
          </a>
        </nav>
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
            <p className="tagline">{strap}</p>
          </div>
          <p className="lead">{lead}</p>
          <div className="cta">
            <a className="button primary" href="#demo">
              <Gamepad2 size={26} /> Try the demo
            </a>
            <a className="button dark" href="/app">
              Open console <ArrowUpRight />
            </a>
          </div>
          <p className="disclosure">
            <CircleDot size={16} />
            Simulated preview · No robot required
          </p>
        </div>
      </div>
      <Ticker {...motion} />
    </div>
  )
}
export function Home() {
  return (
    <div className="website">
      <a className="skip" href="#demo">
        Skip to demo
      </a>
      <main>
        <Hero />
        <Demo />
        <Games />
        <section className="stories section rays">
          <div className="wrap">
            <span className="kicker">
              <span className="num">03</span> How it works
            </span>
            <h2>
              One farm. <span>Anywhere.</span>
            </h2>
            {features.map(({ title, text, scene, label, alt, note, href }, i) => (
              <article key={scene}>
                <a href={href} className="panel-shot" aria-label={'Fig. 0' + (i + 1) + ' · ' + label}>
                  <img
                    src={'/media/' + scene + '.webp'}
                    width="1120"
                    height="632"
                    alt={alt}
                    loading="lazy"
                  />
                  <span className="shot-label">Fig. 0{i + 1}</span>
                </a>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                  {note && <small className="feature-note">{note}</small>}
                  <a className="inline-link" href={href}>
                    {label}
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
                <Zap size={18} /> FAQ
              </span>
              <h2>
                Good <span>questions.</span>
              </h2>
            </div>
            <div>
              {faq.map(([q, a]) => (
                <details key={q}>
                  <summary>
                    {q}
                    <ChevronDown />
                  </summary>
                  <p>{a}</p>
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
  return (
    <div className="website docs">
      <Nav />
      <main>
        <div className="docs-head rays">
          <div className="wrap">
            <span className="kicker">Field guide · Simulated preview</span>
            <h1>
              Farm <span>docs.</span>
            </h1>
            <p>From your first duck to a two-part chorus.</p>
          </div>
        </div>
        <div className="wrap docs-body">
          <aside>
            <nav aria-label="Guide chapters">
              {guides.map(([id, title], i) => (
                <a key={id} href={'#' + id}>
                  <span>0{i + 1}</span>
                  {title}
                </a>
              ))}
            </nav>
            <a className="button small primary" href="/app/demo">
              Try the simulator <ArrowUpRight />
            </a>
          </aside>
          <div>
            {guides.map(([id, title, paras], i) => (
              <section key={id} id={id}>
                <h2>
                  <span>0{i + 1}</span>
                  {title}
                </h2>
                {paras.map((p) => (
                  <p key={p}>{p}</p>
                ))}
                {id === 'install' && (
                  <a
                    className="inline-link"
                    href="https://kissqy.github.io/Microduck-kissqy/build/start.html"
                    rel="noreferrer"
                  >
                    Upstream setup guide <ArrowUpRight />
                  </a>
                )}
                {id === 'pair' && (
                  <a className="inline-link" href="/app/add">
                    Add one duck <ArrowRight />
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
