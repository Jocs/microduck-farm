import { Button } from '@/components/ui/Button'
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Cpu,
  Gamepad2,
  MailOpen,
  MonitorSmartphone,
  Users,
} from 'lucide-react'
import { useTranslation } from '../i18n'
import { paths, upstream } from './copy'
import { Heading } from './Heading'

function Upstream() {
  return (
    <div className="upstream">
      {upstream.map(([name, href]) => (
        <a href={href} key={href} target="_blank" rel="noopener noreferrer">
          {name} <ArrowUpRight size={16} />
        </a>
      ))}
    </div>
  )
}

function Compatibility() {
  const tr = useTranslation()
  return (
    <div id="compatibility">
      <h3>{tr('Compatibility & availability')}</h3>
      <dl>
        <div>
          <dt>
            <CheckCircle2 />
            {tr('Available now')}
          </dt>
          <dd>
            {tr('Try the browser demo, the full demo console, simulated pairing and control handoffs.')}
          </dd>
        </div>
        <div>
          <dt>
            <Cpu />
            {tr('Hardware testing pending')}
          </dt>
          <dd>
            <p>
              {tr(
                'Our first target is a calibrated kissqy R3 with a Radxa ZERO 3W, 15 Feetech HD1910 servos, standard feet, V377 and control.141. Other builds and original Pollen Robotics units are unverified.',
              )}
            </p>
            <Button asChild variant="inline">
              <a href="#faq-9">
                {tr('Will Microduck Farm work with my robot?')}
                <ArrowRight />
              </a>
            </Button>
          </dd>
        </div>
        <div>
          <dt>
            <MonitorSmartphone />
            {tr('Desktop & mobile')}
          </dt>
          <dd>
            {tr(
              'You can build from source locally. Public installers aren’t available yet. First setup requires a native app. Use the web to accept invitations and visit paired ducks.',
            )}
          </dd>
        </div>
        <div>
          <dt>
            <Users />
            {tr('Independent project')}
          </dt>
          <dd>
            <p>{tr('Microduck Farm is an independent community project.')}</p>
            <Upstream />
          </dd>
        </div>
      </dl>
    </div>
  )
}

const icons = [Gamepad2, MailOpen, Bot]
export function Start() {
  const tr = useTranslation()
  return (
    <section className="section start" id="start">
      <div className="wrap">
        <Heading number="05" label="Get started" title="How would you" accent="like to start?" />
        <ul className="paths">
          {paths.map(({ title, text, links }, i) => {
            const Icon = icons[i]
            return (
              <li key={title}>
                <Icon aria-hidden="true" />
                <h3>{tr(title)}</h3>
                <p>{tr(text)}</p>
                <div>
                  {links.map(([label, href], j) => (
                    <Button asChild variant={j ? 'inline' : 'default'} key={href}>
                      <a href={href}>
                        {tr(label)}
                        {j ? <ArrowUpRight /> : <ArrowRight />}
                      </a>
                    </Button>
                  ))}
                </div>
              </li>
            )
          })}
        </ul>
        <p className="invite-tip">
          <MailOpen size={18} />
          {tr(
            'For a demo invite, open the private link in a separate browser or private window. Enter only real duck codes on the regular Add a duck page.',
          )}
        </p>
        <Compatibility />
      </div>
    </section>
  )
}
