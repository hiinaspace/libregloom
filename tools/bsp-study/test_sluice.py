"""Geometry checks for the optional Crossing study."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from crossing import architecture
from sections import Sections


class SluiceTest(unittest.TestCase):
    def test_same_cells_models_and_door_approaches(self):
        script = Path(__file__).with_name("crossing.py")
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "cells.json"

            def generate(*args):
                data = subprocess.check_output([sys.executable, script, target, *args])
                return json.loads(target.read_text()), data

            original, plain = generate()
            variant, decorated = generate("--sluice")
            loot_ids = [
                c.pop("models")["loot"]
                for c in variant
                if c["kind"] in ("chest", "coins")
            ]
            self.assertEqual(len(loot_ids), 4)
            self.assertEqual(len(set(loot_ids)), 4)
            bench = [i for i, c in enumerate(variant) if c["kind"] == "bench"]
            self.assertEqual(len(bench), 2)
            anchor = variant[bench[0]]
            self.assertEqual(anchor.pop("footprint"), bench)
            self.assertNotIn(anchor.pop("models")["obstacle"], loot_ids)
            rocks = [
                c.pop("models")["obstacle"] for c in variant if c["kind"] == "rock"
            ]
            self.assertEqual(len(set(rocks)), 2)
            mitered = [c for c in variant if c.pop("miter", False)]
            self.assertEqual([c["bounds"] for c in mitered], [[-26, -383, 232, -363]])
            self.assertEqual(original, variant)
            self.assertNotEqual(plain, decorated)
            self.assertEqual(plain, generate()[1])

    def test_gate_clearance_and_landmark(self):
        cells = []
        with patch("crossing.arcade") as arcade:
            architecture(cells, Sections(), sluice=True)
        self.assertEqual(len(arcade.call_args_list), 12)
        self.assertEqual(sum(c.kwargs["valve"] for c in arcade.call_args_list), 1)
        for call in arcade.call_args_list:
            x, z, u, v = call.args[0]
            if x == 232 and u == 248:
                center = -6 * 24 * 3**0.5
                self.assertTrue(v <= center - 24 or z >= center + 24)


if __name__ == "__main__":
    unittest.main()
