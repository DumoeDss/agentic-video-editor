# A beat-keyed toon flythrough for an instrumental part of a song: the camera flies down a street of
# blocks between giant glyphs, speeding up on every downbeat; flat colors with outlines (Blender's Workbench
# renderer: fast, the same look in every Blender version). Renders a PNG sequence to put into the film as a
# video clip (see references/06-3d.md). Optional: ave and the rest of the skill never need Blender.
#
#   blender -b --factory-startup -P flythrough.py -- --analysis analysis.json --t0 79.2 --t1 86.6 \
#       --out renders/fly --words 群,青 --font C:/Windows/Fonts/YuGothB.ttc [--res 50] [--frames 0] [--seed 3]
#       [--sky #0b1a4a --ground #14307a --block #1f4fa3 --glyph #ffe2c4 --line #070d24]
#
# --analysis: the JSON of `ave beats <song> --write analysis.json` (its "beats" and "downbeats" are read);
# --t0/--t1: the song seconds of the shot (frame 1 = t0); --frames N renders only the first N frames (a test);
# --res: percent of 1920x1080.
import argparse
import json
import math
import os
import random
import sys

import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument('--analysis', required=True)
ap.add_argument('--t0', type=float, required=True)
ap.add_argument('--t1', type=float, required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--words', default='光')
ap.add_argument('--font', default='')
ap.add_argument('--res', type=int, default=50)
ap.add_argument('--fps', type=int, default=30)
ap.add_argument('--frames', type=int, default=0)
ap.add_argument('--seed', type=int, default=3)
ap.add_argument('--sky', default='#0b1a4a')
ap.add_argument('--ground', default='#14307a')
ap.add_argument('--block', default='#1f4fa3')
ap.add_argument('--glyph', default='#ffe2c4')
ap.add_argument('--line', default='#070d24')
a = ap.parse_args(argv)


def rgb(h):
    h = h.lstrip('#')
    # Workbench colors are linear: convert from sRGB so the hex shows as written
    return tuple(((int(h[i:i + 2], 16) / 255) / 12.92 if int(h[i:i + 2], 16) / 255 <= 0.04045 else (((int(h[i:i + 2], 16) / 255) + 0.055) / 1.055) ** 2.4) for i in (0, 2, 4))


an = json.load(open(a.analysis, encoding='utf-8'))
downs = [t for t in an.get('downbeats', []) if a.t0 - 0.01 <= t <= a.t1]
nf = int(math.ceil((a.t1 - a.t0) * a.fps - 1e-6))
random.seed(a.seed)

# ---- an empty scene, Workbench: flat colors, outlines, soft shadows
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1920, 1080, a.res
sc.render.fps = a.fps
sc.frame_start, sc.frame_end = 1, nf if a.frames <= 0 else min(nf, a.frames)
sh = sc.display.shading
sh.light = 'FLAT'
sh.color_type = 'OBJECT'
sh.show_object_outline = True
sh.object_outline_color = rgb(a.line)
sh.show_shadows = True
sh.shadow_intensity = 0.35
sh.background_type = 'VIEWPORT'
sh.background_color = rgb(a.sky)
sc.display.light_direction = (0.4, -0.3, 0.85)
sc.render.image_settings.file_format = 'PNG'
sc.view_settings.view_transform = 'Standard'


def box(name, loc, size, color):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = (size[0] / 2, size[1] / 2, size[2] / 2)
    o.color = (*rgb(color), 1)
    return o


# ---- the street: ground, two rows of blocks, glyph monoliths along the way
length = 40 + (a.t1 - a.t0) * 26
box('ground', (0, length / 2, -0.5), (60, length + 80, 1), a.ground)
y = 0.0
while y < length + 30:
    for side in (-1, 1):
        w = random.uniform(3, 6)
        h = random.uniform(4, 16)
        shade = random.uniform(0.75, 1.0)
        c = '#%02x%02x%02x' % tuple(int(int(a.block.lstrip('#')[i:i + 2], 16) * shade) for i in (0, 2, 4))
        box('b', (side * random.uniform(7, 10), y, h / 2), (w, random.uniform(4, 7), h), c)
    y += random.uniform(5, 8)
words = [w for w in a.words.split(',') if w]
font = bpy.data.fonts.load(a.font) if a.font and os.path.exists(a.font) else None
for i, w in enumerate(words):
    cu = bpy.data.curves.new('glyph', type='FONT')
    cu.body = w
    if font:
        cu.font = font
    cu.extrude = 0.6
    cu.size = 9
    cu.align_x = 'CENTER'
    ob = bpy.data.objects.new('glyph', cu)
    bpy.context.collection.objects.link(ob)
    ob.location = ((-1) ** i * 3.5, 25 + i * (length / max(1, len(words))), 1)
    ob.rotation_euler = (math.radians(90), 0, 0)
    ob.color = (*rgb(a.glyph), 1)

# ---- the camera: a speed that jumps on every downbeat and settles; the position is its running sum
cam_data = bpy.data.cameras.new('cam')
cam_data.lens = 24
cam = bpy.data.objects.new('cam', cam_data)
bpy.context.collection.objects.link(cam)
sc.camera = cam


def speed(t):
    v = 18.0
    for d in downs:
        if t >= d:
            v += 16.0 * math.exp(-(t - d) / 0.35)
    return v


pos = 0.0
for f in range(1, nf + 1):
    t = a.t0 + (f - 1) / a.fps
    pos += speed(t) / a.fps
    shake = 0.0
    for d in downs:
        if 0 <= t - d < 0.4:
            shake += 0.25 * math.exp(-(t - d) / 0.12) * math.sin((t - d) * 70)
    cam.location = (math.sin(t * 0.7) * 1.2, pos, 2.2 + shake)
    cam.rotation_euler = (math.radians(86), 0, math.radians(math.sin(t * 0.5) * 3))
    cam.keyframe_insert('location', frame=f)
    cam.keyframe_insert('rotation_euler', frame=f)
# keys on every frame: no interpolation surprises between them
if cam.animation_data and cam.animation_data.action:
    try:
        from bpy_extras import anim_utils
        cb = anim_utils.action_get_channelbag_for_slot(cam.animation_data.action, cam.animation_data.action_slot)
        curves = cb.fcurves
    except Exception:
        curves = getattr(cam.animation_data.action, 'fcurves', [])
    for fc in curves:
        for k in fc.keyframe_points:
            k.interpolation = 'LINEAR'

os.makedirs(a.out, exist_ok=True)
sc.render.filepath = os.path.join(os.path.abspath(a.out), 'f_')
bpy.ops.render.render(animation=True)
print(f'rendered frames {sc.frame_start}-{sc.frame_end} of {nf} to {os.path.abspath(a.out)} (f_0001.png …), {len(downs)} downbeats keyed')
