import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { consoleModel, lightRig } from './console-model'
import { observeVisibility } from './visibility'
import type { Duck } from '../../core/protocol'

export type PoseRenderer = {
  feed: (d: Duck, focus: number, summaryAge?: number) => void
  reset: () => void
  zoom: (k: number) => void
  close: () => void
}
export async function build(canvas: HTMLCanvasElement, fallback: () => void): Promise<PoseRenderer> {
  if (!canvas.isConnected) throw new Error('Detached')
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' })
  if (!gl) throw new Error('WebGL unavailable')
  const duck = await consoleModel()
  const { root: rig, links } = duck
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8))
  const scene = new THREE.Scene()
  lightRig(scene)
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
    new THREE.PlaneGeometry(2.35, 1.42),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 pos; void main(){ pos = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader:
        'varying vec2 pos; void main(){ gl_FragColor=vec4(.018,.018,.04,.78*(1.-smoothstep(.06,.5,length(pos)))); }',
    }),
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
    fallen = false,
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
    controls.target.set(0, 1.34, 0.04)
    camera.position.set(3.32, 2.67, 5.88)
    controls.update()
    request()
  }
  const zoom = (k: number) => {
    camera.position.sub(controls.target).multiplyScalar(k).add(controls.target)
    controls.update()
    request()
  }
  const frameView = () => {
    camera.fov = Math.max(28, Math.min(62, (fallen ? 32 : 19) / camera.aspect))
    camera.updateProjectionMatrix()
  }
  const size = () => {
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    camera.aspect = w / h
    frameView()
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
  // The ring sits in the plane of movement. The short shaft remains visible
  // edge-on. The welded mouth gets a point on its housing only.
  const locator = new THREE.Group()
  // A dark edge keeps the marker readable against both lit shells and dark motors.
  function marker(color: number, edge: number, order: number) {
    const material = new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false })
    const radius = 0.011 + edge
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, radius, 8, 48), material)
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.4 + 2 * edge, 10), material)
    const center = new THREE.Mesh(new THREE.SphereGeometry(0.036 + edge, 12, 8), material)
    shaft.rotation.x = Math.PI / 2
    for (const mesh of [ring, shaft, center]) {
      mesh.renderOrder = order
      locator.add(mesh)
    }
    return { ring, shaft, center, material }
  }
  const markers = [marker(0x191526, 0.009, 0), marker(0xffdf44, 0, 1)]
  locator.renderOrder = 4
  locator.visible = false
  scene.add(locator)
  const forward = new THREE.Vector3(0, 0, 1)
  const orientation = new THREE.Quaternion()
  let palette = ''
  const feed = (d: Duck, focus: number, summaryAge?: number) => {
    if (closed) return
    if (d.fall !== fallen) {
      fallen = d.fall
      frameView()
    }
    const unavailable = duck.feedback(d, summaryAge)
    const shift = d.simulated ? d.pose.shift : undefined
    shadow.position.set(shift?.left ?? 0, 0.004, (shift?.forward ?? 0) * 0.8)
    shadow.position.applyQuaternion(rig.quaternion)
    shadow.rotation.z = rig.rotation.y
    const key = [d.skin, focus, ...unavailable].join(',')
    if (key !== palette) {
      palette = key
      duck.paint(d.skin, focus, unavailable)
    }
    const link = links.find((item) => item.id === focus)
    locator.visible = !!link
    if (link) {
      link.node.getWorldPosition(locator.position)
      for (const { ring, shaft } of markers) ring.visible = shaft.visible = !!link.axis
      if (link.axis) {
        link.node.getWorldQuaternion(locator.quaternion)
        locator.quaternion.multiply(orientation.setFromUnitVectors(forward, link.axis))
      }
    }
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
      for (const { ring, shaft, center, material } of markers) {
        for (const item of [ring, shaft, center]) item.geometry.dispose()
        material.dispose()
      }
      for (const item of [orbit, floor, shadow]) {
        item.geometry.dispose()
        item.material.dispose()
      }
      duck.dispose()
      renderer.dispose()
    },
  }
}
