import { Button } from '@/components/ui/Button'
import { LanguagePicker, useLanguage, useTranslation } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, CircleDot, Gamepad2, Menu, X, Link2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Brand, brand } from '../ui'
import { route, isNative } from '../api'
import { description, faq, features, guides, lead, nav, strap } from './copy'
import { Demo } from './Demo'
import { Workbench, Ticker, useMotion } from './Workbench'
import { Start } from './Connect'
import { Share } from './Share'
import { Heading, Kicker } from './Heading'
import { Games } from './Games'

function GitHubLink() {
  return (
    <a
      className="github-link tw:inline-flex tw:items-center tw:gap-[5px] tw:whitespace-nowrap"
      aria-label="GitHub"
      href="https://github.com/Jocs/microduck-farm"
      target="_blank"
      rel="noopener noreferrer"
    >
      <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656" />
      </svg>
      <span>GitHub</span> <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}

function openQuestion() {
  if (!location.hash.startsWith('#faq-')) return
  const target = document.getElementById(location.hash.slice(1))
  if (!(target instanceof HTMLDetailsElement)) return
  target.open = true
  target.querySelector('summary')?.focus({ preventScroll: true })
  target.scrollIntoView()
}

function usePageAnchor() {
  const language = useLanguage()
  useEffect(() => {
    openQuestion()
    // Following the current fragment again does not dispatch hashchange.
    const revisit = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest('a')
      if (link && link.href === location.href && !event.defaultPrevented) openQuestion()
    }
    window.addEventListener('hashchange', openQuestion)
    document.addEventListener('click', revisit)
    return () => {
      window.removeEventListener('hashchange', openQuestion)
      document.removeEventListener('click', revisit)
    }
  }, [])
  useEffect(() => {
    // The English prerender and the selected language can have very different
    // heights. Resolve the initial fragment again after the translated layout.
    const hash = location.hash
    if (!hash) return
    const target = document.getElementById(hash.slice(1))
    if (!target || document.activeElement?.closest('.language-picker')) return
    let active = true
    const frame = requestAnimationFrame(async () => {
      await document.fonts.ready
      if (active && location.hash === hash && document.documentElement.lang === language) {
        target.scrollIntoView()
      }
    })
    return () => {
      active = false
      cancelAnimationFrame(frame)
    }
  }, [language])
}

function Nav() {
  usePageAnchor()
  const tr = useTranslation()
  useEffect(() => {
    if (route() === '/docs') {
      document.title = tr('Setup, control & privacy · Microduck Farm docs')
      return
    }
    document.title = brand + ' — ' + tr(strap)
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', document.title)
    for (const meta of document.querySelectorAll(
      'meta[name="description"], meta[property="og:description"]',
    )) {
      meta.setAttribute('content', tr(description))
    }
  }, [tr])
  const [open, set] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const closeMenu = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      set(false)
      toggle.current?.focus()
    }
    const outside = (event: Event) => {
      if (event.target instanceof Node && !toggle.current?.parentElement?.contains(event.target))
        set(false)
    }
    document.querySelector<HTMLAnchorElement>('#main-nav a')?.focus({ preventScroll: true })
    document.addEventListener('keydown', closeMenu)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('keydown', closeMenu)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return (
    <header className="site-nav tw:relative tw:z-[5] tw:text-white tw:bg-[#0a0a10]">
      <div className="nav-wrap tw:flex tw:items-center tw:gap-[clamp(16px,2vw,32px)] tw:w-[min(92%,1440px)] tw:m-auto tw:min-h-[calc(var(--nav-height)-1px)]">
        <Brand />
        <nav
          aria-label={tr('Main navigation')}
          id="main-nav"
          className={cn(
            'tw:flex tw:ml-auto tw:gap-[clamp(20px,8vw_-_72px,53px)] tw:whitespace-nowrap tw:font-bold tw:text-[15px]',
            open && 'shown',
          )}
        >
          {nav.map(([title, to]) => (
            <a href={to} key={title} onClick={() => set(false)}>
              {tr(title)}
            </a>
          ))}
        </nav>
        <GitHubLink />
        <Button asChild variant="yellow" size="sm">
          <a href="/app">
            {tr('Open console')} <ArrowUpRight />
          </a>
        </Button>
        <Button
          ref={toggle}
          variant="icon"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="main-nav"
          aria-label={tr(open ? 'Close navigation' : 'Open navigation')}
          onClick={() => set(!open)}
        >
          {open ? <X /> : <Menu />}
        </Button>
      </div>
    </header>
  )
}
function Footer() {
  const tr = useTranslation()
  return (
    <footer className="footer tw:bg-coal tw:text-white">
      <div className="wrap">
        <div className="footer-main tw:grid tw:grid-cols-[max-content_minmax(0,1fr)_max-content_max-content] tw:items-center tw:gap-x-[24px] tw:gap-y-[14px] tw:py-[36px]">
          <Brand />
          <p className="footer-note tw:text-[#d1d0da] tw:text-[14px]">
            {tr('Microduck Farm is an independent community project.')}
          </p>
          <nav
            className="tw:flex tw:flex-wrap tw:gap-x-[18px] tw:gap-y-[12px] tw:font-bold tw:text-[15px]"
            aria-label={tr('Footer')}
          >
            <a href="/docs#privacy">{tr('Privacy')}</a>
            <a rel="license" href={isNative() ? 'https://microduckfarm.dev/notices.txt' : '/notices.txt'}>
              {tr('Licenses')}
            </a>
            <GitHubLink />
          </nav>
          <LanguagePicker />
        </div>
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
    <div className="hero tw:relative tw:isolate tw:flex tw:flex-col tw:pt-[var(--nav-height)] tw:min-h-[clamp(680px,max(84svh,49vw),1010px)] tw:bg-foreground tw:text-white">
      <Workbench playing={motion.playing} />
      <div className="hero-filter" />
      <div className="wrap hero-inside tw:relative tw:flex-1 tw:flex tw:items-center tw:pt-[38px] tw:pb-[80px]">
        <div className="hero-copy tw:w-[54%] tw:ml-[1.2%]">
          <div className="hero-title">
            <h1 aria-label={brand}>
              Microduck{' '}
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
          <div className="cta tw:flex tw:items-center tw:gap-[22px]">
            <Button asChild variant="primary">
              <a href="/#demo">
                <Gamepad2 size={26} /> {tr('Try the demo')}
              </a>
            </Button>
            <Button asChild variant="dark">
              <a href="/app">
                {tr('Open console')} <ArrowUpRight />
              </a>
            </Button>
          </div>
          <p className="disclosure">
            <CircleDot size={16} />
            <span>{tr('Browser simulation · No robot required · Real robot controls are disabled')}</span>
          </p>
        </div>
      </div>
      <Ticker {...motion} />
    </div>
  )
}
function Questions() {
  const tr = useTranslation()
  const language = useLanguage()
  return (
    <section className="paper section questions" id="faq">
      <div className="wrap">
        <Heading number="06" label="FAQ" title="Before you" accent="play" />
        <div className="faq-list">
          {faq.map(({ id, question, answer, links }) => (
            <details id={id} key={id} open={id === 'faq-1'}>
              <summary>
                {tr(question)}
                <ChevronDown aria-hidden="true" />
              </summary>
              <p>{tr(answer)}</p>
              {links.length > 0 && (
                <div className="answer-links">
                  {links.map(([label, href, localizedLabel]) => (
                    <Button asChild variant="inline" key={href}>
                      <a href={href}>
                        {tr(language !== 'en' && localizedLabel ? localizedLabel : label)}
                        <ArrowUpRight />
                      </a>
                    </Button>
                  ))}
                </div>
              )}
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
export function Home() {
  const tr = useTranslation()
  return (
    <div className="website home">
      <a
        className="skip tw:fixed tw:z-[1000] tw:left-[16px] tw:top-[12px] tw:px-[18px] tw:py-[10px] tw:bg-white tw:text-black tw:font-bold tw:[transform:translateY(-180%)] tw:focus:transform-none"
        href="#demo"
      >
        {tr('Skip to demo')}
      </a>
      <Nav />
      <main>
        <Hero />
        <Demo />
        <Share />
        <section className="stories section rays">
          <div className="wrap">
            <Heading number="03" label="Your farm" title="One farm," accent="many points of view." />
            {features.map(({ title, text, scene, label, alt, href }, i) => (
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
                  <Button asChild variant="inline">
                    <a href={href}>
                      {tr(label)}
                      <ArrowUpRight />
                    </a>
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </section>
        <Games />
        <Start />
        <Questions />
        <section className="sendoff rays">
          <div className="wrap">
            <div>
              <h2>{tr('Pip’s ready. Your turn.')}</h2>
              <div className="cta tw:flex tw:items-center tw:gap-[22px]">
                <Button asChild variant="primary">
                  <a href="/#demo">
                    <Gamepad2 /> {tr('Try the demo')}
                  </a>
                </Button>
                <Button asChild variant="dark">
                  <a href="/app/add?demo=1">
                    <Link2 /> {tr('Have an invite?')}
                  </a>
                </Button>
              </div>
            </div>
            <img src="/media/pip.webp" width="680" height="780" alt="" loading="lazy" />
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
            <Kicker>{tr('Field guide · Simulated preview')}</Kicker>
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
            <Button asChild variant="primary" size="sm">
              <a href="/app/demo">
                {tr('Try the simulator')} <ArrowUpRight />
              </a>
            </Button>
            <GitHubLink />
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
                  <Button asChild variant="inline">
                    <a href="https://kissqy.github.io/Microduck-kissqy/build/start.html" rel="noreferrer">
                      {tr('Upstream setup guide')} <ArrowUpRight />
                    </a>
                  </Button>
                )}
                {id === 'pair' && (
                  <div className="guide-links">
                    <Button asChild variant="inline">
                      <a href="/app/add">
                        {tr('Add one duck')} <ArrowRight />
                      </a>
                    </Button>
                    <Button asChild variant="inline">
                      <a href="/app/demo">
                        {tr('Open demo console')} <ArrowUpRight />
                      </a>
                    </Button>
                  </div>
                )}
                {id === 'controls' && (
                  <Button asChild variant="inline">
                    <a href="/app/demo?panel=controller">
                      {tr('Try the gamepad handoff')} <ArrowUpRight />
                    </a>
                  </Button>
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
