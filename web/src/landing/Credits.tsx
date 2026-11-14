import { ATTRIBUTION } from '../map/config';

const SOURCES = [
  {
    name: 'Viking MDIM 2.1 colorized global mosaic (232 m/px)',
    credit: 'NASA / JPL / USGS. Public domain.',
    href: 'https://astrogeology.usgs.gov/search/map/mars_viking_colorized_global_mosaic_232m',
  },
  {
    name: 'Murray Lab Global CTX Mosaic of Mars v01 (5 m/px)',
    credit: 'NASA/JPL/MSSS/The Murray Lab. Dickson et al. (2024), Earth and Space Science 11(7), doi:10.1029/2024EA003555.',
    href: 'https://murray-lab.caltech.edu/CTX/',
  },
  {
    name: 'MGS MOLA – MEX HRSC Blended DEM Global 200 m v2',
    credit: 'MOLA (NASA/GSFC) and HRSC (ESA/DLR/FU Berlin), blended by USGS Astrogeology (Fergason, Hare & Laura, 2018). HRSC under CC BY-SA 3.0 IGO; derived elevation tiles are shared under the same terms.',
    href: 'https://astrogeology.usgs.gov/search/map/mars_mgs_mola_mex_hrsc_blended_dem_global_200m',
  },
  {
    name: 'HiRISE RDR images (25 cm/px, focus areas)',
    credit: 'NASA/JPL/University of Arizona.',
    href: 'https://www.uahirise.org/',
  },
  {
    name: 'HRSC digital terrain models (50 m, regions)',
    credit: 'ESA/DLR/FU Berlin. HMC-30 mosaics: Gwinner et al. (2016), Planet. Space Sci.; level-4 DTMs from the NASA PDS Geosciences Node.',
    href: 'https://hrscteam.dlr.de/public/data/regionaldtms.php',
  },
  {
    name: 'Gazetteer of Planetary Nomenclature (Mars)',
    credit: 'IAU / USGS. Public domain.',
    href: 'https://planetarynames.wr.usgs.gov/',
  },
];

export function Credits() {
  return (
    <section id="credits" className="border-t border-stone-800 bg-black/30">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8">
        <h2 className="text-2xl font-semibold text-stone-50">Data &amp; credits</h2>
        <p className="mt-2 max-w-2xl text-sm text-stone-400">
          Every map layer comes from open NASA, USGS and ESA data, converted once into static tiles. No commercial map service is used.
        </p>
        <ul className="mt-8 grid gap-4 md:grid-cols-2">
          {SOURCES.map((s) => (
            <li key={s.name} className="rounded-xl border border-stone-800 p-5">
              <a href={s.href} className="font-medium text-stone-100 underline-offset-4 hover:text-dust-light hover:underline" rel="noopener">
                {s.name}
              </a>
              <p className="mt-1 text-sm text-stone-400">{s.credit}</p>
            </li>
          ))}
        </ul>
        <div className="mt-8 space-y-1 text-xs text-stone-500">
          <p>{ATTRIBUTION.imagery}</p>
          <p>{ATTRIBUTION.elevation}</p>
          <p>{ATTRIBUTION.regionalElevation}</p>
          <p>{ATTRIBUTION.names}</p>
        </div>
      </div>
    </section>
  );
}
