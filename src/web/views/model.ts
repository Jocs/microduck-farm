import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { Skin } from '../../core/protocol'
import { bindRig } from './kinematics'

let shared: Promise<THREE.Group> | undefined
function load() {
  if (!shared) {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    shared = loader
      .loadAsync('/media/duck-v377.glb')
      .then((r) => r.scene)
      .catch((e) => {
        shared = undefined
        throw e
      })
  }
  return shared
}

// View-space studio lighting with a two-tone shadow, cool bounce and hot rim.
// The same paint, highlights and silhouette are used on the stage and in telemetry.
const vertexShader = /* glsl */ `

varying vec3 vN;
varying vec3 vEye;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  vN = normalMatrix * normal;
  vEye = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`
const fragmentShader = /* glsl */ `
varying vec3 vN;
varying vec3 vEye;
uniform vec3 paint;
uniform vec3 signal;
uniform float metal;
uniform float gloss;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(vEye);
  vec3 key = normalize(vec3(-.57, .88, .6));
  float k = dot(n, key);
  float sky = n.y * .5 + .5;
  float ndv = clamp(dot(v,n), 0., 1.);
  float shade = .14 + .29*sky + .32*smoothstep(-.21,.05,k) + .42*max(0.,k);
  vec3 fill = mix(vec3(.76,.74,1.),vec3(1.07,1.,.97),smoothstep(-.18,.28,k));
  vec3 color = paint * shade * fill;
  vec3 R = reflect(-v,n);
  float strip = smoothstep(.955,.968, dot(R,normalize(vec3(-.62,.78,-.14))));
  float shine = pow(max(0.,dot(R,key)),34.);
  float edge = pow(1.-ndv,2.2);
  float cyan = smoothstep(.63,.82, dot(n,normalize(vec3(.9,.4,-.12))));
  float rim = smoothstep(.65,.84,dot(n,normalize(vec3(-.6,.7,-.3))));
  color += (metal*.44 + .38) * (strip*.54 + shine*.67)*gloss;
  // Let cool studio light skim the paint without bleaching the orange trim.
  color += vec3(.015,.76,1.) * (.065 + edge*.6) * cyan * (1. - .62*max(0., paint.r-paint.g));
  color += vec3(1.,.05,.36) * (rim * .28 + edge * sky * .24);
  color += vec3(.052,.064,.114) * metal * smoothstep(.025,.22,abs(R.y));
  // The front glass catches a thin, moving reflection of the cyan softbox.
  float glass = smoothstep(.75,.89,gloss) * (1. - metal);
  color += glass * vec3(.04,.28,.65) * pow(max(0.,dot(R,normalize(vec3(-.21,.51,.82)))),15.) * .55;
  color *= .38 + .62*smoothstep(.02,.16,ndv);
  gl_FragColor = vec4(color + signal,1.);
  #include <colorspace_fragment>
}
`
const inkVertex = /* glsl */ `
uniform float stroke;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  // Offset in view space to keep the nib round even on nonuniformly scaled parts.
  mv.xyz += normalize(normalMatrix * normal) * stroke;
  mv.z -= stroke;
  gl_Position = projectionMatrix * mv;
}
`
const palettes: Record<Skin, Record<string, number>> = {
  pip: { Shell: 0xfff3df, Standby: 0xffc31f },
  echo: { Shell: 0x56dcfa, Standby: 0xffec25, Sole: 0xb2f6ff, Pulse: 0xff4da3 },
  dot: {
    Shell: 0xc0a0ff,
    Standby: 0x22fafa,
    Sole: 0x90bfff,
    Pulse: 0xff78cc,
    Bill: 0xffc21c,
    Heel: 0xf48d0d,
    'Camera bezel': 0xffdf61,
  },
}

export async function model(stroke = 0.0075) {
  const rig = bindRig((await load()).clone(true))
  const outline = new THREE.ShaderMaterial({
    vertexShader: inkVertex,
    fragmentShader: 'void main(){gl_FragColor=vec4(.033,.026,.075,1.);}',
    side: THREE.BackSide,
    uniforms: { stroke: { value: stroke } },
  })
  const surfaces: { source: THREE.MeshStandardMaterial; material: THREE.ShaderMaterial; id: number }[] =
    []
  for (const o of rig.meshes) {
    let node: THREE.Object3D | null = o
    while (node && !/^[JS]\d+$/.test(node.name)) node = node.parent
    const id = node ? Number(node.name.slice(1)) : 0
    const source = o.material as THREE.MeshStandardMaterial
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        paint: { value: source.color.clone() },
        signal: { value: source.emissive.clone() },
        metal: { value: ['Optics', 'Aperture', 'Coating'].includes(source.name) ? 0 : source.metalness },
        gloss: { value: 1 - source.roughness },
      },
    })
    surfaces.push({ source, material, id })
    o.material = material
    if (stroke && ['Shell', 'Bill', 'Housing', 'Camera bezel', 'Sole'].includes(source.name)) {
      o.add(new THREE.Mesh(o.geometry, outline))
    }
  }
  function paint(skin: Skin, focus = 0, unavailable = new Set<number>()) {
    const colors = palettes[skin]
    for (const { source, material, id } of surfaces) {
      const color: THREE.Color = material.uniforms.paint.value
      const signal: THREE.Color = material.uniforms.signal.value
      color.set(colors[source.name] ?? source.color)
      signal.copy(source.emissive)
      if (source.name === 'Standby' || source.name === 'Pulse') signal.copy(color).multiplyScalar(0.84)
      if (unavailable.has(id)) {
        color.set(0x656271)
        signal.set(0)
      } else if (id && focus === id) signal.set(0xb74c07)
    }
  }
  paint('pip')
  return {
    ...rig,
    paint,
    dispose() {
      for (const { material } of surfaces) material.dispose()
      outline.dispose()
    },
  }
}
export type Model = Awaited<ReturnType<typeof model>>
