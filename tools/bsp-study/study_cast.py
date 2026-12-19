"""Bake the CC0 KayKit idle poses for the standalone Passages viewer."""

import sys
import tempfile
import zipfile

import bpy
from pathlib import Path

if not bpy.app.background or "--" not in sys.argv:
    raise SystemExit("Run in a fresh background Blender process with -- OUTPUT.zip")
target = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
kit = Path(__file__).resolve().parents[2] / "public/models/kit"
with (
    tempfile.TemporaryDirectory() as temp,
    zipfile.ZipFile(target, "x", zipfile.ZIP_DEFLATED) as archive,
):
    archive.write(kit / "CREDITS.md", "CREDITS.md")
    # Select a single loadout from each file's alternative props.
    # Converting at frame one freezes the skinned meshes in the idle pose.
    for name in [
        "barbarian",
        "mage",
        "knight",
        "rogue",
        "skeleton-minion",
        "skeleton-mage",
        "skeleton-warrior",
        "skeleton-rogue",
    ]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(kit / (name + ".glb")))
        bpy.context.scene.frame_set(1)
        bpy.ops.object.select_all(action="DESELECT")
        parts = [
            o
            for o in bpy.context.scene.objects
            if o.type == "MESH"
            and (
                any(m.type == "ARMATURE" for m in o.modifiers)
                or o.name.endswith(("_Hat", "_Helmet", "_Cape"))
                or o.name in {"1H_Axe", "1H_Sword", "Round_Shield", "Knife", "1H_Wand"}
            )
        ]
        for obj in parts:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = parts[0]
        bpy.ops.object.convert(target="MESH")
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        path = Path(temp) / (name + ".glb")
        bpy.ops.export_scene.gltf(
            filepath=str(path),
            use_selection=True,
            export_animations=False,
            export_skins=False,
        )
        archive.write(path, "models/" + path.name)
