import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import './style.css'

interface Tile {
  geometry: string
  texture: string
  vertices: number
  indices: number
}

interface ModelManifest {
  min: [number, number, number]
  max: [number, number, number]
  summit: [number, number, number]
  tiles: Tile[]
}

const viewport = document.querySelector<HTMLElement>('#viewport')!
const loading = document.querySelector<HTMLElement>('#loading')!
const loadLabel = document.querySelector<HTMLElement>('#load-label')!
const progress = document.querySelector<HTMLProgressElement>('#progress')!
const retry = document.querySelector<HTMLButtonElement>('#retry')!
const orbitButton = document.querySelector<HTMLButtonElement>('#orbit')!
const flyButton = document.querySelector<HTMLButtonElement>('#fly')!
const orbitHelp = document.querySelector<HTMLElement>('#orbit-help')!
const flyHelp = document.querySelector<HTMLElement>('#fly-help')!
const touchControls = document.querySelector<HTMLElement>('#touch-controls')!
const resetButton = document.querySelector<HTMLButtonElement>('#reset')!
const modelUrl = import.meta.env.BASE_URL + 'model/'

function showError(message: string) {
  loadLabel.textContent = message
  loading.hidden = false
  progress.hidden = true
  retry.hidden = false
}

retry.addEventListener('click', () => window.location.reload())

async function startViewer() {
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
  } catch (error) {
    console.error(error)
    showError('WebGL 2 is unavailable in this browser.')
    return
  }
  const canvas = renderer.domElement
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', '3D model viewport')
  viewport.prepend(canvas)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(48, 1, 0.05, 500)
  const origin = new THREE.Vector3()
  const homeOffset = new THREE.Vector3(-26, 10, 25)
  const model = new THREE.Group()
  model.rotation.x = -Math.PI / 2
  scene.add(model)

  const orbit = new OrbitControls(camera, canvas)
  orbit.minDistance = 0.4
  orbit.maxDistance = 200
  orbit.maxPolarAngle = Math.PI - 0.025

  let mode: 'orbit' | 'fly' = 'orbit'
  let orbitDistance = homeOffset.length()
  let needsRender = true
  const requestRender = () => { needsRender = true }
  orbit.addEventListener('change', requestRender)
  const keys = new Set<string>()
  const touchKeys = new Set<string>()
  const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'])
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()
  const motion = new THREE.Vector3()
  const look = new THREE.Euler(0, 0, 0, 'YXZ')
  let dragPointer: number | undefined
  let pointerX = 0
  let pointerY = 0

  function setMode(next: typeof mode) {
    if (mode === next) return
    if (next === 'fly') {
      orbitDistance = camera.position.distanceTo(orbit.target)
    } else {
      camera.getWorldDirection(forward)
      orbit.target.copy(camera.position).addScaledVector(forward, orbitDistance)
    }
    mode = next
    keys.clear()
    touchKeys.clear()
    dragPointer = undefined
    orbit.enabled = mode === 'orbit'
    if (orbit.enabled) orbit.update()
    orbitButton.setAttribute('aria-pressed', String(orbit.enabled))
    flyButton.setAttribute('aria-pressed', String(!orbit.enabled))
    orbitHelp.hidden = !orbit.enabled
    flyHelp.hidden = orbit.enabled
    touchControls.hidden = orbit.enabled
    viewport.dataset.camera = mode
    requestRender()
  }

  function resetView() {
    const portraitScale = Math.max(1, 0.7 / camera.aspect)
    orbit.target.copy(origin)
    camera.position.copy(origin).addScaledVector(homeOffset, portraitScale)
    camera.lookAt(origin)
    if (orbit.enabled) orbit.update()
    orbitDistance = camera.position.distanceTo(origin)
    requestRender()
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = viewport
    if (!width || !height) return
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    renderer.setSize(width, height, false)
    requestRender()
  }

  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(viewport)
  resize()
  resetView()
  orbitButton.addEventListener('click', () => setMode('orbit'))
  flyButton.addEventListener('click', () => {
    setMode('fly')
    canvas.focus({ preventScroll: true })
  })
  resetButton.addEventListener('click', resetView)

  window.addEventListener('keydown', (event) => {
    if (mode !== 'fly' || event.ctrlKey || event.altKey || event.metaKey || !movementKeys.has(event.code)) return
    keys.add(event.code)
    event.preventDefault()
  })
  window.addEventListener('keyup', (event) => keys.delete(event.code))
  window.addEventListener('blur', () => {
    keys.clear()
    touchKeys.clear()
    dragPointer = undefined
  })

  canvas.addEventListener('pointerdown', (event) => {
    if (mode !== 'fly' || event.button !== 0 || dragPointer !== undefined) return
    dragPointer = event.pointerId
    pointerX = event.clientX
    pointerY = event.clientY
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', (event) => {
    if (dragPointer !== event.pointerId) return
    const dx = event.clientX - pointerX
    const dy = event.clientY - pointerY
    pointerX = event.clientX
    pointerY = event.clientY
    look.setFromQuaternion(camera.quaternion)
    look.y -= dx * 0.004
    look.x = THREE.MathUtils.clamp(look.x - dy * 0.004, -1.55, 1.55)
    camera.quaternion.setFromEuler(look)
    requestRender()
  })
  canvas.addEventListener('lostpointercapture', (event) => {
    if (dragPointer === event.pointerId) dragPointer = undefined
  })
  canvas.addEventListener('wheel', (event) => {
    if (mode !== 'fly') return
    event.preventDefault()
    camera.getWorldDirection(forward)
    const distance = THREE.MathUtils.clamp(event.deltaY * (event.deltaMode ? 0.4 : 0.025), -5, 5)
    camera.position.addScaledVector(forward, -distance)
    requestRender()
  }, { passive: false })

  touchControls.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    const key = button.dataset.key!
    button.addEventListener('pointerdown', (event) => {
      button.setPointerCapture(event.pointerId)
      touchKeys.add(key)
    })
    button.addEventListener('lostpointercapture', () => touchKeys.delete(key))
  })

  const held = (key: string) => Number(keys.has(key) || touchKeys.has(key))
  let previousTime = performance.now()
  renderer.setAnimationLoop((time) => {
    const dt = Math.min(Math.max(0, time - previousTime) / 1000, 0.05)
    previousTime = time
    if (mode === 'fly') {
      const ahead = held('KeyW') - held('KeyS')
      const across = held('KeyD') - held('KeyA')
      const up = held('KeyE') - held('KeyQ')
      if (ahead || across || up) {
        camera.getWorldDirection(forward)
        right.crossVectors(forward, camera.up).normalize()
        motion.copy(forward).multiplyScalar(ahead).addScaledVector(right, across)
        motion.y += up
        const speed = held('ShiftLeft') || held('ShiftRight') ? 18 : 5
        camera.position.addScaledVector(motion.normalize(), speed * dt)
        requestRender()
      }
    }
    if (needsRender) {
      renderer.render(scene, camera)
      needsRender = false
    }
  })

  const response = await fetch(modelUrl + 'manifest.json')
  if (!response.ok) throw new Error('Unable to load model manifest')
  const manifest: ModelManifest = await response.json()
  const min = new THREE.Vector3(...manifest.min)
  const size = new THREE.Vector3(...manifest.max).sub(min)
  const [summitX, summitY, summitZ] = manifest.summit
  origin.set(summitX, summitZ - size.z * 0.4, -summitY)
  resetView()

  const textureLoader = new THREE.TextureLoader()
  const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8)
  progress.max = manifest.tiles.length

  async function loadGeometry(tile: Tile) {
    const response = await fetch(modelUrl + tile.geometry)
    if (!response.ok || !response.body) throw new Error('Unable to load ' + tile.geometry)
    const packed = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    const positions = new Uint16Array(packed, 0, tile.vertices * 3)
    const uv = new Uint16Array(packed, positions.byteLength, tile.vertices * 2)
    const offset = Math.ceil((positions.byteLength + uv.byteLength) / 4) * 4
    const indices = tile.vertices <= 65536
      ? new Uint16Array(packed, offset, tile.indices)
      : new Uint32Array(packed, offset, tile.indices)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3, true))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    return geometry
  }

  let loaded = 0
  let next = 0
  let failed = 0
  async function loadTiles() {
    while (next < manifest.tiles.length) {
      const tile = manifest.tiles[next++]
      try {
        const [geometry, texture] = await Promise.all([
          loadGeometry(tile),
          textureLoader.loadAsync(modelUrl + tile.texture),
        ])
        texture.colorSpace = THREE.SRGBColorSpace
        texture.anisotropy = anisotropy
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }))
        mesh.scale.copy(size)
        mesh.position.copy(min)
        model.add(mesh)
        requestRender()
      } catch (error) {
        console.error('Could not load model tile', tile.geometry, error)
        failed++
      }
      progress.value = ++loaded
    }
  }

  await Promise.all(Array.from({ length: 6 }, loadTiles))
  if (failed) {
    showError(failed === manifest.tiles.length ? 'The model could not load.' : 'Some model tiles could not load.')
  } else {
    loading.hidden = true
  }
}

startViewer().catch((error) => {
  console.error(error)
  showError('The model could not load.')
})

