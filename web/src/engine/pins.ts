import {
  CircleGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from 'three'
import type { Location } from '../data/locations'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS } from './constants'
import { PALETTE } from './shaders'

/** Pin size on screen, as a fraction of the camera's distance from the planet's centre. */
const SCREEN_SIZE = 0.02
/** Pins float this far above the ground (world units). */
const PIN_LIFT = 0.004

interface Pin {
  loc: Location
  group: Group
  ring: Mesh<RingGeometry, MeshBasicMaterial>
}

export interface PinSet {
  group: Group
  /** Invisible spheres used for picking; each has userData.id. */
  hitMeshes: Mesh[]
  update(cameraDistance: number, hoveredId: string | null, factor: number): void
  positionOf(id: string): Vector3 | undefined
  /** Raises each pin onto the ground: `heightAt` gives the height above the sphere in world units. */
  setGround(heightAt: (lat: number, lon: number) => number): void
}

export function createPins(locations: readonly Location[]): PinSet {
  const root = new Group()
  root.renderOrder = 2
  const pins = new Map<string, Pin>()
  const hitMeshes: Mesh[] = []

  for (const loc of locations) {
    const group = new Group()
    group.position.copy(latLonToVector3(loc.lat, loc.lon, MARS_RADIUS + PIN_LIFT))
    group.lookAt(group.position.clone().multiplyScalar(2)) // +Z points away from the planet

    const material = (color: number, opacity: number, offset: number) =>
      new MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: offset,
        polygonOffsetUnits: offset,
      })

    const shade = new Mesh(new CircleGeometry(1.05, 40), material(PALETTE.twilight, 0.45, -1))
    const ring = new Mesh(new RingGeometry(0.62, 0.86, 40), material(PALETTE.halo, 0.85, -2))
    const dot = new Mesh(new CircleGeometry(0.3, 24), material(PALETTE.halo, 1, -3))
    const hit = new Mesh(new SphereGeometry(1.6, 8, 6), new MeshBasicMaterial({ visible: false }))
    hit.userData.id = loc.id
    for (const part of [shade, ring, dot]) part.renderOrder = 2

    group.add(shade, ring, dot, hit)
    root.add(group)
    pins.set(loc.id, { loc, group, ring })
    hitMeshes.push(hit)
  }

  return {
    group: root,
    hitMeshes,
    update(cameraDistance, hoveredId, factor) {
      root.visible = factor > 0.01
      if (!root.visible) return
      for (const [id, pin] of pins) {
        const hovered = id === hoveredId
        pin.group.scale.setScalar(Math.max(1e-5, cameraDistance * SCREEN_SIZE * (hovered ? 1.35 : 1) * factor))
        pin.ring.material.opacity = hovered ? 1 : 0.85
      }
    },
    positionOf: (id) => pins.get(id)?.group.position,
    setGround(heightAt) {
      for (const { loc, group } of pins.values()) {
        group.position.copy(latLonToVector3(loc.lat, loc.lon, MARS_RADIUS + heightAt(loc.lat, loc.lon) + PIN_LIFT))
      }
    },
  }
}
