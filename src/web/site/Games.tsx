import { ArrowUpRight, Gamepad2 } from 'lucide-react'
import { games } from './copy'

export function Games() {
  return (
    <section id="play" className="section games paper">
      <div className="wrap">
        <span className="kicker">
          <span className="num">02</span> Simulated games
        </span>
        <h2>
          Pick a <span>mission.</span>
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
                  alt={alt}
                />
                <span>
                  <Gamepad2 /> Play <ArrowUpRight />
                </span>
              </figure>
              <h3>{title}</h3>
              <p>{description}</p>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
