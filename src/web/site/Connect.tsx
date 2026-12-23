import { useTranslation } from '../i18n'
import { useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Download,
  Gamepad2,
  Link2,
  Monitor,
  Smartphone,
  Wifi,
} from 'lucide-react'
import { Dialog } from '../ui'
import { downloads, setup } from './copy'

type Platform = keyof typeof downloads
const icons = { desktop: Monitor, mobile: Smartphone }
export function Downloads({ platform }: { platform?: Platform }) {
  const tr = useTranslation()
  const [open, setOpen] = useState(false)
  const Icon = platform ? icons[platform] : Download
  const label = platform ? downloads[platform].name : 'Downloads'
  return (
    <>
      <button
        type="button"
        className={platform ? 'button download-link' : 'nav-download'}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <Icon size={18} />
        {tr(label)}
        {platform && <Download size={17} />}
      </button>
      {open && (
        <div className="download-popup">
          <Dialog title={tr(platform ? label : 'Downloads')} close={() => setOpen(false)}>
            <span className="stamp">{tr('Coming soon')}</span>
            <div className="release-list">
              {(platform ? [platform] : (['desktop', 'mobile'] as const)).map((key) => {
                const { name, systems, text } = downloads[key]
                const PlatformIcon = icons[key]
                return (
                  <div key={key}>
                    <PlatformIcon size={27} />
                    <div>
                      <strong>{tr(name)}</strong>
                      <small>{systems}</small>
                      <p>{tr(text)}</p>
                    </div>
                  </div>
                )
              })}
            </div>
            <a href="/app/demo" className="button primary">
              <Gamepad2 />
              {tr('Play in your browser')}
              <ArrowUpRight />
            </a>
          </Dialog>
        </div>
      )}
    </>
  )
}

// Each panel shows a real step in the flow. All instructions remain available as HTML.
function Diagram({ step }: { step: number }) {
  const tiles = ['wifi', 'nearby', 'done', 'share', 'code', 'approve']
  return (
    <div className={'instruction ' + tiles[step]} aria-hidden="true">
      <svg
        aria-hidden="true"
        viewBox="0 0 360 178"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="4"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <ellipse cx="180" cy="154" rx="121" ry="10" stroke="none" fill="#0d0d2840" />
        {step === 0 && (
          <>
            <path d="M96 53Q162 -9 227 54M120 72q42-42 84 0M143 90q18-19 38 0" strokeWidth="11" />
            <path d="M81 131L62 69m96 63 19-62" strokeWidth="8" />
            <rect x="65" y="117" width="113" height="34" rx="7" fill="white" />
            <path d="M80 134h5m11 0h5m11 0h5" strokeWidth="6" stroke="#00784e" />
            <image href="/media/pip.webp" x="187" y="18" width="132" height="147" />
          </>
        )}
        {(step === 1 || step === 3) && (
          <>
            <path d="M56 139V42q0-10 10-10h211q10 0 10 10v97z" fill="#202034" />
            <path d="M67 43h209v86H67z" fill="#fffaf1" />
            <path d="M38 139h265l-9 12H48Z" fill="#b4c3d5" />
            <image href="/media/echo.webp" x="69" y="46" width="74" height="82" />
            <path d="M149 62h81m-81 13h58" />
            <rect x="147" y="91" width="92" height="23" rx="4" fill="#ffd23f" />
            {step === 1 ? (
              <>
                <path d="m199 97 56 19-21 6-2 21z" fill="white" />
                <path d="M268 24l10-12m7 18 18-6m-17 20 18 3" strokeWidth="6" />
              </>
            ) : (
              <g transform="translate(262 82) rotate(12)">
                <circle r="34" fill="#ff7a2f" />
                <path
                  d="m0 7-5 5a9 9 0 0 1-13-13L-7-12a9 9 0 0 1 13 1M0-7l5-5A9 9 0 0 1 18 1L7 12a9 9 0 0 1-13-1M-5 5 5-5"
                  strokeWidth="5"
                />
              </g>
            )}
          </>
        )}
        {step === 4 && (
          <g transform="rotate(-5 180 90)">
            <rect x="44" y="43" width="270" height="101" rx="8" fill="#151526" />
            <rect x="39" y="38" width="270" height="101" rx="8" fill="white" />
            <image href="/favicon.svg" x="55" y="47" width="42" height="35" />
            <path d="M107 62h65" />
            <path d="M240 63h47" stroke="#0e7780" strokeWidth="7" />
            {[55, 84, 113, 142, 179, 208, 237, 266].map((offset) => (
              <g key={offset} transform={'translate(' + offset + ' 91)'}>
                <rect width="24" height="32" rx="3" strokeWidth="2" fill="#ffdd55" />
                <circle cx="12" cy="16" r="3.5" fill="#111" />
              </g>
            ))}
          </g>
        )}
        {(step === 2 || step === 5) && (
          <>
            <g transform="rotate(-9 128 98)">
              <rect x="90" y="16" width="88" height="146" rx="12" fill="white" />
              <path d="M117 26h31m-26 124h22" />
              <image href="/media/pip.webp" x="93" y="37" width="82" height="95" />
              <path d="M117 136h32" stroke="#008364" strokeWidth="7" />
            </g>
            <g transform="rotate(7 226 91)">
              <circle cx="224" cy="86" r="47" fill="#0b0a13" />
              <circle cx="219" cy="81" r="47" fill="#2ff0e6" />
              <path d="m196 82 16 16 31-36" strokeWidth="10" />
              <path d="m256 32 8-15m8 26 20-7m-14 23 18 3" strokeWidth="7" />
            </g>
          </>
        )}
      </svg>
    </div>
  )
}

export function Start() {
  const tr = useTranslation()
  const [invite, choose] = useState(false)
  return (
    <section className="section start" id="start">
      <div className="wrap">
        <span className="kicker">
          <span className="num">04</span> {tr('Get started')}
        </span>
        <div className="step-title">
          <h2>
            {tr('Connect')} <span>{tr('a duck.')}</span>
          </h2>
          <fieldset className="path-switch" aria-label={tr('Connection method')}>
            <button type="button" aria-pressed={!invite} onClick={() => choose(false)}>
              <Wifi />
              {tr('First setup')}
            </button>
            <button type="button" aria-pressed={invite} onClick={() => choose(true)}>
              <Link2 />
              {tr('Have an invite?')}
            </button>
          </fieldset>
        </div>
        <ol className="steps">
          {setup[invite ? 1 : 0].map(([name, description], i) => (
            <li key={name}>
              <Diagram step={i + (invite ? 3 : 0)} />
              <h3>
                <span>{i + 1}</span>
                {tr(name)}
              </h3>
              <p>{tr(description)}</p>
            </li>
          ))}
        </ol>
        <div className="step-cta">
          <a className={'button ' + (invite ? 'secondary' : 'primary')} href="/docs#install">
            <BookOpen />
            {tr('Installation guide')}
          </a>
          <a className={'button ' + (invite ? 'primary' : 'secondary')} href="/app/add">
            {tr('Add a duck')}
            <ArrowRight />
          </a>
        </div>
        <div className="get-apps" id="downloads">
          <div>
            <h3>{tr('Get the app.')}</h3>
            <p>{tr('Public downloads coming soon.')}</p>
          </div>
          <div className="release-actions">
            <a href="/app" className="inline-link">
              <Check />
              {tr('Web console')}
              <ArrowUpRight />
            </a>
            <Downloads platform="desktop" />
            <Downloads platform="mobile" />
          </div>
        </div>
      </div>
    </section>
  )
}
