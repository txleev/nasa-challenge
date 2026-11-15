# Data sources

Data sources the Mars Mission Planner actually uses (checked against the code on 2026-11-15).
Sources listed in CLAUDE.md that have no code yet (DONKI, SIM 3292, Curiosity path, Perseverance raw images, GIBS, discoveries) are not included.

## Basemap and terrain

| Source | Used for | Link |
|---|---|---|
| MGS MOLA – MEX HRSC Blended DEM Global 200 m v2 (USGS Astrogeology) | Global elevation, hillshade, slope (`dem.pmtiles`) | https://astrogeology.usgs.gov/search/map/mars_mgs_mola_mex_hrsc_blended_dem_global_200m · file: https://planetarymaps.usgs.gov/mosaic/Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif |
| Viking MDIM 2.1 colorized global mosaic 232 m (NASA/JPL/USGS) | Map colour layer (`viking.pmtiles`), globe texture (`mars-8k.jpg`) | https://astrogeology.usgs.gov/search/map/mars_viking_colorized_global_mosaic_232m · file: https://planetarymaps.usgs.gov/mosaic/Mars_Viking_MDIM21_ClrMosaic_global_232m.tif · Trek WMTS: https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0/WMTSCapabilities.xml |
| Murray Lab Global CTX Mosaic v01, 5 m (NASA/JPL/MSSS/Murray Lab) | Region imagery (`ctx-<region>.pmtiles`) | https://murray-lab.caltech.edu/CTX/ · tiles: https://murray-lab.caltech.edu/CTX/V01/tiles/ |
| HiRISE RDR, 25 cm (NASA/JPL/University of Arizona) | Focus-box imagery (`hirise-<region>.pmtiles`) | https://www.uahirise.org/ · files: https://hirise.lpl.arizona.edu/PDS/RDR/ |
| HiRISE DTMs (DTEEC), 1 m | Focus-box terrain (merged into `dem.pmtiles`) | https://www.uahirise.org/dtm/ |
| HRSC DTMs, 50 m (ESA/DLR/FU Berlin): HMC-30 mosaics + PDS level-4 DA4 | Region terrain (merged into `dem.pmtiles`) | https://hrscteam.dlr.de/public/data/regionaldtms.php · example tile: https://hrscteam.dlr.de/public/data/HMC30/MC13E/HMC_13E10_da5.tif |
| PDS Geosciences Orbital Data Explorer (ODE) REST | Search index for HRSC / HiRISE products (build only) | https://oderest.rsl.wustl.edu/live2/ |
| Gazetteer of Planetary Nomenclature (IAU/USGS) | Map labels, search, globe gazetteer | https://planetarynames.wr.usgs.gov/ · file: https://planetarynames.wr.usgs.gov/shapefiles/MARS_nomenclature_center_pts.zip |

## Atmosphere and climate

| Source | Used for | Link |
|---|---|---|
| Montabone et al. dust climatology (LMD), CC BY-SA 3.0 | `dust-opacity` layer | https://www-mars.lmd.jussieu.fr/mars/dust_climatology/ · data: https://www-mars.lmd.jussieu.fr/mars/dust_climatology/dataset_v2/ |
| MACDA v2 reanalysis (MRO MCS assimilation), CEDA | Surface/air temperature, pressure, wind, solar flux, CO₂ frost, dust altitude layers | https://data.ceda.ac.uk/badc/mgs/data/macda/v2-0 · OPeNDAP: https://dap.ceda.ac.uk/thredds/dodsC/badc/mgs/data/macda/v2-0/ |
| MRO MARCI Mars Daily Global Maps v2 (Wang & Gonzalez Abad 2021), CC0 | `marci-weather` layer | https://doi.org/10.7910/DVN/U3766S |
| MRO Mars Climate Sounder L2 DDR (PDS Atmospheres Node) | `mcs-profiles` layer | https://atmos.nmsu.edu/PDS/data/MROM_2xxx/ |
| MAVEN NGIMS L2 neutral abundances (PDS Atmospheres Node) | `maven-ngims` layer | https://atmos.nmsu.edu/PDS/data/PDS4/MAVEN/ngims_bundle/l2/ |
| Curiosity REMS daily weather (CAB/INTA, NASA) | `weather-stations` layer | https://mars.nasa.gov/rss/api/?feed=weather&category=msl&feedtype=json |
| Perseverance MEDA (PDS Atmospheres Node) | `weather-stations` layer | https://atmos.nmsu.edu/PDS/data/PDS4/Mars2020/mars2020_meda/data_calibrated_env/ |
| InSight APSS: TWINS + PS (PDS Atmospheres Node) | `weather-stations` layer | https://atmos.nmsu.edu/PDS/data/PDS4/InSight/twins_bundle/data_derived/ · https://atmos.nmsu.edu/PDS/data/PDS4/InSight/ps_bundle/data_calibrated/ |

## Missions

| Source | Used for | Link |
|---|---|---|
| Perseverance traverse + waypoints (NASA/JPL MMGIS) | Trips tab | https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_traverse.json |
| Lander positions (`missions.json`, curated from the references below) | `landing-sites` layer | see below |

Lander position references:
- Golombek et al. (1997), Science 278: https://doi.org/10.1126/science.278.5344.1743
- Golombek et al. (2020), Nature Communications 11: https://doi.org/10.1038/s41467-020-14679-1
- Smith et al. (2009), Science 325: https://doi.org/10.1126/science.1172339
- Squyres et al. (2004), Science 306: https://doi.org/10.1126/science.1104559
- Vasavada et al. (2014), JGR Planets 119: https://doi.org/10.1002/2014JE004622
- NASA NSSDCA, Viking 1 Lander: https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1975-075C
- NASA NSSDCA, Viking 2 Lander: https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1975-083C
- NASA/JPL MER (Spirit) and Mars 2020 landing sites; CNSA Tianwen-1/Zhurong announcement (no link recorded in `missions.json`)

## Radiation

| Source | Used for | Link |
|---|---|---|
| Curiosity RAD baseline, Hassler et al. (2014), Science 343, 1244797 (marked unverified in code) | `radiation` layer, 3D trip dose | https://doi.org/10.1126/science.1244797 |

## Derived layers (no new source)

- Slope heatmaps for Jezero and Gale (`slope_*` layers): computed from the DEMs above by `tiles/scripts/layers.py`.

## Unknown origin

- Globe elevation grid `pipeline_web/public/mars-elevation.bin.gz`: source not recorded in the repo (likely MOLA/HRSC; TODO confirm).
