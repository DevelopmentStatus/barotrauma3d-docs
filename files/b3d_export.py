"""Export Blender objects as Barotrauma 3D models (docs/extending.md).

Run from Blender's Text Editor (or `blender file.blend --background --python b3d_export.py -- <mode> <out.glb>`)
with the objects to export selected. Edit MODE and OUTPUT below when running from the Text Editor.

Modes
  item  - one held/placed item: Barotrauma3D/Models/Items/<identifier>/<identifier>.glb, or any path named by a
          b3d_model attribute. The selected meshes are joined into ONE mesh with ONE material, which must use an
          image texture. The renderer fits the model to the item's sprite, so only proportions matter:
          Blender X = the sprite's width, Z = its height, -Y = toward the viewer (depth).
  props - prop pieces: Barotrauma3D/Models/Props/<Anything>.glb. Every selected mesh is a piece named after its
          object (map items to it with b3d_prop / <Prop>, or name it after the item identifier). Sizes are metres
          (sprite px x item scale x 0.01); the origin is the centre of the sprite's front on the wall plane, and the
          piece sticks out along -Y (positive Z in the game). Custom properties become glTF extras.
          Use a manifest <Prop> with mount and zoffset to configure placement in Barotrauma 3D 0.1.4 or later.

The script checks what the renderer will refuse (no texture, several materials, unapplied negative scale) and
prints what it wrote. Nothing in the scene is changed: work happens on temporary copies.
"""

import os
import sys

import bpy

MODE = "item"          # "item" or "props"
OUTPUT = "//export.glb"  # "//" is the .blend file's folder


def fail(message):
    raise SystemExit(f"b3d_export: {message}")


def args():
    if "--" in sys.argv:
        rest = sys.argv[sys.argv.index("--") + 1:]
        if len(rest) >= 2:
            return rest[0], rest[1]
    return MODE, OUTPUT


def texture_of(material):
    if material is None or not material.use_nodes:
        return None
    for node in material.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image is not None:
            return node.image
    return None


def check_mesh(ob):
    if ob.type != "MESH":
        fail(f"{ob.name} is a {ob.type}, not a mesh.")
    if any(s < 0 for s in ob.scale):
        print(f"b3d_export: note: {ob.name} has a negative scale; it is applied on export, check its normals.")
    materials = [slot.material for slot in ob.material_slots if slot.material is not None]
    if not materials:
        fail(f"{ob.name} has no material. Give it one with an Image Texture.")
    for material in materials:
        if texture_of(material) is None:
            fail(f"material {material.name} on {ob.name} has no Image Texture node; the renderer needs a texture.")
    return materials


def export(path, extras):
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_extras=extras,
                              export_apply=True, export_yup=True, export_image_format="AUTO",
                              export_animations=False, export_skins=False)


def select_only(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def export_item(selected, path):
    materials = set()
    for ob in selected:
        materials.update(check_mesh(ob))
    if len(materials) != 1:
        fail(f"an item model needs exactly one material; the selection uses {len(materials)} "
             f"({', '.join(sorted(m.name for m in materials))}). Bake them into one texture first.")
    # Work on copies: join them, apply rotation and scale, export, then delete the copy.
    copies = []
    for ob in selected:
        copy = ob.copy()
        copy.data = ob.data.copy()
        bpy.context.collection.objects.link(copy)
        copies.append(copy)
    select_only(copies)
    if len(copies) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    try:
        select_only([joined])
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        tris = sum(len(p.vertices) - 2 for p in joined.data.polygons)
        export(path, extras=False)
        print(f"b3d_export: item model with {tris} triangles -> {path}")
    finally:
        mesh = joined.data
        bpy.data.objects.remove(joined, do_unlink=True)
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
        select_only(selected)


def export_props(selected, path):
    names = set()
    for ob in selected:
        check_mesh(ob)
        if ob.name in names:
            fail(f"two pieces are named {ob.name}.")
        names.add(ob.name)
    select_only(selected)
    export(path, extras=True)
    print(f"b3d_export: {len(selected)} prop pieces ({', '.join(sorted(names))}) -> {path}")


def main():
    mode, output = args()
    path = bpy.path.abspath(output)
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    selected = [ob for ob in bpy.context.selected_objects]
    if not selected:
        fail("select the objects to export first.")
    if bpy.context.object is not None and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    if mode == "item":
        export_item(selected, path)
    elif mode == "props":
        export_props(selected, path)
    else:
        fail(f"unknown mode {mode!r}; use item or props.")


main()
