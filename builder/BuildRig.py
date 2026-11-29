"""Recreate an editable Barotrauma 3D reference rig from Rig.json inside Blender."""

import json
from pathlib import Path

import bpy
from mathutils import Vector


def blender_axis(point):
    x, y, z = point
    return Vector((x, -z, y))


def build(data):
    collection = bpy.data.collections.new("Barotrauma 3D reference")
    bpy.context.scene.collection.children.link(collection)
    body = bpy.data.armatures.new("Barotrauma3D")
    rig = bpy.data.objects.new("Barotrauma3D Rig", body)
    collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    rig.show_in_front = True
    bpy.ops.object.mode_set(mode="EDIT")
    by_name = {}
    for entry in data["bones"]:
        bone = body.edit_bones.new(entry["name"])
        bone.head = blender_axis(entry["head"])
        child = next((other for other in data["bones"] if other["parent"] == entry["name"]), None)
        tail = blender_axis(child["head"]) if child else bone.head + Vector((0, 0, .05))
        bone.tail = tail if (tail - bone.head).length > 1e-5 else bone.head + Vector((0, 0, .05))
        by_name[entry["name"]] = bone
    for entry in data["bones"]:
        if entry["parent"] in by_name:
            by_name[entry["name"]].parent = by_name[entry["parent"]]
    bpy.ops.object.mode_set(mode="OBJECT")

    faces = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    for entry in data["bones"]:
        if "bounds" not in entry:
            continue
        box = entry["bounds"]
        points = [blender_axis([box[axis + ((corner >> axis) & 1) * 3] for axis in range(3)]) for corner in range(8)]
        mesh = bpy.data.meshes.new(entry["name"] + " guide")
        mesh.from_pydata(points, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(entry["name"] + " guide", mesh)
        collection.objects.link(obj)
        obj.parent = rig
        obj.display_type = "WIRE"
        group = obj.vertex_groups.new(name=entry["name"])
        group.add(list(range(8)), 1, "REPLACE")
        modifier = obj.modifiers.new("Barotrauma 3D skin", "ARMATURE")
        modifier.object = rig
        for key, value in entry.get("extras", {}).items():
            obj[key] = value
        obj.select_set(True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1


def main():
    active = bpy.context.space_data
    script_path = getattr(getattr(active, "text", None), "filepath", "") or __file__
    path = Path(bpy.path.abspath(script_path)).with_name("Rig.json")
    build(json.loads(path.read_text(encoding="utf-8")))


if __name__ == "__main__":
    main()
