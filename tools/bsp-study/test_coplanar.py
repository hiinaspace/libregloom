import base64
import unittest

import numpy as np

from coplanar import conflicts


def mesh(a, b):
    def encoded(tri):
        return base64.b64encode(
            np.pad(np.asarray(tri, dtype="<f4"), ((0, 0), (0, 4))).tobytes()
        )

    return {"stone": encoded(a), "trim": encoded(b)}


class CoplanarTest(unittest.TestCase):
    def test_rotated_overlapping_depth_band(self):
        a = np.array([[0, 0, 0], [4, 0, 4], [0, 4, 0]])
        b = a + [1.01, 1, 1]
        hits = conflicts(mesh(a, b))
        self.assertAlmostEqual(hits["stone", "trim"], 2 * np.sqrt(2), places=4)
        self.assertFalse(conflicts(mesh(a, b), 0.001))

    def test_adjacent_and_backfacing(self):
        a = [[0, 0, 0], [4, 0, 0], [0, 0, 4]]
        b = [[4, 0, 0], [4, 0, 4], [0, 0, 4]]
        self.assertFalse(conflicts(mesh(a, b)))
        self.assertFalse(conflicts(mesh(a, a[::-1])))

    def test_slight_slope(self):
        a = [[0, 0, 0], [20, 0, 0], [0, 20, 0]]
        b = [[0, 0, 0], [20, 0, 0.08], [0, 20, 0]]
        self.assertAlmostEqual(
            conflicts(mesh(a, b), 0.02)[("stone", "trim")], 87.5, places=4
        )
