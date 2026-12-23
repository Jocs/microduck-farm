/** Browser-side print pass. Render the exact shaders, camera and rest pose used at runtime. */
import * as THREE from 'three'
import frames from './stage.json'
import { frame } from '../src/web/site/stage'
import { model } from '../src/web/views/model'
import { DEG } from '../src/core/geometry'
import type { Skin } from '../src/core/protocol'

export async function portraits() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  const images: Record<string, string> = {}
  const scene = new THREE.Scene()
  const perspective = new THREE.PerspectiveCamera(28, 1, 0.03, 50)
  const duck = await model(0.012)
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
  const camera = new THREE.OrthographicCamera(-1.23, 1.23, 1.411, -1.411, 0.1, 50)
  camera.position.set(0, 2.85, 7.6)
  camera.lookAt(0, 1.22, 0)
  duck.root.position.set(0, 0, 0)
  function pose(skin: Skin, yaw: number, neck: number, pitch: number, tilt: number, jaw = 0) {
    duck.paint(skin)
    duck.root.rotation.y = yaw * DEG
    for (const j of duck.joints) j.rotation.set(0, 0, 0)
    duck.joints[10].rotation.y = neck * DEG
    duck.joints[12].rotation.x = pitch * DEG
    duck.joints[13].rotation.z = tilt * DEG
    duck.joints[14].rotation.x = jaw * DEG
  }
  const leg = (index: number, h: number, k: number, a: number) => {
    const j = index * 5
    duck.joints[j + 2].rotation.x = h * DEG
    duck.joints[j + 3].rotation.x = k * DEG
    duck.joints[j + 4].rotation.x = a * DEG
  }
  pose('pip', -39, 13, 3, 7)
  shoot('pip', 680, 780, camera)
  pose('echo', 44, -17, -2, -8)
  shoot('echo', 680, 780, camera)
  pose('dot', -22, 7, 6, -3)
  shoot('dot', 680, 780, camera)
  camera.position.set(0, 1.56, 7.6)
  camera.lookAt(0, 1.22, 0)
  pose('echo', 56, -17, -6, -6, 2)
  leg(0, 32, 17, -19)
  leg(1, -27, -12, 24)
  shoot('hike', 680, 780, camera)
  pose('pip', 57, -6, 7, 12, 5)
  leg(0, 17, 4, -11)
  leg(1, -57, -10, 9)
  shoot('shoot', 680, 780, camera)
  pose('pip', -54, 3, 17, -6, 2)
  leg(1, 24, 14, -8)
  leg(0, -27, -9, 14)
  shoot('track', 680, 780, camera)
  pose('pip', 34, -15, -7, -9, 10)
  leg(0, 11, 4, -2)
  shoot('singer', 680, 780, camera)
  pose('echo', -31, 7, -9, 9, 11)
  leg(1, 20, 11, -9)
  shoot('reply', 680, 780, camera)
  duck.dispose()
  renderer.dispose()
  return images
}
