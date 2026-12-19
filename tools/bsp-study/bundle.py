import base64
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
# Campaign layouts must never slip into a shareable study on directory reuse.
if "--crypt" in sys.argv[3:]:
    scenes = [root / "crypt" / "room.json"]
elif "--camp" in sys.argv[3:]:
    scenes = [root / "camp" / "room.json"]
elif "--warehouse" in sys.argv[3:]:
    scenes = [root / "warehouse" / "room.json"]
elif "--chambers" in sys.argv[3:]:
    scenes = [
        root / name / "room.json"
        for name in ("sunken", "barrow", "cove", "eclipse", "vessel")
    ]
else:
    public = {"crossing", "tomb", "deck", "landing", "woods", "cave"}
    scenes = sorted(p for p in root.glob("*/room.json") if p.parent.name in public)
template = Path("template.html").read_text()
if "--crypt" in sys.argv[3:]:
    for unit, file in [
        ("Cultist", "ritualist"),
        ("Night", "night"),
        ("Earth", "earth"),
        ("Frost", "frost"),
    ]:
        data = base64.b64encode(Path(file + ".png").read_bytes()).decode("ascii")
        template = template.replace(
            "<script>VIEWER_JS",
            f'<img hidden data-unit="{unit}" src="data:image/png;base64,{data}"><script>VIEWER_JS',
        )
template += "\n<!--\n" + Path(sys.argv[2]).read_text() + "\n-->\n"
bundle = (root / "viewer.js").read_text().replace("</script>", r"<\/script>")
(root / "index.html").write_text(
    template.replace(
        "ROOM_DATA",
        json.dumps({p.parent.name: json.loads(p.read_text()) for p in scenes}),
    ).replace("VIEWER_JS", bundle)
)
