import unittest

from tools.fetch_locations import parse_center_points, pick_features, to_signed_lon

# Three rows copied from MARS_nomenclature_center_pts.kmz (downloaded 2026-11-14), trimmed to the fields we read.
def _row(i, name, kind, diameter, lon, lat, feature):
    return f"""
  <Placemark id="MARS_nomenclature_center_pts.{i}">
    <name>{name}</name>
    <ExtendedData><SchemaData schemaUrl="#MARS_nomenclature_center_pts">
      <SimpleData name="clean_name">{name}</SimpleData>
      <SimpleData name="diameter">{diameter}</SimpleData>
      <SimpleData name="center_lon">{lon}</SimpleData>
      <SimpleData name="center_lat">{lat}</SimpleData>
      <SimpleData name="type">{kind}</SimpleData>
      <SimpleData name="link">http://planetarynames.wr.usgs.gov/Feature/{feature}</SimpleData>
    </SchemaData></ExtendedData>
  </Placemark>"""


KML = (
    '<?xml version="1.0" encoding="utf-8" ?>\n'
    '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder>'
    + _row(1, "Olympus Mons", "Mons, montes", 610.13, 226.1975, 18.6528, 4453)
    + _row(2, "Jezero", "Crater, craters", 47.521198, 77.6873, 18.4082, 14300)
    + _row(3, "Gale", "Crater, craters", 154.084, 137.811, -5.3672, 2071)
    + "</Folder></Document></kml>"
)


class ToSignedLon(unittest.TestCase):
    def test_east_longitudes_past_180_become_west(self):
        self.assertAlmostEqual(to_signed_lon(226.2), -133.8, places=6)

    def test_longitudes_up_to_180_are_unchanged(self):
        self.assertEqual(to_signed_lon(77.5), 77.5)

    def test_180_is_the_same_point_either_way(self):
        self.assertEqual(abs(to_signed_lon(180.0)), 180.0)

    def test_360_wraps_to_zero(self):
        self.assertAlmostEqual(to_signed_lon(360.0), 0.0, places=9)


class ParseCenterPoints(unittest.TestCase):
    def test_reads_name_position_and_feature_id(self):
        rows = parse_center_points(KML)
        self.assertEqual([r["name"] for r in rows], ["Olympus Mons", "Jezero", "Gale"])
        olympus = rows[0]
        self.assertAlmostEqual(olympus["lat"], 18.6528, places=4)
        self.assertAlmostEqual(olympus["lonEast360"], 226.1975, places=4)
        self.assertEqual(olympus["featureId"], 4453)
        self.assertAlmostEqual(rows[2]["lat"], -5.3672, places=4)


class PickFeatures(unittest.TestCase):
    def test_keys_the_result_by_location_id(self):
        picked = pick_features(parse_center_points(KML), {"gale": "Gale", "olympus-mons": "Olympus Mons"})
        self.assertEqual(set(picked), {"gale", "olympus-mons"})
        self.assertEqual(picked["gale"]["featureId"], 2071)

    def test_raises_on_a_missing_name(self):
        with self.assertRaises(ValueError):
            pick_features(parse_center_points(KML), {"hellas": "Hellas Planitia"})

    def test_raises_when_a_name_matches_more_than_one_feature(self):
        rows = parse_center_points(KML) + parse_center_points(KML)[2:]
        with self.assertRaises(ValueError):
            pick_features(rows, {"gale": "Gale"})


if __name__ == "__main__":
    unittest.main()
