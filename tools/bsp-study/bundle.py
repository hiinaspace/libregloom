import sys
from pathlib import Path

root = Path(sys.argv[1])
template = Path("template.html").read_text()
template += "\n<!--\n" + Path(sys.argv[2]).read_text() + "\n-->\n"
bundle = (root / "viewer.js").read_text().replace("</script>", r"<\/script>")
(root / "index.html").write_text(
    template.replace("ROOM_DATA", (root / "room.json").read_text()).replace(
        "VIEWER_JS", bundle
    )
)
