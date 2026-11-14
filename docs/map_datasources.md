MARS SURFACE MAP - DATA SOURCES FOR A MULTI-SCALE PRODUCTION MAP
(whole planet -> region -> ~1 km local view)

Coordinate standard for everything: IAU Mars 2000 sphere, radius 3396.19 km,
planetocentric latitude, east-positive longitude (-180..180).
Heights are relative to the MOLA areoid.
Several sources use longitude 0..360: normalise them.


=====================================================================
1. SURFACE IMAGERY
=====================================================================

[GLOBAL, LOW ZOOM - colour]
- Viking MDIM 2.1 Colorized Global Mosaic, 232 m/px, public domain, 12 GB GeoTIFF
  Info: https://astrogeology.usgs.gov/search/map/mars_viking_colorized_global_mosaic_232m
  File: https://planetarymaps.usgs.gov/mosaic/Mars_Viking_MDIM21_ClrMosaic_global_232m.tif

- HRSC Global Colour Mosaic (ESA/DLR/FU Berlin), ~2 km/px, contrast-stretched colour
  https://hrscteam.dlr.de/public/data/globalcolor.php

[GLOBAL, LOW ZOOM - greyscale alternative]
- Viking MDIM 2.1 Greyscale Global Mosaic, 232 m/px, public domain
  https://astrogeology.usgs.gov/search/map/viking_mdim2_1_grayscale_global_mosaic_232m

[GLOBAL, MID ZOOM]
- THEMIS Day IR Global Mosaic, 100 m/px
  Search "THEMIS Day IR 100m" at https://astrogeology.usgs.gov/search
  Project: https://themis.asu.edu/

[GLOBAL, HIGH ZOOM - main detail layer]
- Murray Lab Global CTX Mosaic v01, 5 m/px, 99.5% coverage, 88S-88N, greyscale
  Project: https://murray-lab.caltech.edu/CTX/
  Tiles (4x4 deg GeoTIFF): https://murray-lab.caltech.edu/CTX/V01/tiles/
  Catalogue: https://astrogeology.usgs.gov/search/map/mars-mro-ctx-global-mosaic-murray-lab-v1
  Cite: Dickson et al. (2024), Earth and Space Science 11(7), doi:10.1029/2024EA003555
  Note: several TB in total, so download only the regions you need.

[REGIONAL - colour detail]
- HRSC orthoimages and MC-30 regional mosaics, 12-50 m/px
  https://psa.esa.int/   (primary)   |   https://hrscteam.dlr.de/
- CaSSIS (ExoMars TGO), ~4.5 m/px colour strips
  https://psa.esa.int/

[SITE-LEVEL - ultra detail]
- HiRISE (MRO), 25-50 cm/px, small patches (<5% of Mars)
  https://www.uahirise.org/

[RAW IMAGES - for your own mosaics]
- Raw CTX / HiRISE / THEMIS / Viking images
  https://ode.rsl.wustl.edu/mars/
  https://pds-imaging.jpl.nasa.gov/


=====================================================================
2. ELEVATION (3D TERRAIN)
=====================================================================

[GLOBAL - main terrain]
- MOLA-HRSC Blended DEM v2 (USGS), 200 m/px, 11 GB GeoTIFF
  Info: https://astrogeology.usgs.gov/search/map/mars_mgs_mola_mex_hrsc_blended_dem_global_200m
  File: https://planetarymaps.usgs.gov/mosaic/Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif
  Licence: MOLA CC0, HRSC CC BY-SA 3.0 IGO. Has local blending artefacts.

[GLOBAL - reference / fallback]
- MOLA MEGDR, 463 m/px (128 ppd), most accurate absolute heights
  https://pds-geosciences.wustl.edu/

[REGIONAL - sharper terrain]
- HRSC DTMs, ~50 m/px, regional strips
  https://psa.esa.int/
- CTX DEMs (USGS), ~20 m/px, regional
  https://fdp.astrogeology.usgs.gov/fdp/mars/

[SITE-LEVEL - ultra-detail terrain]
- HiRISE DTMs, 1-2 m/px, 600+ small patches
  https://www.uahirise.org/dtm/

[BUILD YOUR OWN]
- CTX or HiRISE stereo pairs -> NASA Ames Stereo Pipeline -> 6-20 m (CTX) or ~1 m (HiRISE) DEM
  https://github.com/NeoGeographyToolkit/StereoPipeline

[DERIVED - compute from the DEM with gdaldem]
- Hillshade, slope, aspect, colour relief


=====================================================================
3. MAP OVERLAYS (labels, geology, features)
=====================================================================

- IAU/USGS Gazetteer of Planetary Nomenclature - place names
  https://planetarynames.wr.usgs.gov/GIS_Downloads
- USGS Geologic Map of Mars (SIM 3292) - geology polygons
  https://pubs.usgs.gov/sim/3292/
- Robbins Mars Crater Database v1 - 384,343 craters >=1 km (GeoJSON API)
  https://astrogeology.usgs.gov/pygeoapi/collections/mars/robbinsv1?f=html
- MGC3 Mars Global Cave Candidate Catalog - 1,000+ cave candidates
  https://astrogeology.usgs.gov/search/map/Mars/MarsCaveCatalog/mars_cave_catalog
- SWIM subsurface ice maps - 3 km/px, 60S-60N, GeoTIFF
  https://swim.psi.edu/SWIM4MIMProducts.php
- Odyssey neutron spectrometer / GRS - coarse global hydrogen (ice)
  https://pds-geosciences.wustl.edu/
- CRISM mineral data - regional
  https://ode.rsl.wustl.edu/mars/
- NASA Exploration Zones (47 proposed human landing zones, PDF map + rubric)
  https://www.nasa.gov/?p=265088
- Rover traverses (Mars 2020, MSL) via MMGIS
  https://github.com/NASA-AMMOS/MMGIS


=====================================================================
4. ARCHIVES / CATALOGUES (where to find more)
=====================================================================

- USGS Astrogeology search ............ https://astrogeology.usgs.gov/search
- USGS direct file server ............. https://planetarymaps.usgs.gov/mosaic/
- USGS Foundational Data Products ..... https://fdp.astrogeology.usgs.gov/fdp/mars/
- PDS Orbital Data Explorer (ODE) ..... https://ode.rsl.wustl.edu/mars/
- PDS Geosciences Node ................ https://pds-geosciences.wustl.edu/
- PDS Imaging Node .................... https://pds-imaging.jpl.nasa.gov/
- ESA Planetary Science Archive ....... https://psa.esa.int/   (primary for Mars Express, TGO)
- NAIF SPICE (geometry, raw processing) https://naif.jpl.nasa.gov/


=====================================================================
5. READY-MADE TILE SERVICES (prototyping only)
=====================================================================

- NASA Mars Trek (WMTS layers) ........ https://trek.nasa.gov/mars/
- JMARS desktop GIS (inspect data) .... https://jmars.asu.edu/


=====================================================================
6. RECOMMENDED LAYER STACK BY SCALE
=====================================================================

Zoom (Earth-frame)   Approx. view         Imagery                         Terrain
z0-5                 whole planet         Viking colour 232 m             MOLA-HRSC 200 m
z6-8                 continent/region     Viking colour 232 m             MOLA-HRSC 200 m
z9-10                region               THEMIS 100 m / CTX 5 m          MOLA-HRSC 200 m
z11-14               local (10-50 km)     CTX 5 m (+ Viking tint)         MOLA-HRSC 200 m / HRSC 50 m
z15-17               ~1-3 km              CTX 5 m overzoomed / HiRISE     CTX 20 m / HiRISE 1 m DEM

Always on top: hillshade (from DEM), place names, optional overlays.


=====================================================================
7. LICENCES (summary)
=====================================================================

- NASA / USGS data (Viking, MOLA, CTX, HiRISE, THEMIS, names, geology): public domain / credit only
- HRSC data (incl. the blended DEM): CC BY-SA 3.0 IGO (attribution + share-alike)
- CDS pre-tiled DEM: ODbL
- SWIM, CaSSIS, Mars Climate Database: check provider terms
