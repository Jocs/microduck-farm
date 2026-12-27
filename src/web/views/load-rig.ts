import type { Group } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { bindRig } from './kinematics'

// Cache decoded geometry. Each view owns its transforms and materials.
export function rigLoader(path: string) {
  let shared: Promise<Group> | undefined
  return async () => {
    shared ??= new GLTFLoader()
      .setMeshoptDecoder(MeshoptDecoder)
      .loadAsync(path)
      .then((r) => r.scene)
      .catch((error) => {
        shared = undefined
        throw error
      })
    return bindRig((await shared).clone(true))
  }
}
