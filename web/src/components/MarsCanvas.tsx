import { useEffect, useRef } from 'react'
import { MarsScene } from '../engine/MarsScene'
import type { ViewState } from '../lib/viewMachine'

export interface MarsCanvasProps {
  view: ViewState
  hoveredId: string | null
  reducedMotion: boolean
  onPick(id: string): void
  onHover(id: string | null): void
  onFlightEnd(): void
}

export function MarsCanvas(props: MarsCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { reducedMotion } = props

  useEffect(() => {
    const scene = new MarsScene(canvasRef.current!, { reducedMotion })
    return () => scene.dispose()
    // The scene is created once; reduced motion is synced separately once the scene is interactive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <canvas ref={canvasRef} className="mars-canvas" role="img" aria-label="Interactive 3D globe of Mars" />
}
