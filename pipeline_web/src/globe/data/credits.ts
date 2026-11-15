/**
 * Where the pictures and heights come from. Kept in step with `attribution` in each
 * `public/sites/<id>/meta.json` and `DEFAULT_IMAGERY`. Licences are not settled; see the root README.
 */
export const CREDITS: { globe: string; sites: Record<string, string> } = {
  globe: 'Viking MDIM 2.1 colour mosaic, NASA / USGS, via NASA Trek',
  sites: {
    'olympus-mons':
      'Photo: MRO CTX mosaic (Robbins 2023, NASA / MSSS). Heights: HRSC-MOLA DEM (DLR / ESA / NASA / USGS). Colour: Viking MDIM 2.1 (NASA / USGS).',
    jezero:
      'Photo and heights: Mars 2020 terrain-relative-navigation CTX products (USGS / NASA / MSSS). Surroundings: MRO CTX mosaic (Robbins 2023, NASA / MSSS) and HRSC-MOLA DEM (DLR / ESA / NASA / USGS). Colour: Viking MDIM 2.1 (NASA / USGS).',
    gale: 'Photo: MRO CTX mosaic (Robbins 2023, NASA / MSSS). Heights: HRSC-MOLA DEM (DLR / ESA / NASA / USGS). Colour: Viking MDIM 2.1 (NASA / USGS).',
  },
}
