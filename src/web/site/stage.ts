import * as THREE from 'three'
import frames from '../../../art/stage.json'
import { DEG } from '../../core/geometry'
import { model, type Model } from '../views/model'
import { observeVisibility } from '../views/visibility'

const zero = { yaw: -32, pitch: 4, roll: 7, neck: 0, bill: 0 }
type Pose = typeof zero
// Model uses Y up, the Blender set uses Z up. Both use the 36 mm sensor width.
function world([x, y, z]: number[]) {
  return new THREE.Vector3(x, z, -y)
}
export function frame(camera: THREE.PerspectiveCamera, duck: Model, small: boolean) {
  const f = small ? frames.small : frames.wide
  camera.fov = (2 * Math.atan((18 * f.height) / (f.lens * f.width))) / DEG
  camera.position.copy(world(f.eye))
  camera.lookAt(world(f.aim))
  camera.setViewOffset(f.width, f.height, f.left, 0, f.crop, f.height)
  duck.root.position.copy(world(f.duck))
  duck.root.rotation.y = -41 * DEG
  pose(duck, zero)
}

function pose({ joints }: Model, p: Pose) {
  joints[10].rotation.y = (41 + p.yaw) * DEG
  joints[11].rotation.x = p.neck * DEG
  joints[12].rotation.x = (p.pitch - p.neck) * DEG
  joints[13].rotation.z = p.roll * DEG
  joints[14].rotation.x = p.bill * DEG
}

export async function follow(canvas: HTMLCanvasElement, stage: HTMLElement, signal: AbortSignal) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' })
  if (!gl) return
  const duck = await model(0.012)
  if (signal.aborted) {
    duck.dispose()
    return
  }
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  const scene = new THREE.Scene()
  scene.add(duck.root)
  const camera = new THREE.PerspectiveCamera(28, 1, 0.03, 50)
  const small = matchMedia('(max-width: 720px)')
  const current = { ...zero }
  let raf = 0,
    last = 0,
    time = 0,
    active = false,
    tracking = false,
    touchEnd = 0,
    x = 0,
    y = 0
  let disposed = false
  function size() {
    if (disposed || !canvas.clientHeight) return
    const ratio = Math.min(2, window.devicePixelRatio, 1344 / canvas.clientHeight)
    renderer.setSize(
      Math.round(canvas.clientWidth * ratio),
      Math.round(canvas.clientHeight * ratio),
      false,
    )
    frame(camera, duck, small.matches)
    leave()
    Object.assign(current, zero)
    last = 0
  }
  function render(now: number) {
    if (!active || disposed) return
    raf = requestAnimationFrame(render)
    // 30 fps at rest. Reserve the faster refresh for following an input.
    if (now - last < (tracking ? 15 : 32)) return
    const dt = last ? Math.min(0.08, (now - last) * 0.001) : 0
    last = now
    time += dt
    if (touchEnd && now >= touchEnd) leave()
    const bob = Math.sin(time * 2.3)
    const peek = Math.sin(1.14 * time) * Math.sin(0.72 * time)
    const chirp = Math.max(0, Math.sin(time * 1.3) - 0.89) * Math.max(0, Math.sin(time * 13))
    const target = {
      yaw: tracking
        ? (small.matches ? -2 : -11) + (Math.atan(x * 3.8) / DEG) * 0.74
        : zero.yaw + peek * 14,
      pitch: tracking ? 4 + (Math.atan(y * 2.9) / DEG) * 0.48 : zero.pitch + bob * 2.5 - 3 * peek,
      roll: tracking ? 1 - x * 9 + bob : zero.roll + 4 * Math.sin(time * 1.8),
      neck: 3 * bob + (tracking ? y * 11 : peek * 5),
      bill: chirp * 95,
    }
    for (const k of Object.keys(target) as (keyof Pose)[]) {
      current[k] += (target[k] - current[k]) * (1 - Math.exp(-dt * (tracking ? 9 : 5)))
    }
    pose(duck, current)
    renderer.render(scene, camera)
    if (canvas.dataset.state !== 'ready') canvas.dataset.state = 'ready'
  }
  function sync() {
    cancelAnimationFrame(raf)
    last = 0
    if (disposed) return
    if (active && !document.hidden) raf = requestAnimationFrame(render)
    else leave()
  }
  function point(event: PointerEvent) {
    if (!active || !event.isPrimary) return
    const rect = canvas.getBoundingClientRect()
    const span = rect.height * (small.matches ? 0.58 : 0.78)
    if (!span) return
    x = THREE.MathUtils.clamp((event.clientX - rect.left - rect.width * 0.5) / span, -1.8, 1.6)
    y = THREE.MathUtils.clamp(
      (event.clientY - rect.top - rect.height * (small.matches ? 0.31 : 0.26)) / span,
      -0.55,
      0.81,
    )
    tracking = true
    touchEnd = event.pointerType === 'touch' ? performance.now() + 1550 : 0
  }
  function leave() {
    tracking = false
    touchEnd = 0
  }
  function exit(event: PointerEvent) {
    if (event.pointerType !== 'touch') leave()
  }
  const visible = observeVisibility(canvas, (seen) => {
    active = seen
    sync()
  })
  const resized = new ResizeObserver(size)
  resized.observe(canvas)
  const hero = stage.closest<HTMLElement>('.hero') || stage
  hero.addEventListener('pointermove', point, { passive: true })
  hero.addEventListener('pointerdown', point, { passive: true })
  hero.addEventListener('pointerleave', exit)
  hero.addEventListener('pointercancel', leave)
  small.addEventListener('change', size)
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('blur', leave)
  function close() {
    if (disposed) return
    disposed = true
    visible.disconnect()
    resized.disconnect()
    cancelAnimationFrame(raf)
    hero.removeEventListener('pointermove', point)
    hero.removeEventListener('pointerdown', point)
    hero.removeEventListener('pointerleave', exit)
    hero.removeEventListener('pointercancel', leave)
    small.removeEventListener('change', size)
    document.removeEventListener('visibilitychange', sync)
    window.removeEventListener('blur', leave)
    canvas.removeEventListener('webglcontextlost', close)
    signal.removeEventListener('abort', close)
    delete canvas.dataset.state
    duck.dispose()
    renderer.dispose()
  }
  canvas.addEventListener('webglcontextlost', close)
  signal.addEventListener('abort', close)
  size()
}
