import unittest

import numpy as np

from tools.bake_global_elevation import prepare_global


class PrepareGlobalTest(unittest.TestCase):
    def test_nodata_is_filled_and_values_kept(self):
        grid = np.array([[1, -32768], [3, 4]], dtype=np.int16)
        out = prepare_global(grid, -32768)
        self.assertEqual(out.dtype, np.float32)
        self.assertEqual(out[0, 0], 1)
        self.assertEqual(out[1, 1], 4)
        self.assertFalse(np.isnan(out).any())
        self.assertNotEqual(out[0, 1], -32768)
