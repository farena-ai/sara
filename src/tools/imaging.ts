// T212 D (docs/IMAGE_STUDIO.md): her tools for the Image studio, the owner's only (never members, kids or
// the demo). Anything that draws or trains uses the GPU host, so it asks first (the Allow card) and goes
// through the GPU queue; with no GPU host she says how to connect one instead.
//   image_make        a picture from words, a style, a character, a project's brand, or a library workflow
//   image_studio      what is there: the GPU host, styles, characters, workflows, trainings (reads only)
//   workflow_check    is a library workflow ready on the GPU host (missing nodes and models)?
//   character_save    keep a character (words, reference pictures, how it is held); or her own look
//   character_sheet   draw a character's reference sheet
//   style_train       start a training the owner prepared WITH consent in Image studio → Train a style
//   brand_kit         a project's brand kit: read, change, write brand/ into the workspace
//   app_assets        icons in every size, splash screens, store screenshots, sprite sheets
import type { AppContext } from '../chat.ts';
import { assetRuns, assetsText, ICON_SETS, makeIcons, makeScreenshots, makeSplash, makeSpriteSheet, SPLASH_SIZES, type IconSet, type SplashSize } from '../imaging/assets.ts';
import { brandText, getBrand, saveBrand, writeBrandFiles } from '../imaging/brand.ts';
import { characterLine, companionCharacter, saveCharacter } from '../imaging/characters.ts';
import { checkText } from '../imaging/comfy.ts';
import { SIZE_NAMES } from '../imaging/recipes.ts';
import { studioFor, type StudioJob } from '../imaging/studio.ts';
import { trainingLine } from '../imaging/train.ts';
import { workflowLine } from '../imaging/workflows.ts';
import { findProject, PlatformError } from '../platform/common.ts';
import { SHOT_SIZES, type ShotSize } from '../platform/store-helper.ts';
import type { Tool, ToolContext } from './types.ts';
import { ToolError } from './types.ts';

const byName = <T extends { id: number; name: string }>(list: T[], v: unknown): T | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const s = String(v).trim();
  return list.find((x) => String(x.id) === s.replace(/^#/, '')) ?? list.find((x) => x.name.toLowerCase() === s.toLowerCase());
};

export function createImagingTools(getApp: () => AppContext): Tool[] {
  const studio = () => studioFor(getApp());
  const on = () => {
    const app = getApp();
    return Boolean(!app.member && !app.demo && studio());
  };
  const need = () => {
    const s = studio();
    if (!s) throw new ToolError('The Image studio is the owner’s.');
    return s;
  };
  const guard = async <R>(f: () => Promise<R> | R): Promise<R> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof PlatformError) throw new ToolError(err.message);
      throw err;
    }
  };
  /** Waits a while, shows the pictures in the chat, and says where they are. */
  const finish = async (job: StudioJob, ctx: ToolContext, ms: number) => {
    const s = need();
    const j = await s.wait(job.id, ms, ctx.signal);
    const text = s.jobText(j);
    const app = getApp();
    if (j.status === 'done' && ctx.saveImage && ctx.attachImage) {
      for (const id of j.libraryIds.slice(0, 4)) {
        const doc = app.library?.get(id);
        const b = doc ? app.library!.file(doc) : undefined;
        if (b) ctx.attachImage(ctx.saveImage(b));
      }
    }
    return text;
  };
  return [
    {
      spec: {
        name: 'image_make',
        description:
          'Make a picture in the Image studio on the GPU host the owner connected (ComfyUI), or with OpenAI images for words-only pictures (engine "openai"). Can use a style preset (style), a saved character so the same face and outfit stay (character), a project whose brand colours to use (project), or a ComfyUI workflow from his library (workflow). Saved in the Library and Image studio → History. Never anything sexual involving minors; explicit only where adult mode allows it, and never from a real photo.',
        parameters: {
          type: 'object',
          properties: {
            prompt: { type: 'string', description: 'What the picture shows.' },
            style: { type: 'string', description: 'A style preset name or id (image_studio lists them).' },
            character: { type: 'string', description: 'A character name or id.' },
            project: { type: 'string', description: 'A project name or id: its brand kit colours go in.' },
            workflow: { type: 'string', description: 'A library workflow name or id to draw with.' },
            size: { type: 'string', enum: SIZE_NAMES },
            count: { type: 'number', description: '1-4 pictures.' },
            engine: { type: 'string', enum: ['comfyui', 'openai'] },
          },
          required: ['prompt'],
        },
      },
      defaultPermission: 'ask',
      isAvailable: on,
      summarize: (a) => `Make a picture${a.character ? ` of ${String(a.character)}` : ''}: ${String(a.prompt ?? '').slice(0, 100)}`,
      async run(args, ctx) {
        const s = need();
        const app = getApp();
        const style = byName(s.store.styles(), args.style);
        if (args.style && !style) throw new ToolError(`There is no style "${String(args.style)}". Styles: ${s.store.styles().map((x) => x.name).join(', ') || 'none yet'}.`);
        const character = byName(s.store.characters(), args.character);
        if (args.character && !character) throw new ToolError(`There is no character "${String(args.character)}". Characters: ${s.store.characters().map((x) => x.name).join(', ') || 'none yet'}.`);
        const workflow = byName(s.store.workflows(), args.workflow);
        if (args.workflow && !workflow) throw new ToolError(`There is no workflow "${String(args.workflow)}" in the library.`);
        const project = args.project ? await guard(() => findProject(app, args.project, ctx.conversationId)) : undefined;
        const r = await s.make({ prompt: String(args.prompt ?? ''), engine: args.engine === 'openai' ? 'openai' : 'comfyui', ...(style ? { styleId: style.id } : {}), ...(character ? { characterId: character.id } : {}), ...(workflow ? { workflowId: workflow.id } : {}), ...(project ? { projectId: project.id } : {}), ...((SIZE_NAMES as string[]).includes(String(args.size)) ? { size: args.size as never } : {}), ...(args.count ? { count: Number(args.count) } : {}), ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}) });
        if ('gpu' in r) return `${r.gpu.message} Connect it in Settings → Models & usage → GPU (remote ComfyUI). Words-only pictures can also be made with OpenAI images (engine "openai") when an OpenAI key is set.`;
        return finish(r, ctx, 4 * 60_000);
      },
    },
    {
      spec: {
        name: 'image_studio',
        description: 'What the Image studio has: show "status" (is a GPU host connected, its models and nodes), "styles", "characters", "workflows" (his ComfyUI workflow library) or "trainings" (trained styles).',
        parameters: { type: 'object', properties: { show: { type: 'string', enum: ['status', 'styles', 'characters', 'workflows', 'trainings'] } }, required: ['show'] },
      },
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      isAvailable: on,
      summarize: (a) => `Image studio: ${String(a.show ?? 'status')}`,
      async run(args) {
        const s = need();
        const show = String(args.show ?? 'status');
        if (show === 'styles') return s.store.styles().map((x) => `#${x.id} ${x.name}${x.words ? `: ${x.words}` : ''}${x.lora ? ` (LoRA ${x.lora})` : ''}`).join('\n') || 'No styles yet.';
        if (show === 'characters') return s.store.characters().map(characterLine).join('\n') || 'No characters yet.';
        if (show === 'workflows') return s.store.workflows().map(workflowLine).join('\n') || 'The workflow library is empty.';
        if (show === 'trainings') return s.store.trainings().map(trainingLine).join('\n') || 'No styles trained yet.';
        const st = await s.status(true);
        if (st.gpu) return `${st.gpu.message} Connect it in Settings → Models & usage → GPU (remote ComfyUI).${st.openai ? ' OpenAI images can still make words-only pictures.' : ''}`;
        if (st.why) return st.why === 'private' ? '"Nothing leaves this computer" is on and the GPU host is another computer.' : `The GPU host is connected but ComfyUI did not answer: ${st.why}`;
        return `GPU host ${st.host?.device ?? st.host?.url ?? ''}: ${st.checkpoints.length} picture models (${st.checkpoint ?? 'none'} is used), ${st.loras.length} LoRAs, IP-Adapter ${st.ipadapter ? 'installed' : 'not installed'}, LoRA training nodes ${st.training ? 'installed' : 'not installed'}.${st.openai ? ' OpenAI images also available.' : ''}`;
      },
    },
    {
      spec: { name: 'workflow_check', description: 'Check a workflow from his library against the GPU host: missing nodes and models, in plain words.', parameters: { type: 'object', properties: { workflow: { type: 'string', description: 'Name or id.' } }, required: ['workflow'] } },
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      isAvailable: on,
      summarize: (a) => `Check workflow ${String(a.workflow ?? '')}`,
      async run(args) {
        const s = need();
        const w = byName(s.store.workflows(), args.workflow);
        if (!w) throw new ToolError(`There is no workflow "${String(args.workflow)}" in the library.`);
        const r = await s.checkSaved(w.id);
        return 'gpu' in r ? r.gpu.message : checkText(r);
      },
    },
    {
      spec: {
        name: 'character_save',
        description: 'Keep a character for consistent pictures (companions, game art): name, description, outfit, reference pictures (Library ids) and how the look is held (method: reference = IP-Adapter from the main picture, lora = a LoRA file, words = words and a fixed seed). from_her_look: true makes her own character from her current look.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            outfit: { type: 'string' },
            pictures: { type: 'array', items: { type: 'number' }, description: 'Library picture ids, the main one first.' },
            method: { type: 'string', enum: ['reference', 'lora', 'words'] },
            lora: { type: 'string', description: 'method lora: the LoRA file as ComfyUI lists it.' },
            from_her_look: { type: 'boolean' },
          },
        },
      },
      defaultPermission: 'auto',
      isAvailable: on,
      summarize: (a) => (a.from_her_look ? 'Make her own character from her look' : `Keep the character ${String(a.name ?? '')}`),
      async run(args) {
        const s = need();
        const app = getApp();
        if (args.from_her_look) return `Saved: ${characterLine(companionCharacter(app, s.store))}`;
        const had = byName(s.store.characters(), args.name);
        const c = saveCharacter(app, s.store, { ...(had ? { id: had.id } : {}), name: args.name, ...(args.description !== undefined ? { description: args.description } : {}), ...(args.outfit !== undefined ? { outfit: args.outfit } : {}), ...(Array.isArray(args.pictures) ? { refs: args.pictures } : {}), ...(args.method ? { method: args.method } : {}), ...(args.lora !== undefined ? { lora: args.lora } : {}) });
        return `Saved: ${characterLine(c)}. A reference sheet keeps it steadier: character_sheet.`;
      },
    },
    {
      spec: { name: 'character_sheet', description: 'Draw a character reference sheet (front, side, back and three faces on one picture) on the GPU host; it is kept with the character.', parameters: { type: 'object', properties: { character: { type: 'string', description: 'Name or id.' } }, required: ['character'] } },
      defaultPermission: 'ask',
      isAvailable: on,
      summarize: (a) => `Draw a reference sheet of ${String(a.character ?? '')}`,
      async run(args, ctx) {
        const s = need();
        const c = byName(s.store.characters(), args.character);
        if (!c) throw new ToolError(`There is no character "${String(args.character)}".`);
        const r = await s.sheet(c.id);
        if ('gpu' in r) return `${r.gpu.message} Connect it in Settings → Models & usage → GPU (remote ComfyUI).`;
        return finish(r, ctx, 4 * 60_000);
      },
    },
    {
      spec: {
        name: 'style_train',
        description: "Start training a style (a small LoRA) on the GPU host. Only trainings the owner prepared himself in Image studio → Train a style, where he picks HIS OWN pictures and gives consent, can be started; she can never pick pictures or consent for him. Without one, tell him to open Image studio → Train a style.",
        parameters: { type: 'object', properties: { training: { type: 'string', description: 'The prepared training name or id.' } }, required: ['training'] },
      },
      defaultPermission: 'ask',
      isAvailable: on,
      summarize: (a) => `Train the style ${String(a.training ?? '')} on the GPU host`,
      async run(args) {
        const s = need();
        const t = byName(s.store.trainings(), args.training);
        if (!t) return 'There is no prepared training by that name. He prepares one himself in Image studio → Train a style: he picks his own pictures and confirms they are his. Then I can start it.';
        const r = await s.train(t.id);
        if ('gpu' in r) return `${r.gpu.message} Training runs only on a connected GPU host (Settings → Models & usage → GPU (remote ComfyUI)).`;
        return `Training "${t.name}" is queued on the GPU host (${t.pictures.length} pictures, ${t.steps} steps). It shows in the jobs strip and in Image studio → Train a style; when it is done the style "${t.name}" uses the new LoRA.`;
      },
    },
    {
      spec: {
        name: 'brand_kit',
        description: "A project's brand kit (logos, colours, fonts, name, tagline, voice), used by every picture, slide deck and website she makes for it. action get, set (name, tagline, voice, logo = a Library picture id, colors {primary, secondary, accent…}, fonts {heading, body}; colours and fonts are the project's design system) or write (brand/ into the workspace).",
        parameters: {
          type: 'object',
          properties: {
            project: { type: 'string', description: 'Name or id; empty = this chat’s project.' },
            action: { type: 'string', enum: ['get', 'set', 'write'] },
            name: { type: 'string' },
            tagline: { type: 'string' },
            voice: { type: 'string' },
            logo: { type: 'number' },
            colors: { type: 'object' },
            fonts: { type: 'object' },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'ask',
      isAvailable: on,
      summarize: (a) => `Brand kit: ${String(a.action ?? 'get')}${a.project ? ` (${String(a.project)})` : ''}`,
      async run(args, ctx) {
        const app = getApp();
        return guard(() => {
          const p = findProject(app, args.project, ctx.conversationId);
          if (args.action === 'write') return `Wrote ${writeBrandFiles(app, p).join(', ')}.`;
          if (args.action === 'set') {
            const patch: Record<string, unknown> = {};
            for (const k of ['name', 'tagline', 'voice', 'colors', 'fonts'] as const) if (args[k] !== undefined) patch[k] = args[k];
            if (args.logo !== undefined) patch.logos = [{ role: 'main', libraryId: Number(args.logo) }, ...getBrand(app, p).logos.filter((l) => l.role !== 'main')];
            return `Saved. ${brandText(saveBrand(app, p, patch))}`;
          }
          const b = getBrand(app, p);
          return `${brandText(b)} Colours: ${Object.entries(b.colors).map(([k, v]) => `${k} ${v}`).join(', ')}. Fonts: ${b.fonts.heading} / ${b.fonts.body}. Used for: ${Object.entries(b.use).filter(([, v]) => v).map(([k]) => k).join(', ') || 'nothing'}.`;
        });
      },
    },
    {
      spec: {
        name: 'app_assets',
        description: `Game and app assets for a project, written into its workspace and shown on its Ship tab: icons (every size; sets ${ICON_SETS.join(', ')}), splash (screens; sizes ${Object.keys(SPLASH_SIZES).join(', ')}), screenshots (store sizes ${Object.keys(SHOT_SIZES).join(', ')}), sprites (a sprite sheet + atlas from frames in order), or list.`,
        parameters: {
          type: 'object',
          properties: {
            project: { type: 'string', description: 'Name or id; empty = this chat’s project.' },
            action: { type: 'string', enum: ['icons', 'splash', 'screenshots', 'sprites', 'list'] },
            picture: { type: 'number', description: 'icons, splash: the Library picture (a logo).' },
            pictures: { type: 'array', items: { type: 'number' }, description: 'screenshots, sprites: Library pictures in order.' },
            sets: { type: 'array', items: { type: 'string' } },
            sizes: { type: 'array', items: { type: 'string' } },
            name: { type: 'string', description: 'sprites: the sheet name.' },
            cell: { type: 'number', description: 'sprites: cell size in pixels.' },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'ask',
      isAvailable: on,
      summarize: (a) => `App assets: ${String(a.action ?? 'list')}${a.project ? ` (${String(a.project)})` : ''}`,
      async run(args, ctx) {
        const app = getApp();
        return guard(() => {
          const p = findProject(app, args.project, ctx.conversationId);
          const pics = Array.isArray(args.pictures) ? (args.pictures as unknown[]).map(Number) : [];
          const say = (r: { files: string[] }) => `Made ${r.files.length} files (on the project's Ship tab), e.g. ${r.files.slice(0, 4).join(', ')}.`;
          if (args.action === 'icons') return say(makeIcons(app, p, Number(args.picture), Array.isArray(args.sets) ? (args.sets as IconSet[]) : undefined));
          if (args.action === 'splash') return say(makeSplash(app, p, Number(args.picture), Array.isArray(args.sizes) ? (args.sizes as SplashSize[]) : undefined));
          if (args.action === 'screenshots') return say(makeScreenshots(app, p, pics, Array.isArray(args.sizes) ? (args.sizes as ShotSize[]) : ['play-phone', 'ios-6.9']));
          if (args.action === 'sprites') return say(makeSpriteSheet(app, p, pics, { ...(typeof args.name === 'string' ? { name: args.name } : {}), ...(args.cell ? { cell: Number(args.cell) } : {}) }));
          return assetsText(assetRuns(app, p.id));
        });
      },
    },
  ];
}
