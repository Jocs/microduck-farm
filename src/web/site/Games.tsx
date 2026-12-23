import { useTranslation } from '../i18n'
import { ArrowUpRight, Gamepad2 } from 'lucide-react'
import { games } from './copy'

export function Games() {
  const tr = useTranslation()
  return (
    <section id="play" className="section games paper">
      <div className="wrap">
        <span className="kicker">
          <span className="num">02</span> {tr('Simulated games')}
        </span>
        <h2>
          {tr('Pick a')} <span>{tr('mission.')}</span>
        </h2>
        <div className="play-strip">
          {games.map(([id, title, description, alt]) => (
            <a key={id} className={'mission ' + id} href={'/app/demo?panel=' + id}>
              <figure>
                <img
                  src={'/media/' + id + '-art.webp'}
                  width="800"
                  height="720"
                  loading="lazy"
                  alt={tr(alt)}
                />
                <span>
                  <Gamepad2 /> {tr('Play')} <ArrowUpRight />
                </span>
              </figure>
              <h3>{tr(title)}</h3>
              <p>{tr(description)}</p>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
