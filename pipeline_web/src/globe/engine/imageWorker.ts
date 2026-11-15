/// <reference lib="webworker" />

/**
 * Fetches and decodes a map image off the main thread (decoding an 8192 px photo takes about a second), shrinking it
 * to `size` square when it is larger. The bitmap is transferred back. See `decodeImage` in imageDecode.ts.
 */
self.onmessage = async (e: MessageEvent<{ id: number; url: string; size: number }>) => {
  const { id, url, size } = e.data
  const scope = self as unknown as DedicatedWorkerGlobalScope
  try {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`)
    let bitmap = await createImageBitmap(await response.blob())
    if (bitmap.width > size) {
      const small = await createImageBitmap(bitmap, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' })
      bitmap.close()
      bitmap = small
    }
    scope.postMessage({ id, bitmap }, [bitmap])
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
