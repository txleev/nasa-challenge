---
description: Create a site AOI config
argument-hint: <name> <lon_min> <lat_min> <lon_max> <lat_max>
---
Create `config/sites/$1.yaml` with the format below (longitudes -180..180; convert if given 0-360). Do nothing else.
```yaml
name: $1
title: <Human title>
bbox: {lon_min: $2, lat_min: $3, lon_max: $4, lat_max: $5}
```
Validate lon_min<lon_max, lat_min<lat_max. Reply with the file path.
