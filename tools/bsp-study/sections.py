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
        p = Frame(d["x"], -d["z"], *d.get("axis", (1, 0) if d["across"] else (0, 1)))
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
            if theme in ("sunken", "vessel", "warehouse"):
                # Mortised lintels, salt-stained feet and lashings on the wreck.
                wreck = theme == "vessel"
                for side in (-1, 1):
                    u = side * 20
                    b(u, 0, 3.8, 6, 0, 54 if wreck else 49, "post")
                    b(u, 0, 4.2, 7, 0, 11, "tide" if not wreck else "hull")
                    for h in (12, 36, 40):
                        b(u, 0, 4, 6.6, h, h + 2, "cord" if wreck else "iron")
                b(0, 0, 26, 5, 44, 49, "beam")
                if wreck:
                    b(0, 0, 11, 3, 49, 52, "deck")
                    for u in (-20, 20):
                        b(u, 0, 4.1, 6.5, 50, 53, "cord")
                else:
                    for side in (-1, 1):
                        b(side * 13, 0, 13, 6.5, 49, 53, "beam", lean=-side * 4)
                    b(0, 0, 6, 7, 49, 55, "iron")
                b(0, 0, 3, 6.8, 41, 48, "lamp")
            elif theme == "eclipse":
                for side in (-1, 1):
                    u = side * 20
                    b(u, 0, 3.8, 7, 0, 62, "marble")
                    for h in (3, 39, 58):
                        b(u, 0, 4.4, 8, h, h + 3, "inlay")
                    b(side * 15, 0, 3, 6, 41, 55, "marble", lean=-side * 12)
                    b(side * 14, 0, 1.2, 6.5, 42, 55, "brass", lean=-side * 12)
                b(0, 0, 18, 5, 43.5, 59, "marble")
                b(0, 0, 3, 7, 50, 60, "brass")
                b(0, 0, 1.5, 7.5, 52, 58, "lamp")
            elif theme == "cove":
                for side in (-1, 1):
                    u = side * 20
                    b(u, 0, 3.7, 7, 0, 54, "basalt")
                    for h in (3, 33, 48):
                        b(u, 0, 4, 8, h, h + 5, "bronze")
                    b(u, 0, 1, 7.5, 14, 28, "lamp")
                b(0, 0, 18, 6, 44, 50, "iron")
                b(0, 0, 7, 8, 40, 54, "wheel", "bronze")
                b(0, 0, 1.5, 9, 45, 49, "brass")
            else:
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
                if theme == "eclipse":
                    b(side * 8, 0, 7.95, 2, 0.1, 43, "marble")
                    b(side * 1, 0, 0.8, 2.6, 1, 43, "brass")
                    b(side * 9, 0, 1, 2.5, 3, 20, "inlay", lean=-side * 7)
                    b(side * 2, 0, 1, 2.5, 20, 37, "inlay", lean=side * 7)
                    continue
                b(
                    side * 8,
                    0,
                    7.95,
                    2,
                    0.1,
                    43,
                    {"cove": "iron", "vessel": "stave"}.get(theme, "post"),
                )
                for h in [5, 33]:
                    b(side * 8, 0, 7.9, 2.6, h, h + 3, "iron")
                    for u in [4, 13]:
                        b(side * u, 0, 0.9, 3, h + 0.7, h + 2.3, trim)
                b(side * 1.2, 0, 1, 2.45, 1, 42, trim)
                b(side * 5, 0, 2.7, 2.8, 16, 24, "iron")
                b(side * 5, 0, 1.6, 3.3, 18, 22, trim)
