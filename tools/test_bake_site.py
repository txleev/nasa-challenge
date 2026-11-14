import math
import os
import tempfile
import unittest

import numpy as np

from tools.bake_site import site_point, check_budget, delta_encode, quantize_heights, file_extent, region_bounds, source_window


class RegionBoundsTest(unittest.TestCase):
    def test_80_km_at_18_4_north(self):
        b = region_bounds(18.4, 77.5, 80)
        self.assertAlmostEqual(b["latSpanDeg"], 1.352, places=3)
        self.assertAlmostEqual(b["lonSpanDeg"], 1.352 / math.cos(math.radians(18.4)), places=3)
        self.assertEqual((b["lat0"], b["lon0"]), (18.4, 77.5))

    def test_edges_are_centre_plus_minus_half_span(self):
        b = region_bounds(-5.0, 137.0, 200)
        self.assertAlmostEqual(b["latMax"] - b["latMin"], b["latSpanDeg"])
        self.assertAlmostEqual((b["lonMin"] + b["lonMax"]) / 2, 137.0)


class QuantizeTest(unittest.TestCase):
    def test_min_to_zero_max_to_65535(self):
        q, lo, hi = quantize_heights(np.array([[-3000.0, 0.0], [1000.0, 2000.0]]))
        self.assertEqual(q.dtype, np.uint16)
        self.assertEqual((q.min(), q.max()), (0, 65535))
        self.assertEqual((lo, hi), (-3000.0, 2000.0))

    def test_round_trip_within_one_step(self):
        h = np.linspace(-4000, 1500, 1000).reshape(10, 100)
        q, lo, hi = quantize_heights(h)
        back = q.astype(np.float64) / 65535 * (hi - lo) + lo
        self.assertLess(np.abs(back - h).max(), (hi - lo) / 65535)

    def test_flat_input_does_not_divide_by_zero(self):
        q, lo, hi = quantize_heights(np.full((2, 2), 5.0))
        self.assertTrue((q == 0).all())
        self.assertEqual(lo, 5.0)
        self.assertGreater(hi, lo)


class DeltaTest(unittest.TestCase):
    def test_cumulative_sum_along_rows_restores_the_grid(self):
        q = np.array([[10, 12, 9, 65535], [0, 65535, 3, 3]], dtype=np.uint16)
        d = delta_encode(q)
        self.assertEqual(d.dtype, np.uint16)
        self.assertTrue((d[:, 0] == q[:, 0]).all())
        restored = np.cumsum(d.astype(np.uint32), axis=1) & 0xFFFF
        self.assertTrue((restored == q).all())


class SourceWindowTest(unittest.TestCase):
    def test_geographic_global_dem(self):
        # The 200 m global DEM: degrees, origin (-180, 90), 0.003374120830641 degrees per pixel.
        res = 0.003374120830641
        geo = {"width": 106694, "height": 53347, "gdal": (-180.0, res, 0.0, 90.0, 0.0, -res), "geographic": True}
        b = region_bounds(18.6528, -133.8025, 700)
        col, row, w, h = source_window(geo, b)
        self.assertAlmostEqual(col + w / 2, (-133.8025 + 180) / res, places=4)
        self.assertAlmostEqual(row + h / 2, (90 - 18.6528) / res, places=4)
        self.assertAlmostEqual(h, b["latSpanDeg"] / res, places=4)
        self.assertAlmostEqual(w, b["lonSpanDeg"] / res, places=4)

    def test_projected_quad_with_central_meridian_180(self):
        # MC09: equirectangular on the Mars sphere (radius 3396190 m), central meridian 180 E.
        geo = {"width": 26674, "height": 17782, "gdal": (2667359.554195122, 100.0, 0.0, 1778244.0, 0.0, -100.0),
               "geographic": False, "radius_m": 3396190.0, "lon0": 180.0, "lat_ts": 0.0}
        b = region_bounds(18.6528, -133.8025, 100)  # app longitude (226.1975 E); 700 km would run off the west edge at 225 E
        col, row, w, h = source_window(geo, b)
        x = 3396190.0 * math.radians(226.1975 - 180.0)
        y = 3396190.0 * math.radians(18.6528)
        self.assertAlmostEqual(col + w / 2, (x - 2667359.554195122) / 100.0, places=3)
        self.assertAlmostEqual(row + h / 2, (1778244.0 - y) / 100.0, places=3)
        self.assertTrue(0 <= col and col + w <= 26674 and 0 <= row and row + h <= 17782)

    def test_region_outside_the_file_raises(self):
        geo = {"width": 100, "height": 100, "gdal": (4573663.0, 6.0, 0.0, 1109693.0, 0.0, -6.0),
               "geographic": False, "radius_m": 3396190.0, "lon0": 0.0, "lat_ts": 0.0}
        with self.assertRaisesRegex(ValueError, "does not cover"):
            source_window(geo, region_bounds(18.466, 77.4295, 30))


class FileExtentTest(unittest.TestCase):
    QUAD = {"width": 26674, "height": 17782, "gdal": (2667359.554195122, 100.0, 0.0, 1778244.0, 0.0, -100.0),
            "geographic": False, "radius_m": 3396190.0, "lon0": 180.0, "lat_ts": 0.0}

    def test_quad_east_of_the_central_meridian_comes_back_in_app_longitude(self):
        e = file_extent(self.QUAD)  # Robbins MC09 covers 225-270 E, which is -135 to -90 in the app
        self.assertAlmostEqual(e["lonMin"], -135.0, places=2)
        self.assertAlmostEqual(e["lonMax"], -90.0, places=2)
        self.assertAlmostEqual(e["latMin"], 0.0, places=2)
        self.assertAlmostEqual(e["latMax"], 30.0, places=2)

    def test_quad_that_starts_on_the_central_meridian_is_not_split_by_the_wrap(self):
        mc08 = dict(self.QUAD, gdal=(0.0, 100.0, 0.0, 1778244.0, 0.0, -100.0))  # 180-225 E
        e = file_extent(mc08)
        self.assertAlmostEqual(e["lonMin"], -180.0, places=2)
        self.assertAlmostEqual(e["lonMax"], -135.0, places=2)

    def test_global_geographic_file(self):
        res = 0.003374120830641
        e = file_extent({"width": 106694, "height": 53347, "gdal": (-180.0, res, 0.0, 90.0, 0.0, -res), "geographic": True})
        self.assertAlmostEqual(e["lonMin"], -180.0, places=3)
        self.assertAlmostEqual(e["lonMax"], 180.0, places=2)  # the file is 359.998 degrees wide
        self.assertAlmostEqual(e["latMax"], 90.0, places=3)


class BudgetTest(unittest.TestCase):
    def test_over_limit_names_the_file(self):
        with tempfile.TemporaryDirectory() as d:
            big, small = os.path.join(d, "big.bin"), os.path.join(d, "small.bin")
            open(big, "wb").write(b"x" * 100)
            open(small, "wb").write(b"x" * 10)
            check_budget([small], 150)
            with self.assertRaisesRegex(ValueError, "big.bin"):
                check_budget([big, small], 105)


if __name__ == "__main__":
    unittest.main()


class SitePointTest(unittest.TestCase):
    FEATURES = {"gale": {"lat": -5.4, "lon": 137.8}, "jezero": {"lat": 18.4, "lon": 77.5}}

    def test_site_uses_its_gazetteer_point(self):
        sites = {"gale": {}}
        self.assertEqual(site_point("gale", sites, self.FEATURES), {"lat": -5.4, "lon": 137.8})

    def test_anchor_replaces_the_gazetteer_point(self):
        sites = {"jezero": {"anchor": {"lat": 18.466, "lon": 77.4295}}}
        self.assertEqual(site_point("jezero", sites, self.FEATURES), {"lat": 18.466, "lon": 77.4295})

    def test_ring_is_centred_where_its_site_is_including_the_anchor(self):
        sites = {"jezero": {"anchor": {"lat": 18.466, "lon": 77.4295}}, "jezero-ring": {"centreOf": "jezero"}}
        self.assertEqual(site_point("jezero-ring", sites, self.FEATURES), {"lat": 18.466, "lon": 77.4295})


class FirstSourceTest(unittest.TestCase):
    def test_a_trek_source_that_keeps_failing_falls_through_to_the_next(self):
        from unittest import mock

        from tools import bake_site

        calls = []

        def fake_read_trek(zoom, bounds, size):
            calls.append(zoom)
            if zoom == 6:
                raise RuntimeError("tile row 32, column 113 failed: IncompleteRead")
            return "image at zoom 5"

        bounds = region_bounds(-5.4, 137.8, 800)
        sources = [{"type": "trek", "label": "z6", "zoom": 6}, {"type": "trek", "label": "z5", "zoom": 5}]
        with mock.patch.object(bake_site, "read_trek", fake_read_trek):
            image, note = bake_site.first_source("tint", sources, bounds, 256, "test")
        self.assertEqual(image, "image at zoom 5")
        self.assertEqual(calls, [6, 5])
        self.assertIn("zoom 5", note)


class FlattenBrightnessTest(unittest.TestCase):
    def test_evens_out_a_broad_brightness_ramp_and_keeps_fine_detail(self):
        from tools.bake_site import flatten_brightness

        size = 256
        x = np.linspace(0, 1, size, dtype=np.float32)
        ramp = np.tile(x * 1000, (size, 1))  # dark west, bright east, like a mosaic seam
        detail = ((np.indices((size, size)).sum(axis=0) % 2) * 100).astype(np.float32)  # pixel checkerboard
        out = flatten_brightness(ramp + detail, cells=8, strength=1.0)
        west, east = out[:, : size // 4].mean(), out[:, -size // 4 :].mean()
        self.assertLess(abs(east - west), 0.15 * 750)
        self.assertGreater(np.abs(out[100, 101] - out[100, 100]), 80)

    def test_strength_zero_changes_nothing(self):
        from tools.bake_site import flatten_brightness

        grid = np.random.default_rng(1).random((64, 64), dtype=np.float32)
        np.testing.assert_allclose(flatten_brightness(grid, cells=4, strength=0.0), grid)
