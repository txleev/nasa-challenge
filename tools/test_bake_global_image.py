import unittest

from PIL import Image

from tools.bake_global_image import grid_size, stitch, tile_url


class GridSize(unittest.TestCase):
    def test_zoom_0_is_two_tiles_by_one_and_each_zoom_doubles(self):
        self.assertEqual(grid_size(0), (2, 1))
        self.assertEqual(grid_size(4), (32, 16))
        self.assertEqual(grid_size(7), (256, 128))


class TileUrl(unittest.TestCase):
    def test_puts_row_before_column(self):
        url = tile_url(4, row=3, col=17)
        self.assertTrue(url.startswith("https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/"))
        self.assertTrue(url.endswith("/default/default028mm/4/3/17.jpg"))


class Stitch(unittest.TestCase):
    def test_places_each_tile_by_row_and_column(self):
        colours = {(0, 0): (255, 0, 0), (0, 1): (0, 255, 0), (1, 0): (0, 0, 255), (1, 1): (255, 255, 0)}
        tiles = {rc: Image.new("RGB", (4, 4), c) for rc, c in colours.items()}
        image = stitch(tiles, columns=2, rows=2, tile_size=4)
        self.assertEqual(image.size, (8, 8))
        self.assertEqual(image.getpixel((1, 1)), colours[(0, 0)])  # north-west
        self.assertEqual(image.getpixel((6, 1)), colours[(0, 1)])  # north-east
        self.assertEqual(image.getpixel((1, 6)), colours[(1, 0)])  # south-west
        self.assertEqual(image.getpixel((6, 6)), colours[(1, 1)])  # south-east

    def test_raises_when_a_tile_is_missing(self):
        with self.assertRaises(ValueError):
            stitch({(0, 0): Image.new("RGB", (4, 4))}, columns=2, rows=1, tile_size=4)

    def test_raises_when_a_tile_is_the_wrong_size(self):
        tiles = {(0, 0): Image.new("RGB", (4, 4)), (0, 1): Image.new("RGB", (5, 4))}
        with self.assertRaises(ValueError):
            stitch(tiles, columns=2, rows=1, tile_size=4)


if __name__ == "__main__":
    unittest.main()
