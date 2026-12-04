// T212 H (docs/VISUAL.md): her visual tools, the owner's only (not for household members or the demo).
//   photo_cleanup      the Photo library: doubles, blurry shots, and fixed copies (light, crop, straighten,
//                      denoise here; an AI touch-up on the GPU host). Photos themselves are never changed.
//   page_from_picture  a sketch or screenshot to a working page or app screen in a project
//   match_look         "make it look like this": a preview compared with a picture, then she changes the code
//   make_chart         charts and infographics from data or a Library table, in the project's brand kit
//   vision_check       screenshots of a project's preview compared with the approved look, layout problems
//   make_3d            Blender models, renders and product shots (where Blender is installed); image to 3D on the GPU host
//   print_ready        posters, cards and labels as print-ready PDFs (DPI, bleed, crop marks)
// GPU work asks first (it uses the owner's GPU time); with no GPU host it says the connect steps.
import type { AppContext } from '../chat.ts';
import { BuildError } from '../build/store.ts';
import { CONNECT_STEPS, type GpuConnectState } from '../gpu-host.ts';
import { photoLibraryOf } from '../photo-library.ts';
import { CHART_KINDS, CHART_SIZES, makeChart } from '../visual/charts.ts';
import { matchLook, matchText, pageFromPicture } from '../visual/from-picture.ts';
import { jobText, waitVisualJob, VisualError, type VisualJob } from '../visual/jobs.ts';
import { blurry, doubles, fixPhotos, lookStatus } from '../visual/photo-cleanup.ts';
import { FIX_NAMES } from '../visual/pixels.ts';
import { visualPrefs } from '../visual/prefs.ts';
import { makePrint, PRINT_PRESETS, printText } from '../visual/print.ts';
import { blenderJob, imageTo3d, PROPS, sendToBlender, SHAPES, threeDStatus } from '../visual/three-d.ts';
import { latestVision, runVision, visionText } from '../visual/vision-check.ts';
import type { Tool } from './types.ts';
import { ToolError } from './types.ts';

const WAIT_MS = 90_000;

const gpuText = (g: GpuConnectState): string => `${g.message}\nSetup steps:\n${CONNECT_STEPS.map((s, i) => `${i + 1}. ${s.text}`).join('\n')}\n(Settings → Models & usage → GPU (remote ComfyUI).)`;

const call = async <R>(f: () => Promise<R> | R): Promise<R> => {
  try {
    return await f();
  } catch (err) {
    if (err instanceof VisualError || err instanceof BuildError) throw new ToolError(err.message);
    throw err;
  }
};

async function jobOrGpu(app: AppContext, r: VisualJob | { gpu: GpuConnectState }, signal?: AbortSignal): Promise<string> {
  if ('gpu' in r) return gpuText(r.gpu);
  return jobText(await waitVisualJob(app, r.id, WAIT_MS, signal));
}

const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);

export function createVisualTools(getApp: () => AppContext): Tool[] {
  const on = () => {
    const app = getApp();
    return !app.member && !app.demo;
  };
  return [
    {
      spec: {
        name: 'photo_cleanup',
        description:
          'Tidy the Photo library (Our moments → Photos). action "status": how many photos are looked at, doubles and blurry ones. "doubles": groups of the same photo (same file, or the same picture at another size), the best one first. "blurry": photos under the sharpness line. "fix": fixed copies of photos (ids) into the Library: fixes light, crop (aspect optional), straighten, denoise on this server; engine "gpu" = an AI touch-up on the GPU host. The photos in the folder are never changed or deleted: tell the owner which ones to delete themselves.',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['status', 'doubles', 'blurry', 'fix'] },
            ids: { type: 'array', items: { type: 'number' }, description: 'fix: photo ids (at most 50).' },
            fixes: { type: 'array', items: { type: 'string', enum: [...FIX_NAMES] } },
            aspect: { type: 'string', enum: ['1:1', '4:3', '3:2', '16:9', '4:5'] },
            engine: { type: 'string', enum: ['cpu', 'gpu'] },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'auto',
      asksFirst: (a) => a.action === 'fix' && a.engine === 'gpu',
      changes: true,
      isAvailable: on,
      summarize: (a) => (a.action === 'fix' ? `Fix ${Array.isArray(a.ids) ? a.ids.length : 0} photo(s)${a.engine === 'gpu' ? ' (AI touch-up, GPU)' : ''}` : `Photo cleanup: ${String(a.action)}`),
      async run(args, ctx) {
        const app = getApp();
        const lib = photoLibraryOf(app);
        if (!lib.folder()) return 'No photo folder is set yet: Our moments → Photos → Pick a folder.';
        if (args.action === 'status') {
          const s = lookStatus(lib);
          return `${s.looked} of ${s.total} photos looked at${s.looking ? ' (still looking)' : ''}. ${doubles(lib).length} groups of doubles, ${blurry(lib, visualPrefs(app).blurLine).length} blurry photos.`;
        }
        if (args.action === 'doubles') {
          const g = doubles(lib).slice(0, 25);
          if (!g.length) return 'No doubles found.';
          return g.map((x) => `${x.kind === 'same' ? 'Same file' : 'Same picture'}: ${x.photos.map((p) => `#${p.id} ${p.folder ? `${p.folder}/` : ''}${p.name} (${p.w}×${p.h})${p.id === x.best ? ' [best]' : ''}`).join(', ')}`).join('\n');
        }
        if (args.action === 'blurry') {
          const b = blurry(lib, visualPrefs(app).blurLine).slice(0, 40);
          return b.length ? b.map((p) => `#${p.id} ${p.folder ? `${p.folder}/` : ''}${p.name} (sharpness ${Math.round(p.blur ?? 0)})`).join('\n') : 'No blurry photos found.';
        }
        if (args.action === 'fix') {
          const r = await call(() => fixPhotos(app, { ids: Array.isArray(args.ids) ? args.ids.map(Number) : [], fixes: (Array.isArray(args.fixes) ? args.fixes : []) as never, ...(args.aspect ? { aspect: String(args.aspect) } : {}), engine: args.engine === 'gpu' ? 'gpu' : 'cpu', conversationId: ctx.conversationId }));
          return jobOrGpu(app, r, ctx.signal);
        }
        throw new ToolError('Unknown action.');
      },
    },
    {
      spec: {
        name: 'page_from_picture',
        description:
          'Build a working web page or app screen in a project from a picture (a sketch, a whiteboard photo or a screenshot the owner sent: its upload id, or a Library picture). Starts a new chat of the project where you build it with the project\'s design system and brand kit.',
        parameters: {
          type: 'object',
          properties: {
            projectId: { type: 'number' },
            uploadId: { type: 'string', description: 'The picture the owner sent in chat.' },
            libraryId: { type: 'number' },
            what: { type: 'string', enum: ['page', 'screen'] },
            path: { type: 'string', description: 'Where it goes (about.html, src/screens/Settings.tsx); empty = you pick.' },
            note: { type: 'string' },
          },
          required: ['projectId'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      summarize: (a) => `Build a ${a.what === 'screen' ? 'screen' : 'page'} from a picture in project #${String(a.projectId)}`,
      async run(args) {
        const app = getApp();
        const r = await call(() => pageFromPicture(app, Number(args.projectId), { ...(args.uploadId ? { uploadId: String(args.uploadId) } : {}), ...(num(args.libraryId) ? { libraryId: num(args.libraryId) } : {}), what: args.what === 'screen' ? 'screen' : 'page', ...(args.path ? { path: String(args.path) } : {}), ...(args.note ? { note: String(args.note) } : {}) }));
        return `Started in the project chat ${r.conversationId}: the picture and what to build are there. Picture match #${r.match.id}.`;
      },
    },
    {
      spec: {
        name: 'match_look',
        description:
          '"Make it look like this": compare a running preview of a project (its /preview/... address) with a picture (upload id or Library picture), score how alike they are, and start a turn in the project chat to change the code until it matches.',
        parameters: {
          type: 'object',
          properties: {
            projectId: { type: 'number' },
            url: { type: 'string', description: 'The preview address, like /preview/<token>/about.html.' },
            uploadId: { type: 'string' },
            libraryId: { type: 'number' },
            phone: { type: 'boolean', description: 'Compare at phone width.' },
            note: { type: 'string' },
          },
          required: ['projectId', 'url'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: () => on() && Boolean(getApp().browsers),
      summarize: (a) => `Make ${String(a.url ?? 'the preview')} look like the picture`,
      async run(args) {
        const app = getApp();
        const r = await call(() => matchLook(app, Number(args.projectId), { url: String(args.url ?? ''), phone: args.phone === true, ...(args.uploadId ? { uploadId: String(args.uploadId) } : {}), ...(num(args.libraryId) ? { libraryId: num(args.libraryId) } : {}), ...(args.note ? { note: String(args.note) } : {}) }));
        return `${matchText(r.match)} The change is going on in chat ${r.conversationId}.`;
      },
    },
    {
      spec: {
        name: 'make_chart',
        description:
          'Make a chart or an infographic (SVG) from data: pasted CSV or "label: value" lines (data), rows, or a CSV/Excel file in the Library (libraryId). layout "infographic" adds a header, number tiles, notes and the source. With projectId it uses that project\'s brand kit (colours, fonts, logo) and also saves to brand/charts/. Saved to the Library.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            subtitle: { type: 'string' },
            kind: { type: 'string', enum: [...CHART_KINDS] },
            layout: { type: 'string', enum: ['chart', 'infographic'] },
            size: { type: 'string', enum: Object.keys(CHART_SIZES) },
            data: { type: 'string' },
            rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } }, description: 'First column = label.' },
            columns: { type: 'array', items: { type: 'string' } },
            libraryId: { type: 'number' },
            sheet: { type: 'string' },
            valueColumns: { type: 'array', items: { type: 'string' } },
            notes: { type: 'array', items: { type: 'string' } },
            source: { type: 'string' },
            unit: { type: 'string' },
            projectId: { type: 'number' },
          },
          required: ['title'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      summarize: (a) => `Make a ${a.layout === 'infographic' ? 'infographic' : 'chart'}: ${String(a.title ?? '').slice(0, 80)}`,
      async run(args) {
        const app = getApp();
        const m = await call(() => makeChart(app, args as never));
        return `The ${args.layout === 'infographic' ? 'infographic' : 'chart'} is in the Library (#${m.libraryId}): ${m.kind}, ${m.points} points, ${m.series} series${m.path ? `; also ${m.path} in the project` : ''}.`;
      },
    },
    {
      spec: {
        name: 'vision_check',
        description:
          'Look at a project\'s running preview like a person would: screenshots at desktop and phone width of its checked pages, compared with the approved look (the first run saves it), plus layout problems (sideways scrolling, overlaps, cut-off text, broken pictures). action "latest" reads the last check (it also runs by itself after each build); "run" checks now (needs the preview address).',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['latest', 'run'] },
            projectId: { type: 'number' },
            url: { type: 'string', description: 'run: the preview address /preview/<token>/.' },
          },
          required: ['action', 'projectId'],
        },
      },
      defaultPermission: 'auto',
      // "run" saves the approved look on its first run and keeps each result.
      changes: true,
      isAvailable: on,
      summarize: (a) => (a.action === 'run' ? `Vision check of project #${String(a.projectId)}` : `Read the vision check of project #${String(a.projectId)}`),
      async run(args) {
        const app = getApp();
        const pid = Number(args.projectId);
        if (args.action === 'run') {
          if (!app.browsers) throw new ToolError('The browser for screenshots is not ready on this server.');
          return visionText(await call(() => runVision(app, pid, String(args.url ?? ''))));
        }
        return visionText(await call(() => latestVision(app, pid)));
      },
    },
    {
      spec: {
        name: 'make_3d',
        description: `3D. action "status": is Blender installed, is a live Blender connected, ready props. "model": build a simple model in Blender (headless, on this server, 2 cores, time-limited) from a ready prop (${Object.keys(PROPS).join(', ')}) or parts (shape ${SHAPES.join('/')}, size [w,d,h], at [x,y,z], turn, colour #hex, metal, rough, text); saves a .glb, a .blend and pictures to the Library. "render" or "product": pictures of a Library 3D file (.glb/.gltf/.obj/.fbx/.stl) turned around, or a studio product shot. "live": the same parts sent to the Blender the owner has open (Blender MCP). "from_picture": image to 3D on the GPU host from a Library picture of a prop (a .glb). Only where Blender is installed for model/render/product.`,
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['status', 'model', 'render', 'product', 'live', 'from_picture'] },
            name: { type: 'string' },
            prop: { type: 'string', enum: Object.keys(PROPS) },
            parts: { type: 'array', items: { type: 'object' } },
            libraryId: { type: 'number', description: 'render/product: the 3D file; from_picture: the picture.' },
            angles: { type: 'number' },
            size: { type: 'number' },
            backdrop: { type: 'string' },
            transparent: { type: 'boolean' },
            projectId: { type: 'number' },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'auto',
      asksFirst: (a) => a.action === 'live' || a.action === 'from_picture',
      changes: true,
      isAvailable: on,
      summarize: (a) => (a.action === 'from_picture' ? `Image to 3D (GPU) from Library #${String(a.libraryId)}` : a.action === 'live' ? 'Send a model to the open Blender' : `3D: ${String(a.action)}${a.prop ? ` (${String(a.prop)})` : ''}`),
      async run(args, ctx) {
        const app = getApp();
        if (args.action === 'status') {
          const s = threeDStatus(app);
          return `Blender: ${s.blender.found ? 'installed' : 'not installed (Settings → Programs)'}. Live Blender: ${s.mcp ? `connected (${s.mcp})` : 'not connected'}. Ready props: ${s.props.map((p) => p.id).join(', ')}. Time limit: ${s.minutes} min.`;
        }
        if (args.action === 'live') return `Blender said: ${await call(() => sendToBlender(app, args as never, ctx.signal))}`;
        if (args.action === 'from_picture') return jobOrGpu(app, await call(() => imageTo3d(app, { libraryId: Number(args.libraryId), ...(args.name ? { name: String(args.name) } : {}), ...(num(args.projectId) ? { projectId: num(args.projectId) } : {}), conversationId: ctx.conversationId })), ctx.signal);
        const kind = args.action === 'render' || args.action === 'product' ? args.action : 'model';
        const j = await call(() => blenderJob(app, { ...(args as Record<string, unknown>), kind, conversationId: ctx.conversationId } as never));
        return jobText(await waitVisualJob(app, j.id, WAIT_MS, ctx.signal));
      },
    },
    {
      spec: {
        name: 'print_ready',
        description: `Make a print-ready PDF: a poster, card or label sheet at the printer's size with bleed (the picture runs past the cut), crop marks and a safe area for words; the picture's real DPI is checked (300 = print quality). preset: ${PRINT_PRESETS.map((p) => p.id).join(', ')}. A Library picture (libraryId) and/or words (title, lines). Saved to the Library.`,
        parameters: {
          type: 'object',
          properties: {
            preset: { type: 'string', enum: PRINT_PRESETS.map((p) => p.id) },
            libraryId: { type: 'number' },
            placement: { type: 'string', enum: ['fill', 'fit'] },
            landscape: { type: 'boolean' },
            title: { type: 'string' },
            lines: { type: 'array', items: { type: 'string' } },
            textAt: { type: 'string', enum: ['top', 'middle', 'bottom'] },
            cropMarks: { type: 'boolean' },
            count: { type: 'number', description: 'Labels: how many on the sheet.' },
            projectId: { type: 'number', description: 'Use this project\'s brand colours.' },
          },
          required: ['preset'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      summarize: (a) => `Make a print-ready PDF (${String(a.preset)})`,
      async run(args) {
        const app = getApp();
        const m = await call(() => makePrint(app, args as never));
        return printText(m);
      },
    },
  ];
}
