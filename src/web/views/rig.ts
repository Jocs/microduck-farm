import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { model } from './model'
import { observeVisibility } from './visibility'
import { DEG } from '../../core/geometry'
import type { Duck } from '../../core/protocol'

export type PoseRenderer = {
  feed: (d: Duck, focus: number) => void
  reset: () => void
  zoom: (k: number) => void
  close: () => void
}
export async function build(canvas: HTMLCanvasElement, fallback: () => void): Promise<PoseRenderer> {
  if (!canvas.isConnected) throw new Error('Detached')
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' })
  if (!gl) throw new Error('WebGL unavailable')
  const duck = await model()
  const { root: rig, joints, torso } = duck
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8))
  const scene = new THREE.Scene()
  scene.add(rig)
  const floor = new THREE.GridHelper(6.4, 24, 0x556373, 0x424354)
  floor.position.y = -0.01
  floor.material.transparent = true
  floor.material.opacity = 0.54
  const orbit = new THREE.Mesh(
    new THREE.RingGeometry(1.05, 1.063, 80),
    new THREE.MeshBasicMaterial({
      color: 0xffd23f,
      transparent: true,
      opacity: 0.67,
      side: THREE.DoubleSide,
    }),
  )
  orbit.rotation.x = -Math.PI / 2
  orbit.position.y = 0.005
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.79, 48),
    new THREE.MeshBasicMaterial({ color: 0x080810, transparent: true, opacity: 0.62 }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.004
  scene.add(floor, orbit, shadow)
  const camera = new THREE.PerspectiveCamera(28, 1, 0.03, 60)
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.enableDamping = false
  controls.minDistance = 3.2
  controls.maxDistance = 10.5
  controls.maxPolarAngle = Math.PI * 0.58
  let visible = true,
    closed = false,
    dirty = true,
    frame = 0,
    w = 0,
    h = 0
  const request = () => {
    dirty = true
    if (visible && !closed && !frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!closed && visible && dirty && w && h) {
          renderer.render(scene, camera)
          dirty = false
        }
      })
  }
  const reset = () => {
    controls.target.set(0, 1.21, 0)
    camera.position.set(3, 2.58, 5.55)
    controls.update()
    request()
  }
  const zoom = (k: number) => {
    camera.position.sub(controls.target).multiplyScalar(k).add(controls.target)
    controls.update()
    request()
  }
  const size = () => {
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    camera.aspect = w / h
    camera.fov = Math.max(28, Math.min(48, 17 / camera.aspect))
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    request()
  }
  controls.addEventListener('change', request)
  const obs = new ResizeObserver(size)
  obs.observe(canvas)
  const intersection = observeVisibility(canvas, (seen) => {
    visible = seen
    if (visible) request()
  })
  const locator = new THREE.Mesh(
    new THREE.SphereGeometry(0.171, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0xffd23f,
      transparent: true,
      opacity: 0.8,
      wireframe: true,
      depthTest: false,
    }),
  )
  locator.renderOrder = 4
  locator.visible = false
  scene.add(locator)
  const atRest = torso.position.y
  let palette = ''
  const feed = (d: Duck, focus: number) => {
    if (closed) return
    const unavailable = new Set(d.joints.filter((j) => j.actual === null).map((j) => j.id))
    const key = d.skin + focus + [...unavailable].join(',')
    if (key !== palette) {
      palette = key
      duck.paint(d.skin, focus, unavailable)
    }
    const radians = d.joints.map((j) => (j.actual ?? 0) * DEG)
    rig.rotation.y = -d.pose.heading * DEG
    torso.rotation.set(d.pose.lean * DEG, 0, -d.pose.roll * DEG)
    torso.position.y = atRest - Math.max(0, (radians[3] + radians[8]) * 0.11)
    for (const k of [0, 5]) {
      joints[k].rotation.y = radians[k]
      joints[k + 1].rotation.z = radians[k + 1]
      joints[k + 2].rotation.x = -radians[k + 2] - torso.rotation.x
      joints[k + 3].rotation.x = radians[k + 3]
      joints[k + 4].rotation.x = radians[k + 4]
    }
    joints[10].rotation.y = -radians[10]
    joints[11].rotation.x = -radians[11]
    joints[12].rotation.x = -radians[12]
    joints[13].rotation.z = -radians[13]
    joints[14].rotation.x = radians[14]
    const bone = rig.getObjectByName('J' + focus)
    locator.visible = !!bone
    if (bone) bone.getWorldPosition(locator.position)
    request()
  }
  const lost = (e: Event) => {
    e.preventDefault()
    fallback()
  }
  canvas.addEventListener('webglcontextlost', lost)
  size()
  reset()
  return {
    feed,
    reset,
    zoom,
    close: () => {
      closed = true
      cancelAnimationFrame(frame)
      obs.disconnect()
      intersection.disconnect()
      canvas.removeEventListener('webglcontextlost', lost)
      controls.dispose()
      for (const item of [locator, orbit, floor, shadow]) {
        item.geometry.dispose()
        item.material.dispose()
      }
      duck.dispose()
      renderer.dispose()
    },
  }
}
