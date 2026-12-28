import { Button } from '@/components/ui/Button'
import { useTranslation } from '../i18n'
import { useState } from 'react'
import { Goal, RotateCcw } from 'lucide-react'
import { goal } from '../../core/football'
import type { Farm } from '../farm'

// These are just starting marks. Foot choice, trajectory and scoring run in Device.
const marks = [
  ['Left', -2.44, 4.35],
  ['Center', 0, 5.9],
  ['Right', 1.48, 4.75],
] as const
export function Spot({ index, select }: { index: number; select: (n: number) => void }) {
  const tr = useTranslation()
  return (
    <fieldset className="kick-spot">
      <legend>{tr('Ball position')}</legend>
      {marks.map(([name], i) => (
        <button type="button" key={name} onClick={() => select(i)} aria-pressed={index === i}>
          {tr(name)}
        </button>
      ))}
    </fieldset>
  )
}
export function spot(index: number) {
  const [, x, y] = marks[index]
  return { x, y }
}

export function Pitch({ farm }: { farm: Farm }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const shot = d.soccer
  const [index, select] = useState(shot?.spot.x === 0 ? 2 : shot && shot.spot.x < 0 ? 1 : 0)
  if (!shot) return null
  const { pose: p, ball } = d
  const done = shot.step === 'goal' || shot.step === 'miss'
  const x = (v: number) => 70 + v * 11
  const y = (v: number) => 123 - v * 11
  const line = y(goal.z)
  const w = goal.halfWidth * 11
  const started = shot.step === 'flight' || done
  return (
    <div className="pitch" data-shot={shot.step}>
      <svg viewBox="0 0 140 138" role="img" aria-label={tr('Overhead view ·') + ' ' + tr(d.phase)}>
        <rect width="140" height="138" fill="#126655" rx="6" />
        <path d="M0 28h140M0 58h140M0 88h140M0 118h140" stroke="#167862" strokeWidth="15" />
        <g fill="none" strokeWidth="1.2" stroke="#defff2">
          <rect x="6" y={line} width="128" height="120" rx="1" />
          <rect x={70 - w} y="4" width={w * 2} height={line - 4} stroke="#ffe259" strokeWidth="2.2" />
          <path d="M34 13v29h72V13M6 112h128" />
          <circle cx="70" cy="112" r="15" />
        </g>
        {started && (
          <path
            d={'M' + x(shot.spot.x) + ' ' + y(shot.spot.z) + 'L' + x(ball.x) + ' ' + y(ball.z)}
            stroke="#fff247"
            strokeWidth="2"
            strokeDasharray="3 2"
          />
        )}
        <g
          transform={'translate(' + x(p.x) + ' ' + y(p.z) + ') rotate(' + p.heading + ')'}
          fill="#ffda39"
          stroke="#121221"
          strokeWidth="1.5"
        >
          <path d="M-6 -3L0 -12 6 -3Z" />
          <circle r="6" />
        </g>
        <g transform={'translate(' + x(ball.x) + ' ' + y(ball.z) + ')'}>
          <circle r={goal.radius * 11} fill="white" stroke="#090913" strokeWidth="1.5" />
          <circle r="1.7" fill="#0c0c1c" />
        </g>
      </svg>
      <div>
        <strong>
          <Goal size={19} />{' '}
          {tr(shot.goals === 1 ? '{goals} goal · Shot {round}' : '{goals} goals · Shot {round}', {
            goals: shot.goals,
            round: shot.round,
          })}
        </strong>
        <p>{tr('Using the {foot} foot', { foot: tr(shot.foot) })}</p>
        {done && farm.owns ? (
          <div className="shoot-again">
            <Spot index={index} select={select} />
            <Button
              variant="primary"
              size="sm"
              onClick={async () => {
                const result = await farm.send('mode', { value: 'Replay', confirm: true, ...spot(index) })
                if (result.stage === 'executed') select((index + 1) % marks.length)
              }}
            >
              <RotateCcw />
              {tr('Next shot')}
            </Button>
          </div>
        ) : (
          <p>{tr('Yellow marks the duck. Watch the ball and the goal line.')}</p>
        )}
      </div>
    </div>
  )
}
