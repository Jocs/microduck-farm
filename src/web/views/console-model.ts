import * as THREE from 'three'
import type { Skin } from '../../core/protocol'
import { rigLoader } from './load-rig'

const load = rigLoader('/media/duck-console.glb')
const missing = new THREE.Color(0x686978)
const shells = { pip: 0xfff3df, echo: 0x59d4ef, dot: 0xc3a3ff }

export async function consoleModel() {
  const rig = await load()
  const surfaces = rig.meshes.map((mesh) => {
    let node: THREE.Object3D | null = mesh
    while (node && !/^[JS]\d+$/.test(node.name)) node = node.parent
    const source = mesh.material as THREE.MeshStandardMaterial
    const material = source.clone()
    mesh.material = material
    return { id: node ? Number(node.name.slice(1)) : 0, material, source }
  })
  function paint(skin: Skin, focus: number, unavailable: Set<number>) {
    for (const { id, source, material } of surfaces) {
      material.color.set(source.name === 'Shell' ? shells[skin] : source.color)
      material.emissive.copy(source.emissive)
      if (unavailable.has(id)) material.color.lerp(missing, 0.65)
      if (id && id === focus) material.emissive.set(0xc45005)
    }
  }
  return {
    ...rig,
    paint,
    dispose: () => {
      for (const { material } of surfaces) material.dispose()
    },
  }
}

export function lightRig(scene: THREE.Scene) {
  const key = new THREE.DirectionalLight(0xfff4e4, 2.25)
  key.position.set(-3, 5, 4)
  const rim = new THREE.DirectionalLight(0xb2e2ff, 2.65)
  rim.position.set(3, 2, -3)
  scene.add(key, rim, new THREE.HemisphereLight(0xe9efff, 0xbbad9d, 1.55))
}
