/** Browser-side print pass. Render the exact shaders, camera and rest pose used at runtime. */
import * as THREE from 'three'
import frames from './stage.json'
import { frame } from '../src/web/site/stage'
import { model } from '../src/web/views/model'
import { DEG } from '../src/core/geometry'
import { homeDegrees, type Skin } from '../src/core/protocol'

export async function portraits() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  const images: Record<string, string> = {}
  const scene = new THREE.Scene()
  const perspective = new THREE.PerspectiveCamera(28, 1, 0.03, 50)
  const duck = await model()
  scene.add(duck.root)
  const shoot = (key: string, w: number, h: number, camera: THREE.Camera) => {
    renderer.setSize(w, h, false)
    renderer.render(scene, camera)
    images[key] = renderer.domElement.toDataURL('image/png').split(',')[1]
  }
  for (const small of [false, true]) {
    const f = small ? frames.small : frames.wide
    frame(perspective, duck, small)
    shoot(small ? 'hero-mobile' : 'hero', f.crop, f.height, perspective)
  }
  const camera = new THREE.OrthographicCamera(-1.36, 1.36, 1.56, -1.56, 0.1, 50)
  camera.position.set(0, 2.85, 7.6)
  camera.lookAt(0, 1.34, 0)
  duck.root.position.set(0, 0, 0)
  function pose(skin: Skin, yaw: number, pan: number, pitch: number, tilt: number, legs = {}) {
    duck.paint(skin)
    duck.root.rotation.y = yaw * DEG
    duck.pose({ 32: pan, 31: homeDegrees[31] + pitch, 33: -tilt, ...legs })
  }
  function leg(id: 10 | 20, hip: number, knee: number, ankle: number) {
    const side = id === 10 ? 1 : -1
    return {
      [id + 2]: homeDegrees[id + 2] + side * hip,
      [id + 3]: homeDegrees[id + 3] - side * knee,
      [id + 4]: homeDegrees[id + 4] + side * ankle,
    }
  }
  pose('pip', -39, 13, 3, 7)
  shoot('pip', 680, 780, camera)
  pose('echo', 44, -17, -2, -8)
  shoot('echo', 680, 780, camera)
  pose('dot', -22, 7, 6, -3)
  shoot('dot', 680, 780, camera)
  camera.position.set(0, 1.68, 7.6)
  camera.lookAt(0, 1.34, 0)
  pose('echo', 56, -17, -6, -6, { ...leg(10, -28, 15, 13), ...leg(20, 24, -5, -12) })
  shoot('hike', 680, 780, camera)
  pose('pip', 57, -6, 7, 12, leg(20, 52, -3, -15))
  shoot('shoot', 680, 780, camera)
  pose('pip', -54, 3, 17, -6, { ...leg(20, -22, 12, 10), ...leg(10, 22, -6, -16) })
  shoot('track', 680, 780, camera)
  pose('pip', 34, -15, -7, -9, leg(10, -9, 16, -7))
  shoot('singer', 680, 780, camera)
  pose('echo', -31, 7, -9, 9, leg(20, -14, 23, -9))
  shoot('reply', 680, 780, camera)
  duck.dispose()
  renderer.dispose()
  return images
}
