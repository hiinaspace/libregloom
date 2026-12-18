"""Keep cuttable sections and sliding panels as individually lightmapped BSP models."""

from contextlib import contextmanager, redirect_stdout
from io import StringIO

from brushes import Frame


class Sections:
    def __init__(self):
        self.models = []

    @contextmanager
    def model(self, cell, part):
        with redirect_stdout(StringIO()) as buf:
            yield
        cell.setdefault("models", {})[part] = len(self.models) + 1
        self.models.append((part, buf.getvalue()))

    def emit(self):
        for part, body in self.models:
            shadow = 0 if part in ("left", "right") else 1
            print(
                f'{{\n"classname" "func_wall"\n"_shadow" "{shadow}"\n"_minlight" "58"\n{body}}}'
            )

    def portal(self, d, theme):
        # Local U runs along the width of the opening.
        p = Frame(d["x"], -d["z"], *((1, 0) if d["across"] else (0, 1)))
        b = p.block
        stone = {"barrow": "cap", "eclipse": "marble", "cove": "basalt"}.get(
            theme, "post"
        )
        trim = "bronze" if theme == "cove" else "brass"
        with self.model(d, "frame"):
            if d["kind"] == "exit":
                b(0, 0, 23, 7, 0, 5, "beam")
                for side in [-1, 1]:
                    b(side * 19, 0, 4, 7, 5, 17, stone)
                    b(side * 19, 0, 4, 7, 17, 19, trim)
                return
            for side in [-1, 1]:
                u = side * 20
                b(u, 0, 3.6, 6, 0, 44, stone)
                for h in [0, 36]:
                    b(u, 0, 3.9, 7, h, h + 5, trim)
                b(u, 0, 3.8, 7, 5, 9, "iron")
            b(0, 0, 23.8, 7, 44, 51, stone)
            b(0, 0, 23.8, 7.5, 51, 53, trim)
            b(0, 0, 23.8, 7.5, 53, 56, stone)
            b(0, 0, 4, 8, 43, 54, trim)
            b(0, 0, 2, 8.5, 46, 50, "lamp")
        for side, part in [(-1, "left"), (1, "right")]:
            with self.model(d, part):
                b(side * 8, 0, 7.95, 2, 0.1, 43, "post")
                for h in [5, 33]:
                    b(side * 8, 0, 7.9, 2.6, h, h + 3, "iron")
                    for u in [4, 13]:
                        b(side * u, 0, 0.9, 3, h + 0.7, h + 2.3, trim)
                b(side * 1.2, 0, 1, 2.45, 1, 42, trim)
                b(side * 5, 0, 2.7, 2.8, 16, 24, "iron")
                b(side * 5, 0, 1.6, 3.3, 18, 22, trim)
