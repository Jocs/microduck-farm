import { Box, Camera, CameraOff, LockKeyhole, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { readMotion } from '../../../core/protocol'
import type { Farm } from '../../farm'
import { useTranslation } from '../../i18n'
import { CameraView, Pose } from '../../views/Media'
import type { Switch } from '../Cockpit'
import { Readings } from '../Health'
import { ControlAccess, motionLabels } from '../MotionReadback'

// A view-only invitation never mounts the drive hook, gamepad, claim or stop controls.
export function ReadOnly({ farm, open }: { farm: Farm; open: Switch }) {
  const tr = useTranslation()
  const d = farm.activeDuck
  const [video, choose] = useState(false)
  const id = d.id
  const age = farm.age()
  const labels = motionLabels(readMotion(d, age))
  const watching = farm.viewingCamera(id)
  const angle = farm.cameraRotation
  useEffect(
    () => () => {
      if (farm.viewingCamera(id)) farm.camera(false, id)
    },
    [farm, id],
  )
  return (
    <div className="ios-columns ios-readonly hardware">
      <div>
        <div className="ios-segment">
          <button
            aria-pressed={!video}
            onClick={() => {
              if (watching) farm.camera(false, id)
              choose(false)
            }}
          >
            <Box />
            {tr('3D pose')}
          </button>
          <button aria-pressed={video} onClick={() => choose(true)}>
            <Camera />
            {tr('Video')}
          </button>
        </div>
        {video ? <CameraView farm={farm} d={d} /> : <Pose d={d} summaryAge={age} />}
        {video && watching && (
          <div className="row between">
            <button className="ios-text" onClick={() => farm.camera(false, id)}>
              <CameraOff />
              {tr('Close video')}
            </button>
            {d.camera && (
              <button
                className="ios-text"
                aria-label={tr('Rotate video 90° clockwise (current angle {angle}°)', { angle })}
                onClick={() => farm.rotateVideo()}
              >
                <RotateCw />
                {tr('Rotate')} {angle}°
              </button>
            )}
          </div>
        )}
      </div>
      <div>
        <div className="ios-lock">
          <LockKeyhole />
          <div>
            <strong>{tr('Hardware · read only')}</strong>
            <p>
              {tr(
                'To control this duck, choose Add duck and pair with a code.',
              )}
            </p>
          </div>
        </div>
        <ControlAccess farm={farm} upgrade={open} actionsOnly />
        <div className="ios-group">
          <Readings
            entries={[
              ['Console input', labels.input],
              ['Joystick mode', labels.mode],
              ['HOME position', labels.home],
              ['Walking policy', labels.policy],
              ['Physical gamepad', labels.gamepad],
              ['Connection', farm.info().route],
            ]}
          />
        </div>
      </div>
    </div>
  )
}
