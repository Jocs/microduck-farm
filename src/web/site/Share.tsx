import { Button } from '@/components/ui/Button'
import { ArrowRight, ArrowUpRight, Check, Eye, Gamepad2, Link2, MousePointer2 } from 'lucide-react'
import { useTranslation } from '../i18n'
import { handoff } from './copy'
import { Heading } from './Heading'

function Pick() {
  return (
    <g transform="rotate(-4 176 114)">
      <rect x="48" y="26" width="264" height="159" rx="9" fill="#303144" />
      <rect x="60" y="39" width="240" height="135" rx="3" fill="var(--paper)" strokeWidth="2" />
      <path d="M31 185h298l-12 13H43Z" fill="#d3dcf4" />
      <rect x="73" y="51" width="102" height="112" rx="4" fill="var(--yellow)" />
      <rect x="185" y="51" width="102" height="112" rx="4" fill="#acfbff" strokeWidth="2" />
      <image href="/media/pip.webp" x="83" y="53" width="82" height="87" />
      <image href="/media/echo.webp" x="195" y="53" width="82" height="87" />
      <text x="124" y="155">
        Pip
      </text>
      <text x="236" y="155">
        Echo
      </text>
      <MousePointer2 x="135" y="121" size={56} strokeWidth={1.7} fill="white" />
      <circle cx="69" cy="56" r="30" fill="var(--orange)" />
      <Link2 x="48" y="35" size={42} strokeWidth={3} transform="rotate(-38 69 56)" />
      <path d="M319 44l14-12m-10 24 19-4m-21 17 18 5" strokeWidth="6" />
    </g>
  )
}

function Approve() {
  const tr = useTranslation()
  return (
    <>
      <g transform="rotate(-7 135 112)">
        <rect x="67" y="13" width="133" height="194" rx="17" fill="#202238" />
        <rect x="75" y="22" width="117" height="176" rx="10" fill="var(--paper)" strokeWidth="2" />
        <path d="M119 30h29" />
        <image href="/media/pip.webp" x="78" y="33" width="110" height="106" />
        <text x="133" y="151" fontSize="15">
          Pip #A4C91F
        </text>
        <rect x="81" y="159" width="105" height="30" rx="6" fill="var(--cyan)" strokeWidth="2.5" />
        <Eye x="88" y="164" size={20} />
        <text x="146" y="179" fontSize="14">
          {tr('View only')}
        </text>
      </g>
      <g transform="translate(14 0) rotate(6 252 105)">
        <path
          d="M199 54h106a14 14 0 0 1 14 14v68a14 14 0 0 1-14 14h-67l-28 20 4-20h-15a14 14 0 0 1-14-14V68a14 14 0 0 1 14-14Z"
          fill="white"
        />
        <circle cx="252" cy="90" r="24" fill="var(--yellow)" />
        <Check x="236" y="74" size={32} strokeWidth={4} />
        <text x="252" y="136" fontSize="17">
          {tr('Approved')}
        </text>
        <path d="M287 38l5-17m10 21 11-12m3 20 15-6" strokeWidth="6" />
      </g>
    </>
  )
}

function Pass() {
  const tr = useTranslation()
  return (
    <>
      <g transform="rotate(-5 94 118)">
        <rect x="26" y="53" width="133" height="110" rx="7" fill="#25253c" />
        <rect x="35" y="62" width="115" height="92" fill="#fff9e7" strokeWidth="2" />
        <image href="/media/pip.webp" x="55" y="65" width="76" height="85" />
        <path d="M13 164h159l-10 10H23Z" fill="#b5c4e4" />
        <rect x="17" y="154" width="152" height="36" rx="3" fill="white" strokeWidth="3" />
        <Eye x="26" y="161" size={22} />
        <text x="104" y="177" fontSize="14">
          {tr('You · Viewing')}
        </text>
      </g>
      <g transform="rotate(6 269 114)">
        <rect x="214" y="20" width="111" height="175" rx="14" fill="#222238" />
        <rect x="222" y="30" width="95" height="155" rx="6" fill="var(--yellow)" strokeWidth="2" />
        <path d="M258 39h23" />
        <image href="/media/pip.webp" x="221" y="45" width="98" height="104" />
        <rect x="190" y="154" width="160" height="36" rx="3" fill="var(--cyan)" strokeWidth="3" />
        <Gamepad2 x="197" y="159" size={26} />
        <text x="283" y="177" fontSize="14">
          {tr('Friend · Driving')}
        </text>
      </g>
      <path d="M121 81Q165 46 205 59l-3-22 46 41-51 27 6-21q-42-16-82-3Z" fill="var(--orange)" />
      <path d="M150 39l-8-13m23 8V16m15 19 7-13" strokeWidth="5" />
    </>
  )
}

const panels = [
  [Pick, 'You select Pip on your computer. Echo stays private.'],
  [
    Approve,
    'Your friend checks Pip’s short ID and requests access. Once approved, they can view only Pip.',
  ],
  [Pass, 'You stop driving. Your friend takes control of Pip while you watch.'],
] as const

export function Share() {
  const tr = useTranslation()
  return (
    <section id="share" className="section share paper">
      <div className="wrap">
        <Heading number="02" label="Play together" title="Your turn." accent="Then theirs." />
        <div className="share-lead">
          <p className="intro">
            {tr(
              'Your friend doesn’t need a robot. Invite them to try Pip, then take turns at the controls. Echo stays on your farm.',
            )}
          </p>
          <span className="stamp">{tr('Simulated handoff')}</span>
        </div>
        <ol className="panels">
          {handoff.map(([title, text], i) => {
            const [Illustration, alt] = panels[i]
            return (
              <li key={title}>
                <div className="comic">
                  <svg
                    viewBox="0 0 360 220"
                    role="img"
                    aria-label={tr(alt)}
                    fill="none"
                    stroke="var(--ink)"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <ellipse cx="180" cy="194" rx="135" ry="12" fill="#100f3344" stroke="none" />
                    <Illustration />
                  </svg>
                </div>
                <h3>
                  <span>{i + 1}</span>
                  {tr(title)}
                </h3>
                <p>{tr(text)}</p>
              </li>
            )
          })}
        </ol>
        <div className="share-actions">
          <div>
            <strong>{tr('One duck per invite. One driver at a time.')}</strong>
            <p>{tr('Pip → Device settings → Connect another device')}</p>
            <small>{tr('Open the invite in a private window to try the guest view.')}</small>
          </div>
          <div>
            <Button asChild variant="primary">
              <a href="/app/demo">
                {tr('Open demo console')} <ArrowUpRight />
              </a>
            </Button>
            <div className="guide-links">
              <Button asChild variant="inline">
                <a href="/docs#pair">
                  {tr('How invites work')}
                  <ArrowUpRight />
                </a>
              </Button>
              <Button asChild variant="inline">
                <a href="#faq-4">
                  {tr('Sharing FAQ')}
                  <ArrowRight />
                </a>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
