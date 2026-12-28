import { Button } from '@/components/ui/Button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Gamepad2, Music2, Volume2, VolumeX } from 'lucide-react'
import { beatMs, loopBeats, noteAt } from '../../core/score'
import { useTranslation } from '../i18n'
import { games } from './copy'
import { Heading } from './Heading'

function DuetPreview() {
  const tr = useTranslation()
  const audio = useRef<AudioContext | null>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const stop = useCallback(() => {
    const context = audio.current
    audio.current = null
    if (context && context.state !== 'closed') void context.close()
    setPlaying(false)
  }, [])
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', stop)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [stop])
  async function toggle() {
    if (audio.current) return stop()
    setFailed(false)
    let context: AudioContext | null = null
    try {
      context = new AudioContext()
      audio.current = context
      setPlaying(true)
      await context.resume()
      if (audio.current !== context) return
      const start = context.currentTime
      for (let beat = 0; beat < loopBeats; beat++) {
        const time = start + (beat * beatMs) / 1000
        for (const part of [1, 2]) {
          const note = noteAt(part, beat)
          if (!note) continue
          const voice = context.createOscillator()
          const volume = context.createGain()
          voice.type = part === 1 ? 'sine' : 'triangle'
          voice.frequency.value = 440 * 2 ** ((note - 69) / 12)
          volume.gain.setValueAtTime(0, time)
          volume.gain.linearRampToValueAtTime(0.075, time + 0.015)
          volume.gain.exponentialRampToValueAtTime(0.0001, time + 0.31)
          voice.connect(volume).connect(context.destination)
          voice.start(time)
          voice.stop(time + 0.34)
        }
      }
      // The console loops. Here, a single phrase ends on its own.
      const end = window.setTimeout(() => {
        if (audio.current === context) stop()
      }, loopBeats * beatMs)
      context.onstatechange = () => {
        if (context?.state === 'closed') clearTimeout(end)
      }
    } catch {
      if (audio.current !== context) return
      stop()
      setFailed(true)
    }
  }
  return (
    <>
      <Button type="button" onClick={toggle}>
        {playing ? <VolumeX /> : <Volume2 />}
        {tr(playing ? 'Stop listening' : 'Listen to the duet')}
      </Button>
      {failed && <p role="alert">{tr('Audio unavailable. Check playback permissions and try again.')}</p>}
    </>
  )
}

export function Games() {
  const tr = useTranslation()
  const [[duet, title, text, alt], ...solo] = games
  return (
    <section id="play" className="section games paper">
      <div className="wrap">
        <Heading number="04" label="Simulated games" title="What can your ducks" accent="do together?" />
        <article className="duet">
          <img
            src={'/media/' + duet + '-art.webp'}
            width="800"
            height="720"
            loading="lazy"
            alt={tr(alt)}
          />
          <div>
            <h3>
              {tr(title)} <Music2 aria-hidden="true" />
            </h3>
            <p>{tr(text)}</p>
            <div className="duet-actions">
              <Button asChild variant="yellow" className="mission chorus">
                <a href={'/app/demo?panel=' + duet}>
                  <Gamepad2 /> {tr('Play duet')} <ArrowUpRight />
                </a>
              </Button>
              <DuetPreview />
            </div>
          </div>
        </article>
        <div className="play-strip">
          {solo.map(([id, name, description, image]) => (
            <a key={id} className={'mission ' + id} href={'/app/demo?panel=' + id}>
              <figure>
                <img
                  src={'/media/' + id + '-art.webp'}
                  width="800"
                  height="720"
                  loading="lazy"
                  alt={tr(image)}
                />
                <span>
                  <Gamepad2 /> {tr('Play')} <ArrowUpRight />
                </span>
              </figure>
              <h3>{tr(name)}</h3>
              <p>{tr(description)}</p>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
