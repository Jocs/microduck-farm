import { Cpu, Gamepad2, Pencil, RotateCcw, Trash2, Users, Wrench } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import { shortId } from '../../../core/protocol'
import type { Farm } from '../../farm'
import { useLanguage, useTranslation } from '../../i18n'
import { Dialog, Portrait } from '../../ui'
import type { Switch } from '../Cockpit'
import { Readings, videoPath } from '../Health'
import { Devices } from '../Pair'
import { Detail, DetailRow } from './Detail'

function Rename({ farm, close }: { farm: Farm; close: () => void }) {
  const tr = useTranslation()
  const p = farm.activeProfile
  const [name, edit] = useState(p.name)
  const [discard, confirm] = useState(false)
  const dismiss = () => {
    if (discard) confirm(false)
    else if (name !== p.name) confirm(true)
    else close()
  }
  return (
    <Dialog title={tr(discard ? 'Discard name changes?' : 'Local nickname')} close={dismiss}>
      {discard ? (
        <>
          <strong>
            {p.name} · #{shortId(p.id)}
          </strong>
          <Button variant="primary" onClick={() => confirm(false)}>
            {tr('Keep editing')}
          </Button>
          <Button variant="destructive" onClick={close}>
            {tr('Discard changes')}
          </Button>
        </>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            farm.rename(name)
            close()
          }}
        >
          <Label>
            {tr('Duck name')}
            <Input required maxLength={28} value={name} onChange={(e) => edit(e.target.value)} />
          </Label>
          <small>
            {tr('On this terminal')} · #{shortId(p.id)}
          </small>
          <Button variant="primary" disabled={!name.trim()}>
            {tr('Save name')}
          </Button>
        </form>
      )}
    </Dialog>
  )
}

export function DeviceSettings({ farm, open }: { farm: Farm; open: Switch }) {
  const tr = useTranslation()
  const language = useLanguage()
  const p = farm.activeProfile
  const d = farm.duck
  const [edit, rename] = useState(false)
  const role = tr(
    farm.localPilot() || p.level === 'operator'
      ? 'Paired controller'
      : p.level === 'guest'
        ? 'Guest'
        : 'Manager',
  )
  return (
    <div className="ios-columns ios-settings">
      <div>
        <div className="ios-profile">
          <span className={'ios-avatar skin-' + p.skin}>
            <Portrait skin={p.skin} />
          </span>
          <div>
            <h2>{p.name}</h2>
            <small>
              #{shortId(p.id)} · {role} ·{' '}
              {tr(farm.demo ? 'Simulated' : farm.localPilot() ? 'On-site · iOS' : 'Read only')}
            </small>
          </div>
        </div>
        <div className="ios-group">
          <DetailRow
            icon={<Pencil />}
            title={tr('Local nickname')}
            value={p.name}
            onClick={() => rename(true)}
          />
          {edit && <Rename farm={farm} close={() => rename(false)} />}
          <Detail
            icon={<Cpu />}
            title={tr('Hardware & versions')}
            value={farm.demo ? tr('Simulated') : d ? 'Bridge ' + d.bridge : tr('Unknown')}
          >
            <Readings
              entries={[
                ['Status', farm.info().state],
                ['Last seen', p.lastSeen ? new Date(p.lastSeen).toLocaleString(language) : '—'],
                ['Firmware', d?.firmware || '—'],
                ['Device app', d?.app || '—'],
                ['Bridge', d?.bridge || '—'],
                ['Policy', d?.model || 'Model unknown'],
                ['Control path', farm.info().route],
                ...(!farm.demo ? [['Video path', videoPath(farm, tr)] as [string, string]] : []),
                [
                  'Control',
                  farm.demo
                    ? 'Simulation only. No real movement.'
                    : farm.localPilot()
                      ? 'On-site · iOS'
                      : 'Hardware · read only',
                ],
              ]}
            />
            {d?.availability && <Readings entries={Object.entries(d.availability)} />}
            {!!d?.skills?.length && (
              <p>
                {tr('Reported skills ·')} {d.skills.map((v) => tr(v)).join(', ')}
              </p>
            )}
            {!farm.info().storagePaused && !farm.demo && !d?.online && (
              <Button onClick={() => farm.retry()}>{tr('Retry connection')}</Button>
            )}
          </Detail>
          <Detail
            icon={<Users />}
            title={tr(farm.demo ? 'Pairing & access' : 'Pair a device')}
            value={role}
          >
            <Devices farm={farm} />
          </Detail>
        </div>
      </div>
      <div>
        <h3>{tr('Device management')}</h3>
        <div className="ios-group">
          {farm.demo ? (
            <DetailRow icon={<RotateCcw />} title={tr('Reset demo')} onClick={() => open('reset')} />
          ) : (
            p.level === 'native' && (
              <DetailRow
                icon={<Wrench />}
                title={tr('Upgrade or manage Bridge')}
                onClick={() => open('install')}
              />
            )
          )}
          {d && (
            <DetailRow
              icon={<Gamepad2 />}
              title={tr('Gamepad guide')}
              onClick={() => open('controller')}
            />
          )}
          <DetailRow
            alert
            icon={<Trash2 />}
            title={tr('Remove from this device')}
            onClick={() => open('remove')}
          />
        </div>
        <p className="ios-note">
          {tr('Open App settings in the sidebar to change the language or read the privacy guide.')}
        </p>
      </div>
    </div>
  )
}
