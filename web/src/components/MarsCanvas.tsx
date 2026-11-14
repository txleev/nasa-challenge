import { useEffect, useRef } from 'react'
import { MarsScene } from '../engine/MarsScene'

export function MarsCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const scene = new MarsScene(canvasRef.current!, { reducedMotion: false })
    return () => scene.dispose()
  }, [])

  return <canvas ref={canvasRef} className="mars-canvas" role="img" aria-label="Interactive 3D globe of Mars" />
}
