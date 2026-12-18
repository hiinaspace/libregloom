import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
# Campaign layouts must never slip into a shareable study on directory reuse.
if "--warehouse" in sys.argv[3:]:
    scenes = [root / "warehouse" / "room.json"]
else:
    scenes = sorted(p for p in root.glob("*/room.json") if p.parent.name != "warehouse")
template = Path("template.html").read_text()
template += "\n<!--\n" + Path(sys.argv[2]).read_text() + "\n-->\n"
bundle = (root / "viewer.js").read_text().replace("</script>", r"<\/script>")
(root / "index.html").write_text(
    template.replace(
        "ROOM_DATA",
        json.dumps({p.parent.name: json.loads(p.read_text()) for p in scenes}),
    ).replace("VIEWER_JS", bundle)
)
