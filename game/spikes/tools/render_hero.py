"""Render the Spike hero: 8 directions x 2 poses to PNG frames.

Usage:
  blender --background --python render_hero.py -- --out "<abs dir>" [--size 256] [--engine CYCLES]

The hero is built procedurally (no external assets) so the pipeline is reproducible.
Frames are written as hero_d{0..7}_{idle|walk}.png with transparent background.
"""

import bpy
import math
import os
import sys
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    if name in argv:
        i = argv.index(name)
        if i + 1 < len(argv):
            return argv[i + 1]
    return default


OUT = os.path.abspath(arg("--out", os.path.join(os.path.dirname(__file__), "..", "assets", "frames")))
SIZE = int(arg("--size", "256"))
ENGINE = arg("--engine", "CYCLES")
os.makedirs(OUT, exist_ok=True)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, color, rough=0.55, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    if emit:
        bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emit
    return m


def add(obj, m):
    obj.data.materials.append(m)
    return obj


def cube(name, loc, scale, m, rot=(0, 0, 0), bevel=0.06):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        b = o.modifiers.new("bev", "BEVEL")
        b.width = bevel
        b.segments = 3
    return add(o, m)


def sphere(name, loc, r, m, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=32, ring_count=16, location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.ops.object.shade_smooth()
    return add(o, m)


def capsule(name, loc, r, length, m, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=length, vertices=24, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    add(o, m)
    bpy.ops.object.shade_smooth()
    for end in (-1, 1):
        s = sphere(name + "_cap", (0, 0, end * length / 2), r, m)
        s.parent = o
        s.location = (0, 0, end * length / 2)
    return o


def build_hero():
    outfit = mat("outfit", (0.14, 0.68, 0.42), 0.5)
    accent = mat("accent", (0.62, 0.95, 0.79), 0.35, 0.35)
    skin = mat("skin", (0.93, 0.78, 0.64), 0.65)
    hair = mat("hair", (0.09, 0.12, 0.16), 0.7)
    visor = mat("visor", (0.13, 0.83, 0.93), 0.2, 1.4)
    boots = mat("boots", (0.06, 0.09, 0.13), 0.5)
    dark = mat("dark", (0.10, 0.14, 0.18), 0.6)

    root = bpy.data.objects.new("hero_root", None)
    bpy.context.collection.objects.link(root)

    parts = []
    arms = []
    legs = []
    parts.append(cube("torso", (0, 0, 1.12), (0.58, 0.34, 0.76), outfit, bevel=0.12))
    parts.append(cube("belt", (0, 0, 0.78), (0.50, 0.30, 0.10), dark, bevel=0.03))
    parts.append(cube("emblem", (0, -0.185, 1.26), (0.20, 0.04, 0.20), accent, rot=(0, math.radians(45), 0), bevel=0.02))

    parts.append(sphere("head", (0, 0.02, 1.98), 0.33, skin))
    parts.append(sphere("hair", (0, 0.05, 2.16), 0.345, hair, scale=(1.02, 1.02, 0.82)))
    parts.append(cube("visor", (0, -0.285, 1.99), (0.46, 0.06, 0.16), visor, bevel=0.03))
    parts.append(sphere("ear_l", (-0.31, 0.02, 1.95), 0.075, skin))
    parts.append(sphere("ear_r", (0.31, 0.02, 1.95), 0.075, skin))

    for side in (-1, 1):
        pad = sphere("pad", (side * 0.44, 0, 1.44), 0.19, accent, scale=(1.0, 0.9, 0.75))
        parts.append(pad)
        arm = capsule("arm", (side * 0.44, 0, 1.16), 0.105, 0.62, outfit)
        parts.append(arm)
        arms.append(arm)
        hand = sphere("hand", (side * 0.44, 0, 0.82), 0.14, skin)
        parts.append(hand)
        leg = capsule("leg", (side * 0.17, 0, 0.44), 0.125, 0.60, dark)
        parts.append(leg)
        legs.append(leg)
        boot = cube("boot", (side * 0.17, -0.05, 0.10), (0.24, 0.42, 0.16), boots, bevel=0.05)
        parts.append(boot)

    for p in parts:
        p.parent = root

    return root, arms, legs


def pose(arms, legs, mode):
    ax = math.radians(28 if mode == "walk" else 6)
    lx = math.radians(30 if mode == "walk" else 0)
    arms[0].rotation_euler = (ax, 0, 0)
    arms[1].rotation_euler = (-ax, 0, 0)
    legs[0].rotation_euler = (-lx, 0, 0)
    legs[1].rotation_euler = (lx, 0, 0)


def setup_scene():
    sc = bpy.context.scene
    sc.render.engine = ENGINE
    if ENGINE == "CYCLES":
        sc.cycles.samples = 24
        sc.cycles.use_denoising = True
        sc.cycles.device = "CPU"
    elif ENGINE == "BLENDER_EEVEE_NEXT":
        sc.eevee.taa_render_samples = 32
    sc.render.resolution_x = SIZE
    sc.render.resolution_y = SIZE
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"

    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.06, 0.10, 0.12, 1)
    bg.inputs[1].default_value = 0.55
    sc.world = world

    # camera: 3/4 view
    cam_data = bpy.data.cameras.new("cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 2.9
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.collection.objects.link(cam)
    elev = math.radians(26)
    dist = 8.0
    cam.location = (0, -dist * math.cos(elev), 1.15 + dist * math.sin(elev))
    direction = Vector((0, 0, 1.15)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam

    key = bpy.data.lights.new("key", "AREA")
    key.energy = 900
    key.size = 5
    ko = bpy.data.objects.new("key", key)
    ko.location = (-3.2, -4.2, 5.2)
    ko.rotation_euler = (math.radians(35), 0, math.radians(-38))
    bpy.context.collection.objects.link(ko)

    rim = bpy.data.lights.new("rim", "AREA")
    rim.energy = 650
    rim.size = 4
    rim.color = (0.55, 1.0, 0.8)
    ro = bpy.data.objects.new("rim", rim)
    ro.location = (3.4, 3.6, 4.2)
    ro.rotation_euler = (math.radians(-40), 0, math.radians(135))
    bpy.context.collection.objects.link(ro)

    fill = bpy.data.lights.new("fill", "AREA")
    fill.energy = 260
    fill.size = 6
    fo = bpy.data.objects.new("fill", fill)
    fo.location = (3.0, -3.0, 2.0)
    fo.rotation_euler = (math.radians(70), 0, math.radians(45))
    bpy.context.collection.objects.link(fo)

    # freestyle outline
    sc.render.use_freestyle = True
    settings = sc.view_layers[0].freestyle_settings
    lineset = settings.linesets[0] if len(settings.linesets) else settings.linesets.new("spike-lines")
    lineset.select_silhouette = True
    lineset.select_border = True
    lineset.select_crease = True
    lineset.select_edge_mark = False
    style = bpy.data.linestyles.new("spike-ink")
    lineset.linestyle = style
    style.color = (0.02, 0.04, 0.05)
    style.thickness = 1.4


def main():
    clear()
    setup_scene()
    root, arms, legs = build_hero()

    only = arg("--only")
    bpy.context.view_layer.update()
    for d in range(8):
        if only is not None and int(only) != d:
            continue
        yaw = math.radians(45 * d)
        for mode in ("idle", "walk"):
            if only is not None and mode != "idle":
                continue
            root.rotation_euler = (0, 0, yaw)
            pose(arms, legs, mode)
            bpy.context.view_layer.update()
            sc = bpy.context.scene
            sc.render.filepath = os.path.join(OUT, f"hero_d{d}_{mode}.png")
            bpy.ops.render.render(write_still=True)
            print("WROTE", sc.render.filepath)


main()
