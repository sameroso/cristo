import { createReadStream } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'

const source = new URL('../public/OBJ/Model_0/', import.meta.url)
const sourceMesh = new URL('merge.obj', source)
const output = new URL('../scene-assets/model/', import.meta.url)
const manifest = new URL('manifest.json', output)

async function ifPresent(operation) {
  return operation.catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
}

if (!process.argv.includes('--force')) {
  const existing = await ifPresent(readFile(manifest, 'utf8'))
  if (existing) {
    const { tiles } = JSON.parse(existing)
    const filenames = tiles.flatMap(({ geometry, texture }) => [geometry, texture])
    const files = await Promise.all(filenames.map((file) => ifPresent(stat(new URL(file, output)))))
    if (files.length && files.every((file) => file?.isFile() && file.size > 0)) process.exit(0)
  }
}

if (!(await ifPresent(stat(sourceMesh)))?.isFile()) {
  throw new Error('Model assets are missing or regeneration was requested. Restore scene-assets/model from Git or provide public/OBJ/Model_0/merge.obj to regenerate it.')
}

const { default: sharp } = await import('sharp')
const compress = promisify(gzip)
const materials = new Map()
let materialName
for (const line of (await readFile(new URL('merge.mtl', source), 'utf8')).split(/\r?\n/)) {
  if (line.startsWith('newmtl ')) materialName = line.slice(7).trim()
  if (line.startsWith('map_Kd ')) materials.set(materialName, line.slice(7).trim())
}

await mkdir(output, { recursive: true })
const positions = []
const texcoords = []
const min = [Infinity, Infinity, Infinity]
const max = [-Infinity, -Infinity, -Infinity]
const summit = [0, 0, -Infinity]
const tiles = []
const lines = createInterface({
  input: createReadStream(sourceMesh),
  crlfDelay: Infinity,
})
let vertexMap = new Map()
let positionIndices = []
let textureIndices = []
let indices = []
let currentMaterial

async function writeTile() {
  if (!indices.length) return
  const image = materials.get(currentMaterial)
  if (!image) throw new Error('Missing texture for material ' + currentMaterial)

  const id = String(tiles.length)
  const indexType = positionIndices.length <= 65536 ? Uint16Array : Uint32Array
  const geometry = new Uint16Array(positionIndices.length * 5)
  let summitVertices = 0
  for (let vertex = 0; vertex < positionIndices.length; vertex++) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[positionIndices[vertex] + axis]
      geometry[vertex * 3 + axis] = Math.round((value - min[axis]) / (max[axis] - min[axis]) * 65535)
    }
    const offset = positionIndices[vertex]
    const distance = Math.hypot(positions[offset] - summit[0], positions[offset + 1] - summit[1])
    if (distance < 9 && positions[offset + 2] > summit[2] - 5) summitVertices++
    for (let axis = 0; axis < 2; axis++) {
      const value = texcoords[textureIndices[vertex] + axis]
      geometry[positionIndices.length * 3 + vertex * 2 + axis] = Math.round(value * 65535)
    }
  }
  const elements = indexType.from(indices)
  const geometryFile = id + '.mesh'
  const textureSize = summitVertices > positionIndices.length * 0.02 ? 1536 : 1024
  const textureFile = id + '.webp'
  const indexOffset = Math.ceil(geometry.byteLength / 4) * 4
  const packed = Buffer.alloc(indexOffset + elements.byteLength)
  Buffer.from(geometry.buffer).copy(packed)
  Buffer.from(elements.buffer).copy(packed, indexOffset)
  await Promise.all([
    compress(packed).then((data) => writeFile(new URL(geometryFile, output), data)),
    sharp(await readFile(new URL(image, source)))
      .resize(textureSize, textureSize, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer()
      .then((data) => writeFile(new URL(textureFile, output), data)),
  ])
  tiles.push({ geometry: geometryFile, texture: textureFile, vertices: positionIndices.length, indices: indices.length })
  vertexMap = new Map()
  positionIndices = []
  textureIndices = []
  indices = []
}

for await (const line of lines) {
  if (line.startsWith('v ')) {
    const point = line.slice(2).trim().split(/\s+/).map(Number)
    positions.push(...point)
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], point[axis])
      max[axis] = Math.max(max[axis], point[axis])
    }
    if (point[2] > summit[2]) summit.splice(0, 3, ...point)
  } else if (line.startsWith('vt ')) {
    const uv = line.slice(3).trim().split(/\s+/).map(Number)
    if (uv.some((value) => value < -0.00001 || value > 1.00001)) throw new Error('Texture coordinate outside the supported 0–1 range')
    texcoords.push(...uv.map((value) => Math.max(0, Math.min(1, value))))
  } else if (line.startsWith('usemtl ')) {
    await writeTile()
    currentMaterial = line.slice(7).trim()
  } else if (line.startsWith('f ')) {
    const vertices = line.slice(2).trim().split(/\s+/).map((corner) => {
      const slash = corner.indexOf('/')
      const position = Number(corner.slice(0, slash))
      const texcoord = Number(corner.slice(slash + 1))
      if (!position || !texcoord) throw new Error('Expected a textured OBJ face')
      const positionIndex = (position > 0 ? position - 1 : positions.length / 3 + position) * 3
      const textureIndex = (texcoord > 0 ? texcoord - 1 : texcoords.length / 2 + texcoord) * 2
      const key = positionIndex * texcoords.length + textureIndex
      let index = vertexMap.get(key)
      if (index === undefined) {
        index = positionIndices.length
        vertexMap.set(key, index)
        positionIndices.push(positionIndex)
        textureIndices.push(textureIndex)
      }
      return index
    })
    for (let corner = 1; corner < vertices.length - 1; corner++) {
      indices.push(vertices[0], vertices[corner], vertices[corner + 1])
    }
  }
}
await writeTile()
if (!tiles.length) throw new Error('No textured meshes found in merge.obj')
await writeFile(manifest, JSON.stringify({ min, max, summit, tiles }, null, 2) + '\n')
console.log('Prepared ' + tiles.length + ' textured meshes', { min, max, summit })


