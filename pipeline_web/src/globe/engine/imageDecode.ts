import { SitePackError } from './sitePack'

/** Fetches an image and decodes it, shrunk to `size` square when it is larger. */
export type DecodeImage = (url: string, size: number) => Promise<ImageBitmap>

/** On this thread: used where workers are missing or failed. */
export const decodeHere: DecodeImage = async (url, size) => {
  const response = await fetch(url)
  if (!response.ok) throw new SitePackError(`${url} returned HTTP ${response.status}`)
  let bitmap = await createImageBitmap(await response.blob())
  if (bitmap.width > size) {
    const small = await createImageBitmap(bitmap, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' })
    bitmap.close()
    bitmap = small
  }
  return bitmap
}

/**
 * Decodes on a worker (imageWorker.ts), so a large photo does not freeze the flight. An HTTP error rejects as a
 * `SitePackError`; if the worker itself cannot run, every image is decoded on this thread instead.
 */
export function workerImageDecoder(): DecodeImage {
  if (typeof Worker === 'undefined') return decodeHere
  let worker: Worker | null = null
  let broken = false
  let next = 0
  const pending = new Map<number, { resolve: (b: ImageBitmap) => void; reject: (e: unknown) => void; url: string; size: number }>()
  const fallBack = (error: unknown) => {
    console.info('Decoding images on the main thread; the worker failed:', error)
    broken = true
    worker?.terminate()
    worker = null
    for (const p of pending.values()) decodeHere(p.url, p.size).then(p.resolve, p.reject)
    pending.clear()
  }
  return (url, size) => {
    if (broken) return decodeHere(url, size)
    if (!worker) {
      try {
        worker = new Worker(new URL('./imageWorker.ts', import.meta.url), { type: 'module' })
      } catch (error) {
        fallBack(error)
        return decodeHere(url, size)
      }
      worker.onmessage = (e: MessageEvent<{ id: number; bitmap?: ImageBitmap; error?: string }>) => {
        const p = pending.get(e.data.id)
        if (!p) return
        pending.delete(e.data.id)
        if (e.data.bitmap) p.resolve(e.data.bitmap)
        else p.reject(new SitePackError(e.data.error ?? `${p.url} could not be decoded`))
      }
      worker.onerror = (e) => fallBack(e.message)
    }
    const id = next++
    // Relative URLs are resolved here: the worker's own location is its script, not the page.
    const absolute = new URL(url, location.href).href
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, url, size })
      worker!.postMessage({ id, url: absolute, size })
    })
  }
}
