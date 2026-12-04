// T212 H item I11 (docs/VISUAL.md "3D"): simple 3D models, renders and product shots with Blender, and
// image to 3D for game props on the GPU host.
//   Blender (only where it is installed; Settings → Programs installs it): she writes a small Python
//   script from a plain description (shapes, sizes, colours, or a ready prop like a crate or a barrel)
//   and Blender runs it headless here: CPU rendering (Cycles), at most 2 cores, a lower priority and a
//   time limit (Settings: Blender minutes), stoppable; the model (.glb and .blend) and the pictures go
//   to the Library. Renders and product shots take a model from the Library (.glb, .gltf, .obj, .fbx,
//   .stl), set a studio backdrop in the brand colour, three lights and a camera, and turn it around.
//   Blender's own tool server (the Blender MCP add-on, when it is connected in Settings → Tools) gets the
//   same script with "Send to Blender", so the model appears in the Blender he has open.
//   Image to 3D: a picture of a prop becomes a mesh (.glb) on the GPU host through the GPU queue (kind
//   3d): ComfyUI's Hunyuan3D 2 nodes, or his own image-to-3D workflow from the Image studio's library.
//   Never on this server's CPU; with no GPU host the page shows the Connect a GPU card.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { spawnCapped } from '../devloop/capped.ts';
import { gpuGate, type GpuGate } from '../gpu-queue.ts';
import type { GpuConnectState } from '../gpu-host.ts';
import type { ComfyWorkflow } from '../image-engines.ts';
import { checkText, checkWorkflow, objectInfo, optionsOf, queuePrompt, uploadPicture, waitRun, type ComfyFile, type ComfyHost } from '../imaging/comfy.ts';
import { ImagingStore } from '../imaging/store.ts';
import { netFetch, isLoopbackHost, privateLocalOn } from '../net-guard.ts';
import { workspaceOf } from '../platform/common.ts';
import { detect } from '../prereqs/detect.ts';
import { program } from '../prereqs/catalog.ts';
import { lookOf } from './charts.ts';
import { checkAfterUpload, keepInLibrary, startVisualJob, VisualError, type VisualJob } from './jobs.ts';
import { visualPrefs } from './prefs.ts';

export const SHAPES = ['cube', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'monkey', 'text'] as const;
export type Shape = (typeof SHAPES)[number];
export const MODEL_EXT = ['.glb', '.gltf', '.obj', '.fbx', '.stl'] as const;
export const THREE_D_LIMITS = { parts: 40, angles: 8, size: 2048, samples: 256, modelBytes: 200 * 1024 * 1024, cores: 2 } as const;

export interface Part {
  shape: Shape;
  /** Width, depth, height (Blender units, about metres). */
  size: [number, number, number];
  at: [number, number, number];
  /** Turn in degrees around x, y, z. */
  turn?: [number, number, number];
  colour: string;
  metal?: number;
  rough?: number;
  text?: string;
  name?: string;
}

/** Ready props for games (made of simple parts, so they stay low-poly and clean). */
export const PROPS: Record<string, { name: string; parts: Part[] }> = {
  crate: { name: 'Wooden crate', parts: [{ shape: 'cube', size: [1, 1, 1], at: [0, 0, 0.5], colour: '#9c6b3c', rough: 0.8 }, ...[-0.5, 0.5].flatMap((x) => [{ shape: 'cube' as const, size: [0.12, 1.04, 1.04] as [number, number, number], at: [x, 0, 0.5] as [number, number, number], colour: '#6e4a28', rough: 0.85 }]), { shape: 'cube', size: [1.04, 1.04, 0.12], at: [0, 0, 0.98], colour: '#6e4a28', rough: 0.85 }] },
  barrel: { name: 'Barrel', parts: [{ shape: 'cylinder', size: [0.9, 0.9, 1.2], at: [0, 0, 0.6], colour: '#8a5a32', rough: 0.8 }, ...[0.15, 0.6, 1.05].map((z) => ({ shape: 'torus' as const, size: [0.95, 0.95, 0.3] as [number, number, number], at: [0, 0, z] as [number, number, number], colour: '#4a4a4f', metal: 0.8, rough: 0.4 }))] },
  coin: { name: 'Gold coin', parts: [{ shape: 'cylinder', size: [1, 1, 0.12], at: [0, 0, 0.06], colour: '#e0b03a', metal: 1, rough: 0.25 }, { shape: 'torus', size: [0.95, 0.95, 0.2], at: [0, 0, 0.12], colour: '#c89a2a', metal: 1, rough: 0.3 }] },
  potion: { name: 'Potion bottle', parts: [{ shape: 'sphere', size: [0.8, 0.8, 0.8], at: [0, 0, 0.42], colour: '#c0392b', rough: 0.1 }, { shape: 'cylinder', size: [0.22, 0.22, 0.35], at: [0, 0, 0.9], colour: '#d6eaf8', rough: 0.1 }, { shape: 'cylinder', size: [0.26, 0.26, 0.12], at: [0, 0, 1.1], colour: '#7d5a3c', rough: 0.9 }] },
  chest: { name: 'Treasure chest', parts: [{ shape: 'cube', size: [1.4, 0.9, 0.7], at: [0, 0, 0.35], colour: '#7b4a26', rough: 0.8 }, { shape: 'cylinder', size: [0.9, 1.4, 0.5], at: [0, 0, 0.7], turn: [0, 90, 0], colour: '#8b5a2b', rough: 0.8 }, { shape: 'cube', size: [0.18, 0.06, 0.24], at: [0, -0.47, 0.62], colour: '#e0b03a', metal: 1, rough: 0.3 }] },
  tree: { name: 'Low-poly tree', parts: [{ shape: 'cylinder', size: [0.25, 0.25, 1], at: [0, 0, 0.5], colour: '#6b4226', rough: 0.9 }, { shape: 'cone', size: [1.2, 1.2, 1.4], at: [0, 0, 1.5], colour: '#2e7d32', rough: 0.8 }, { shape: 'cone', size: [0.9, 0.9, 1], at: [0, 0, 2.1], colour: '#388e3c', rough: 0.8 }] },
  rock: { name: 'Rock', parts: [{ shape: 'sphere', size: [1.2, 0.9, 0.6], at: [0, 0, 0.25], turn: [8, 4, 20], colour: '#7f8c8d', rough: 0.95 }, { shape: 'sphere', size: [0.6, 0.5, 0.4], at: [0.45, 0.2, 0.15], turn: [0, 10, 40], colour: '#95a5a6', rough: 0.95 }] },
  table: { name: 'Table', parts: [{ shape: 'cube', size: [1.6, 0.9, 0.08], at: [0, 0, 0.75], colour: '#a0703e', rough: 0.6 }, ...[[-0.7, -0.38], [0.7, -0.38], [-0.7, 0.38], [0.7, 0.38]].map(([x, y]) => ({ shape: 'cylinder' as const, size: [0.08, 0.08, 0.72] as [number, number, number], at: [x, y, 0.36] as [number, number, number], colour: '#7a5230', rough: 0.6 }))] },
};

export interface BlenderAsk {
  /** model: build from parts or a prop; render: a Library model turned around; product: a studio shot. */
  kind: 'model' | 'render' | 'product';
  name?: string;
  prop?: string;
  parts?: Part[];
  /** A Library 3D file (render, product). */
  libraryId?: number;
  /** How many pictures around it (1-8). */
  angles?: number;
  /** Square picture size in pixels (256-2048). */
  size?: number;
  /** Render quality (Cycles samples, 8-256). */
  samples?: number;
  /** The backdrop colour (#rrggbb); a project's brand background when projectId is given. */
  backdrop?: string;
  transparent?: boolean;
  projectId?: number;
  conversationId?: string;
}

// ------------------------------------------------------------------------------- finding Blender

export const blenderDeps: {
  find: () => string | undefined;
  /** Runs Blender (capped, time-limited); tests put a stand-in here that writes the files. */
  run: (bin: string, args: string[], o: { cwd: string; timeoutMs: number; signal: AbortSignal }) => Promise<{ code: number | null; out: string; stoppedBy?: 'time' | 'stop' }>;
} = {
  find: () => {
    const env = process.env;
    const plat = process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux';
    const d = detect(program('blender'), {
      platform: plat,
      pathVar: env.PATH ?? env.Path ?? '',
      vars: { ProgramFiles: env.ProgramFiles, 'ProgramFiles(x86)': env['ProgramFiles(x86)'], LOCALAPPDATA: env.LOCALAPPDATA, USERPROFILE: env.USERPROFILE, HOME: env.HOME ?? env.USERPROFILE ?? homedir() },
      exists: (f) => {
        try {
          return statSync(f).isFile();
        } catch {
          return false;
        }
      },
      list: (dir) => readdirSync(dir),
    });
    return d.found ? d.path : undefined;
  },
  run: async (bin, args, o) => {
    const c = spawnCapped(bin, args, { cwd: o.cwd, cores: THREE_D_LIMITS.cores, timeoutMs: o.timeoutMs, signal: o.signal });
    let out = '';
    c.child.stdout?.on('data', (b: Buffer) => (out = (out + b.toString('utf8')).slice(-32_000)));
    c.child.stderr?.on('data', (b: Buffer) => (out = (out + b.toString('utf8')).slice(-32_000)));
    const code = await c.exited;
    const why = c.stoppedBy();
    return { code, out, ...(why ? { stoppedBy: why } : {}) };
  },
};

/** The Blender tool server (MCP) that is connected, if any: one that offers execute_blender_code. */
export function blenderMcp(app: AppContext): { name: string; call: (code: string, signal: AbortSignal) => Promise<string> } | undefined {
  const servers = (app.settings.get() as { mcpServers?: { name: string }[] }).mcpServers ?? [];
  for (const s of servers) {
    const c = app.mcp?.get(s.name);
    if (c && c.status === 'ready' && c.tools.some((t) => t.name === 'execute_blender_code')) return { name: s.name, call: (code, signal) => c.callTool('execute_blender_code', { code }, signal) };
  }
  return undefined;
}

export interface ThreeDStatus {
  blender: { found: boolean; path?: string };
  mcp: string | null;
  props: { id: string; name: string }[];
  minutes: number;
}
export function threeDStatus(app: AppContext): ThreeDStatus {
  const path = blenderDeps.find();
  return { blender: { found: Boolean(path), ...(path ? { path } : {}) }, mcp: blenderMcp(app)?.name ?? null, props: Object.entries(PROPS).map(([id, p]) => ({ id, name: p.name })), minutes: visualPrefs(app).blenderMinutes };
}

// ------------------------------------------------------------------------------- the script

const HEX = /^#[0-9a-f]{6}$/i;
const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const vec = (v: unknown, lo: number, hi: number, d: [number, number, number]): [number, number, number] => (Array.isArray(v) && v.length === 3 ? (v.map((x, i) => num(x, lo, hi, d[i])) as [number, number, number]) : d);

/** Parts checked and kept in range (a part with an unknown shape is dropped). */
export function cleanParts(raw: unknown): Part[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, THREE_D_LIMITS.parts)
    .filter((p) => p && (SHAPES as readonly string[]).includes(String((p as Part).shape)))
    .map((x) => {
      const p = x as Part;
      return {
        shape: p.shape,
        size: vec(p.size, 0.01, 100, [1, 1, 1]),
        at: vec(p.at, -100, 100, [0, 0, 0]),
        turn: vec(p.turn, -360, 360, [0, 0, 0]),
        colour: HEX.test(String(p.colour)) ? String(p.colour) : '#b0b0b0',
        metal: num(p.metal, 0, 1, 0),
        rough: num(p.rough, 0, 1, 0.5),
        ...(p.shape === 'text' ? { text: String(p.text ?? 'Text').replace(/[^\p{L}\p{N} .,!?&'-]/gu, '').slice(0, 40) || 'Text' } : {}),
        ...(p.name ? { name: String(p.name).replace(/[^\w -]/g, '').slice(0, 40) } : {}),
      };
    });
}

/** The spec Blender's script reads (JSON in a file next to it; no code from the request ever runs). */
export interface BlenderSpec {
  kind: 'model' | 'render' | 'product';
  name: string;
  parts: Part[];
  model?: string;
  angles: number;
  size: number;
  samples: number;
  backdrop: string;
  transparent: boolean;
}

/**
 * The one fixed Python script. It reads the spec, builds or imports, lights and frames it, renders with
 * Cycles on the CPU (2 threads) and exports. Nothing in the spec is run as code.
 */
export const BLENDER_SCRIPT = String.raw`import bpy, sys, json, math, os
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
spec = json.load(open(argv[0], encoding='utf-8'))
out = argv[1]
made = []
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def rgba(h):
    h = h.lstrip('#')
    return (lin(int(h[0:2], 16) / 255), lin(int(h[2:4], 16) / 255), lin(int(h[4:6], 16) / 255), 1.0)

def material(name, colour, metal=0.0, rough=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    if b:
        b.inputs['Base Color'].default_value = rgba(colour)
        b.inputs['Metallic'].default_value = metal
        b.inputs['Roughness'].default_value = rough
    return m

def part(p, i):
    s = p['shape']
    if s == 'cube': bpy.ops.mesh.primitive_cube_add(size=1)
    elif s == 'sphere': bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, segments=48, ring_count=24)
    elif s == 'cylinder': bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=1, vertices=48)
    elif s == 'cone': bpy.ops.mesh.primitive_cone_add(radius1=0.5, depth=1, vertices=48)
    elif s == 'torus': bpy.ops.mesh.primitive_torus_add(major_radius=0.45, minor_radius=0.05)
    elif s == 'plane': bpy.ops.mesh.primitive_plane_add(size=1)
    elif s == 'monkey': bpy.ops.mesh.primitive_monkey_add(size=1)
    elif s == 'text':
        bpy.ops.object.text_add()
        t = bpy.context.object
        t.data.body = p.get('text', 'Text')
        t.data.extrude = 0.05
        t.data.align_x = 'CENTER'
        t.data.align_y = 'CENTER'
    o = bpy.context.object
    o.name = p.get('name') or ('%s %d' % (s, i + 1))
    o.scale = p['size']
    o.location = p['at']
    o.rotation_euler = [math.radians(a) for a in p.get('turn', [0, 0, 0])]
    o.data.materials.append(material(o.name + ' material', p['colour'], p.get('metal', 0), p.get('rough', 0.5)))
    if s in ('sphere', 'cylinder', 'cone', 'torus', 'monkey'):
        bpy.ops.object.shade_smooth()
    return o

def load(path):
    ext = os.path.splitext(path)[1].lower()
    if ext in ('.glb', '.gltf'): bpy.ops.import_scene.gltf(filepath=path)
    elif ext == '.fbx': bpy.ops.import_scene.fbx(filepath=path)
    elif ext == '.obj':
        if hasattr(bpy.ops.wm, 'obj_import'): bpy.ops.wm.obj_import(filepath=path)
        else: bpy.ops.import_scene.obj(filepath=path)
    elif ext == '.stl':
        if hasattr(bpy.ops.wm, 'stl_import'): bpy.ops.wm.stl_import(filepath=path)
        else: bpy.ops.import_mesh.stl(filepath=path)
    else: raise Exception('unsupported model file ' + ext)

if spec['kind'] == 'model':
    for i, p in enumerate(spec['parts']): part(p, i)
else:
    load(spec['model'])

meshes = [o for o in scene.objects if o.type in ('MESH', 'CURVE', 'FONT')]
if not meshes: raise Exception('nothing to render')
bpy.context.view_layer.update()
lo = Vector((1e9, 1e9, 1e9)); hi = Vector((-1e9, -1e9, -1e9))
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
        hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
size = max((hi - lo).length, 0.001)
if spec['kind'] != 'model':
    # Imported models: scaled to about 2 units and stood on the floor at the middle.
    k = 2.0 / size
    roots = [o for o in scene.objects if o.parent is None]
    centre = (lo + hi) / 2
    for o in roots:
        o.location = (o.location - Vector((centre.x, centre.y, lo.z))) * k
        o.scale = o.scale * k
    bpy.context.view_layer.update()
    lo = (lo - Vector((centre.x, centre.y, lo.z))) * k
    hi = (hi - Vector((centre.x, centre.y, lo.z))) * k
    size = 2.0
centre = (lo + hi) / 2
radius = size / 2

# The studio: floor and backdrop in one colour, three area lights, a camera looking at the middle.
back = spec['backdrop']
bpy.ops.mesh.primitive_plane_add(size=radius * 40, location=(centre.x, centre.y, min(lo.z, 0)))
floor = bpy.context.object
floor.name = 'Studio floor'
floor.data.materials.append(material('Studio', back, 0, 0.9))
world = bpy.data.worlds.new('Studio') if not scene.world else scene.world
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get('Background')
if bg:
    bg.inputs[0].default_value = rgba(back)
    bg.inputs[1].default_value = 0.6

def light(name, loc, energy, sz):
    d = bpy.data.lights.new(name, 'AREA')
    d.energy = energy * radius * radius * 4
    d.size = sz * radius
    o = bpy.data.objects.new(name, d)
    scene.collection.objects.link(o)
    o.location = loc
    t = o.constraints.new('TRACK_TO')
    t.target = target
    return o

target = bpy.data.objects.new('Look here', None)
scene.collection.objects.link(target)
target.location = centre
light('Key light', (centre.x + radius * 3, centre.y - radius * 3, centre.z + radius * 3.5), 220, 3)
light('Fill light', (centre.x - radius * 3.5, centre.y - radius * 2, centre.z + radius * 1.5), 70, 4)
light('Rim light', (centre.x, centre.y + radius * 4, centre.z + radius * 3), 160, 2.5)
cam_d = bpy.data.cameras.new('Camera')
cam_d.lens = 50
cam = bpy.data.objects.new('Camera', cam_d)
scene.collection.objects.link(cam)
scene.camera = cam
tc = cam.constraints.new('TRACK_TO')
tc.target = target
dist = radius / math.sin(math.radians(19.8)) * 1.25

r = scene.render
r.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = int(spec['samples'])
try: scene.cycles.use_denoising = True
except Exception: pass
r.threads_mode = 'FIXED'
r.threads = 2
r.resolution_x = int(spec['size'])
r.resolution_y = int(spec['size'])
r.resolution_percentage = 100
r.film_transparent = bool(spec['transparent'])
r.image_settings.file_format = 'PNG'
if spec['transparent']: floor.hide_render = True

n = max(1, int(spec['angles']))
for i in range(n):
    a = math.radians(-35 + 360.0 * i / n)
    cam.location = (centre.x + dist * math.sin(a), centre.y - dist * math.cos(a), centre.z + dist * 0.45)
    r.filepath = os.path.join(out, 'view-%d.png' % (i + 1))
    bpy.ops.render.render(write_still=True)
    made.append(r.filepath)

if spec['kind'] == 'model':
    floor.select_set(False)
    for o in scene.objects: o.select_set(o in meshes)
    p = os.path.join(out, 'model.glb')
    bpy.ops.export_scene.gltf(filepath=p, export_format='GLB', use_selection=True)
    made.append(p)
p = os.path.join(out, 'scene.blend')
bpy.ops.wm.save_as_mainfile(filepath=p)
made.append(p)
print('SARA_RESULT ' + json.dumps({'files': [os.path.basename(f) for f in made]}))
`;

/** The script for a live Blender (Blender MCP): the parts built into a new collection, nothing rendered or saved. */
export function liveScript(parts: Part[], name: string): string {
  const spec = JSON.stringify({ parts, name });
  return [
    'import bpy, json, math',
    `spec = json.loads(${JSON.stringify(spec)})`,
    "col = bpy.data.collections.new(spec['name'] or 'Model')",
    'bpy.context.scene.collection.children.link(col)',
    "def lin(c):\n    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4",
    "def rgba(h):\n    h = h.lstrip('#')\n    return (lin(int(h[0:2], 16) / 255), lin(int(h[2:4], 16) / 255), lin(int(h[4:6], 16) / 255), 1.0)",
    "adders = {'cube': lambda: bpy.ops.mesh.primitive_cube_add(size=1), 'sphere': lambda: bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5), 'cylinder': lambda: bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=1), 'cone': lambda: bpy.ops.mesh.primitive_cone_add(radius1=0.5, depth=1), 'torus': lambda: bpy.ops.mesh.primitive_torus_add(major_radius=0.45, minor_radius=0.05), 'plane': lambda: bpy.ops.mesh.primitive_plane_add(size=1), 'monkey': lambda: bpy.ops.mesh.primitive_monkey_add(size=1), 'text': lambda: bpy.ops.object.text_add()}",
    "for i, p in enumerate(spec['parts']):",
    "    adders[p['shape']]()",
    '    o = bpy.context.object',
    "    if p['shape'] == 'text': o.data.body = p.get('text', 'Text')",
    "    o.name = p.get('name') or ('%s %d' % (p['shape'], i + 1))",
    "    o.scale = p['size']; o.location = p['at']; o.rotation_euler = [math.radians(a) for a in p.get('turn', [0, 0, 0])]",
    "    m = bpy.data.materials.new(o.name + ' material'); m.use_nodes = True",
    "    b = m.node_tree.nodes.get('Principled BSDF')",
    "    if b: b.inputs['Base Color'].default_value = rgba(p['colour']); b.inputs['Metallic'].default_value = p.get('metal', 0); b.inputs['Roughness'].default_value = p.get('rough', 0.5)",
    '    o.data.materials.append(m)',
    '    for c in list(o.users_collection): c.objects.unlink(o)',
    '    col.objects.link(o)',
    "print('made %d parts in %s' % (len(spec['parts']), col.name))",
  ].join('\n');
}

/** The checked spec for a Blender run (a Library model is copied into the run folder first). */
export function blenderSpec(app: AppContext, a: BlenderAsk): { spec: BlenderSpec; modelFile?: { name: string; bytes: Buffer } } {
  const kind = a.kind === 'render' || a.kind === 'product' ? a.kind : 'model';
  const look = a.projectId ? lookOf(app, a.projectId) : undefined;
  const backdrop = HEX.test(String(a.backdrop ?? '')) ? String(a.backdrop) : look?.colors.surface ?? '#e9ecef';
  let parts: Part[] = [];
  let name = String(a.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  let modelFile: { name: string; bytes: Buffer } | undefined;
  if (kind === 'model') {
    const prop = a.prop ? PROPS[String(a.prop).toLowerCase()] : undefined;
    if (a.prop && !prop) throw new VisualError(`There is no ready prop "${String(a.prop)}". Ready ones: ${Object.keys(PROPS).join(', ')}.`);
    parts = prop ? prop.parts : cleanParts(a.parts);
    if (!parts.length) throw new VisualError('Say what to build: a ready prop, or parts (shapes with sizes, places and colours).');
    name ||= prop?.name ?? 'Model';
  } else {
    const doc = a.libraryId !== undefined ? app.library?.get(Number(a.libraryId)) : undefined;
    if (!doc) throw new VisualError('Pick a 3D file from the Library (.glb, .gltf, .obj, .fbx or .stl).', 404);
    const ext = extname(doc.name).toLowerCase();
    if (!(MODEL_EXT as readonly string[]).includes(ext)) throw new VisualError('That file is not a 3D model Blender can open here (.glb, .gltf, .obj, .fbx or .stl).');
    const bytes = app.library!.file(doc);
    if (!bytes || bytes.length > THREE_D_LIMITS.modelBytes) throw new VisualError('That model file is missing or too big.');
    modelFile = { name: `model${ext}`, bytes };
    name ||= doc.name.replace(/\.[^.]+$/, '');
  }
  const angles = Math.round(num(a.angles, 1, THREE_D_LIMITS.angles, kind === 'render' ? 4 : kind === 'product' ? 3 : 2));
  const size = Math.round(num(a.size, 256, THREE_D_LIMITS.size, kind === 'product' ? 1600 : 1024));
  const samples = Math.round(num(a.samples, 8, THREE_D_LIMITS.samples, kind === 'product' ? 96 : 48));
  return { spec: { kind, name, parts, angles, size, samples, backdrop, transparent: a.transparent === true }, ...(modelFile ? { modelFile } : {}) };
}

/** Runs Blender headless as a job: pictures and the model into the Library (and the project's assets/3d/). */
export function blenderJob(app: AppContext, a: BlenderAsk): VisualJob {
  if (app.member || app.demo) throw new VisualError('Only the owner of this server can use this.', 403);
  const bin = blenderDeps.find();
  if (!bin) throw new VisualError('Blender is not installed on this server. Install it in Settings → Programs, then try again.', 409);
  const { spec, modelFile } = blenderSpec(app, a);
  const minutes = visualPrefs(app).blenderMinutes;
  const label = `Blender: ${spec.kind === 'model' ? 'model' : spec.kind === 'render' ? 'render' : 'product shot'} of ${spec.name}`;
  return startVisualJob(app, { kind: 'blender', label, timeoutMs: minutes * 60_000 + 10_000, ...(a.conversationId ? { conversationId: a.conversationId } : {}) }, async (io) => {
    const dir = mkdtempSync(join(tmpdir(), 'sara-blender-'));
    try {
      const out = join(dir, 'out');
      mkdirSync(out);
      const runSpec: BlenderSpec & { model?: string } = { ...spec };
      if (modelFile) {
        writeFileSync(join(dir, modelFile.name), modelFile.bytes);
        runSpec.model = join(dir, modelFile.name);
      }
      writeFileSync(join(dir, 'spec.json'), JSON.stringify(runSpec));
      writeFileSync(join(dir, 'make.py'), BLENDER_SCRIPT);
      io.step(`Blender is working (at most ${minutes} min, 2 cores)…`, 0.1);
      const r = await blenderDeps.run(bin, ['-b', '--factory-startup', '-noaudio', '-t', String(THREE_D_LIMITS.cores), '--python', join(dir, 'make.py'), '--', join(dir, 'spec.json'), out], { cwd: dir, timeoutMs: minutes * 60_000, signal: io.signal });
      if (r.stoppedBy === 'time') throw new VisualError(`Blender took longer than ${minutes} minutes and was stopped. Use fewer angles, a smaller size or less quality.`);
      if (io.signal.aborted) return {};
      const files = readdirSync(out);
      if (r.code !== 0 || !files.some((f) => f.endsWith('.png'))) throw new VisualError(`Blender did not finish: ${blenderError(r.out)}`);
      io.step('Saving…', 0.9);
      const keep = files.filter((f) => /\.(png|glb|blend)$/i.test(f)).sort();
      const ws = projectWorkspace(app, a.projectId);
      const slug = spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'model';
      for (const f of keep) {
        const bytes = readFileSync(join(out, f));
        if (f.endsWith('.blend') && bytes.length > 50 * 1024 * 1024) continue;
        const nice = f === 'model.glb' ? `${spec.name}.glb` : f === 'scene.blend' ? `${spec.name}.blend` : `${spec.name} ${f.replace('view-', 'view ').replace('.png', '')}.png`;
        io.made(keepInLibrary(app, nice, bytes, `${label}: ${f}.`));
        if (ws) {
          try {
            mkdirSync(join(ws, 'assets', '3d', slug), { recursive: true });
            copyFileSync(join(out, f), join(ws, 'assets', '3d', slug, f));
          } catch {
            /* the Library copy is enough */
          }
        }
      }
      return { note: ws ? `Also in the project's assets/3d/${slug}/.` : '' };
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
    }
  });
}

function projectWorkspace(app: AppContext, projectId?: number): string | undefined {
  if (!projectId) return undefined;
  const p = app.planner?.projects().find((x) => x.id === Number(projectId) && !x.builtin);
  return p ? workspaceOf(app, p) : undefined;
}

/** The useful line of Blender's output when it failed. */
export function blenderError(out: string): string {
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const hit = [...lines].reverse().find((l) => /^(Error|Exception|RuntimeError|ValueError|TypeError)|Traceback|unsupported model/i.test(l) && !/^Traceback/.test(l));
  return (hit ?? lines[lines.length - 1] ?? 'no output').slice(0, 300);
}

/** "Send to Blender": the parts built in the Blender he has open, through its tool server. */
export async function sendToBlender(app: AppContext, a: Pick<BlenderAsk, 'prop' | 'parts' | 'name'>, signal: AbortSignal = AbortSignal.timeout(60_000)): Promise<string> {
  const mcp = blenderMcp(app);
  if (!mcp) throw new VisualError('No Blender tool server is connected. Add the Blender MCP add-on in Settings → Tools and press Connect in Blender.', 409);
  const prop = a.prop ? PROPS[String(a.prop).toLowerCase()] : undefined;
  const parts = prop ? prop.parts : cleanParts(a.parts);
  if (!parts.length) throw new VisualError('Say what to build: a ready prop, or parts.');
  const name = String(a.name ?? prop?.name ?? 'Model').slice(0, 60);
  const said = await mcp.call(liveScript(parts, name), signal);
  return String(said ?? '').slice(0, 500);
}

// ------------------------------------------------------------------------------- image to 3D (GPU host)

/** ComfyUI's own Hunyuan3D 2 nodes: picture → mesh → GLB. */
export function hunyuanWorkflow(checkpoint: string, image: string, seed: number, o: { steps?: number; octree?: number } = {}): ComfyWorkflow {
  return {
    '1': { class_type: 'ImageOnlyCheckpointLoader', inputs: { ckpt_name: checkpoint } },
    '2': { class_type: 'LoadImage', inputs: { image } },
    '3': { class_type: 'CLIPVisionEncode', inputs: { clip_vision: ['1', 1], image: ['2', 0], crop: 'center' } },
    '4': { class_type: 'Hunyuan3Dv2Conditioning', inputs: { clip_vision_output: ['3', 0] } },
    '5': { class_type: 'EmptyLatentHunyuan3Dv2', inputs: { resolution: 3072, batch_size: 1 } },
    '6': { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 1 } },
    '7': { class_type: 'KSampler', inputs: { model: ['6', 0], positive: ['4', 0], negative: ['4', 1], latent_image: ['5', 0], seed, steps: o.steps ?? 30, cfg: 5, sampler_name: 'euler', scheduler: 'normal', denoise: 1 } },
    '8': { class_type: 'VAEDecodeHunyuan3D', inputs: { samples: ['7', 0], vae: ['1', 2], num_chunks: 8000, octree_resolution: o.octree ?? 256 } },
    '9': { class_type: 'VoxelToMeshBasic', inputs: { voxel: ['8', 0], threshold: 0.6 } },
    '10': { class_type: 'SaveGLB', inputs: { mesh: ['9', 0], filename_prefix: 'sara-3d/prop' } },
  } as unknown as ComfyWorkflow;
}

/** The owner's own workflow with the picture put into its first Load Image node. */
export function fillImageWorkflow(wf: ComfyWorkflow, image: string): ComfyWorkflow {
  const copy = JSON.parse(JSON.stringify(wf)) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  const load = Object.values(copy).find((n) => n?.class_type === 'LoadImage');
  if (!load) throw new VisualError('That workflow has no Load Image node to put the picture in.');
  load.inputs.image = image;
  return copy as unknown as ComfyWorkflow;
}

export interface To3dAsk {
  libraryId: number;
  /** A library workflow (Image studio → Workflows) to use instead of the built-in Hunyuan3D 2 graph. */
  workflowId?: number;
  name?: string;
  projectId?: number;
  conversationId?: string;
}
export interface To3dDeps {
  gpu?: GpuGate;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
}

/** Image to 3D on the GPU host (kind 3d in the GPU queue). `{gpu}` when no host is connected. */
export async function imageTo3d(app: AppContext, a: To3dAsk, deps: To3dDeps = {}): Promise<VisualJob | { gpu: GpuConnectState }> {
  if (app.member || app.demo) throw new VisualError('Only the owner of this server can use this.', 403);
  const doc = app.library?.get(Number(a.libraryId));
  const bytes = doc ? app.library!.file(doc) : undefined;
  if (!doc || !bytes || !/\.(png|jpe?g|webp)$/i.test(doc.name)) throw new VisualError('Pick a picture of the prop from the Library (PNG, JPEG or WebP), on a plain background if you can.', 404);
  if (bytes.length > 20 * 1024 * 1024) throw new VisualError('That picture is too big to send (over 20 MB).');
  const own = a.workflowId ? new ImagingStore(app.store.db, app.now).workflow(Number(a.workflowId)) : undefined;
  if (a.workflowId && !own) throw new VisualError('That workflow is not in the library.', 404);
  const gate = deps.gpu ?? gpuGate(app.settings, { vault: app.vault });
  const ready = await gate.ready('3d');
  if (!ready.ok) return { gpu: ready.state };
  const name = String(a.name ?? '').trim().slice(0, 60) || doc.name.replace(/\.[^.]+$/, '');
  return startVisualJob(app, { kind: 'to3d', label: `Image to 3D: ${name}`, timeoutMs: 90 * 60_000, ...(a.conversationId ? { conversationId: a.conversationId } : {}) }, async (io) => {
    io.step('Waiting for the GPU host…', 0.05);
    let glb: Buffer | undefined;
    await gate.run({ kind: '3d', label: `Image to 3D: ${name}`.slice(0, 120), source: 'to3d', payload: { libraryId: Number(a.libraryId), ...(a.workflowId ? { workflowId: Number(a.workflowId) } : {}), name }, signal: io.signal }, async (slot) => {
      if (privateLocalOn()) {
        let local = false;
        try {
          local = isLoopbackHost(new URL(slot.host).hostname);
        } catch {
          local = false;
        }
        if (!local) throw new VisualError('"Nothing leaves this computer" is on and the GPU host is another computer, so the picture is not sent there.');
      }
      const h: ComfyHost = { base: slot.host, ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}), ...(deps.pollMs ? { pollMs: deps.pollMs } : {}) };
      io.step('Sending the picture…', 0.1);
      const info = await objectInfo(h, slot.signal);
      const image = await uploadPicture(h, bytes, `prop-${Date.now()}.${bytes[0] === 0x89 ? 'png' : 'jpg'}`, 'sara-3d', slot.signal);
      let wf: ComfyWorkflow;
      if (own) wf = fillImageWorkflow(own.workflow, image);
      else {
        const ckpt = optionsOf(info, 'ImageOnlyCheckpointLoader', 'ckpt_name').find((x) => /hunyuan3d/i.test(x));
        if (!ckpt && 'ImageOnlyCheckpointLoader' in info) throw new VisualError('ComfyUI on the GPU host has no Hunyuan3D 2 model. Put hunyuan3d-dit-v2 (or v2 mini) in its models/checkpoints folder, or pick your own image-to-3D workflow.');
        wf = hunyuanWorkflow(ckpt ?? 'hunyuan3d-dit-v2_fp16.safetensors', image, Math.floor(Math.random() * 2 ** 31));
      }
      const c = checkAfterUpload(checkWorkflow(info, wf), image);
      if (!c.ok) throw new VisualError(`${checkText(c)} Or pick your own image-to-3D workflow from the Image studio's library.`);
      const id = await queuePrompt(h, c.workflow, slot.signal);
      slot.setPromptId(id);
      io.step('Making the mesh on the GPU host…', 0.3);
      const files = await waitRun(h, id, slot.signal);
      glb = await fetchMesh(h, files, slot.signal, deps.fetch);
    });
    if (!glb) throw new VisualError('The GPU host sent no mesh back.');
    io.step('Saving…', 0.95);
    io.made(keepInLibrary(app, `${name}.glb`, glb, `A 3D model (GLB) made from the picture "${doc.name}" on the GPU host.`));
    const ws = projectWorkspace(app, a.projectId);
    if (ws) {
      try {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'prop';
        mkdirSync(join(ws, 'assets', '3d'), { recursive: true });
        writeFileSync(join(ws, 'assets', '3d', `${slug}.glb`), glb);
      } catch {
        /* the Library copy is enough */
      }
    }
    return { note: blenderDeps.find() ? 'Render it in Image studio → 3D to see it from every side.' : '' };
  });
}

/** The first mesh file (.glb, .gltf, .obj) a finished run saved, fetched from ComfyUI. */
async function fetchMesh(h: ComfyHost, files: ComfyFile[], signal: AbortSignal, f?: To3dDeps['fetch']): Promise<Buffer> {
  const m = files.find((x) => /\.(glb|gltf|obj)$/i.test(x.filename));
  if (!m) throw new VisualError('ComfyUI finished but the workflow saved no 3D file: check it ends in Save GLB.');
  const base = h.base.replace(/\/+$/, '');
  const res = await (f ?? netFetch)(`${base}/view?${new URLSearchParams({ filename: m.filename, subfolder: m.subfolder, type: m.type })}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
  if (!res.ok) throw new VisualError(`ComfyUI couldn't send the 3D file (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 12 || buf.length > THREE_D_LIMITS.modelBytes) throw new VisualError('The 3D file from ComfyUI is empty or too big.');
  return buf;
}

/** Run again after a restart (a GPU queue review row). */
export function resumeTo3d(app: AppContext, p: Record<string, unknown>): Promise<unknown> {
  return imageTo3d(app, { libraryId: Number(p.libraryId), ...(p.workflowId ? { workflowId: Number(p.workflowId) } : {}), ...(p.name ? { name: String(p.name) } : {}) });
}
