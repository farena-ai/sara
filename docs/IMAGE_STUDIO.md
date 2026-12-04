# Image studio

**Image studio** (in the sidebar under More, right after Create; `#view=images`) is one place for
pictures: making them, editing them, keeping characters the same, running your own ComfyUI workflows and
training a style of your own. The **brand kit** and the **app and game assets** of a project are on that
project's **Ship** tab. It is the owner's only: household members, kids and the demo don't see it
(`/api/studio` answers 403, or 404 in the demo).

## Where the work runs

Drawing, editing, inpaint, outpaint, upscale, IP-Adapter, LoRAs and training run **only on the connected
GPU host** (a computer with ComfyUI, see [GPU.md](GPU.md)), through the one GPU queue (source `studio`,
kind `image`; training: source `train`, kind `train`). This server never draws or trains on its own CPU.

With no GPU host ready, the page shows the shared **Connect a GPU (remote ComfyUI)** card at the top and
everything else keeps working: the history, the workflow library, styles, characters, the brand kit and
the assets. A job that needs the GPU answers "connect one" instead of failing. The cloud engines stay as
they are: **OpenAI** images (your key, paid per picture) can still make a picture from words alone.

Icons, splash screens, store screenshots and sprite sheets are plain resizing work done on this server
(CPU), with a time limit of one minute per job and size caps (source pictures up to 4096 px, sprite sheets
up to 64 frames and 4096 px).

## New picture

Write what the picture shows, then pick (all optional):

- **Engine**: ComfyUI on your GPU host, or OpenAI (words only; styles, characters and workflows need
  ComfyUI).
- **Style**: a saved preset (see below).
- **Character**: someone who should look the same every time (see below).
- **Size**: square, portrait, landscape or wide; **How many**: one to four.
- **Brand of**: a project whose brand kit adds its colours and feel to the words (when the kit is on for
  pictures).
- Expert: a **Workflow** from your library instead of the built-in one, the **Model** (checkpoint, kept
  for next time) and a **Seed**.

**Working on** lists the jobs with their state (waiting for the GPU, sending, drawing, saving) and
Cancel. Finished pictures go to the Library and to Create → Everything she made.

## History and side by side

Every picture the studio made, newest first, searchable by words. Tick **Side by side** on two pictures
to compare them big; a picture made with **More like this** has **Next to the one it came from**.
**More like this** starts a new picture from the same words (the new one remembers where it came from).
**Edit** opens the picture editor (paint over a part, extend the edges, upscale, remove the background,
restyle), which also runs on the GPU host.

## Workflows and styles

**Your workflows**: ComfyUI workflows in API format (in ComfyUI: Workflow → Export (API)). Paste one,
choose a file (also a share file someone gave you) or copy one saved inside ComfyUI (through its tool
server). Each has a kind (pictures, clips, training, other) and the node your words go into.

- **Check** asks the GPU host which nodes and models are missing and lists them.
- **Share** downloads a `<name>.comfy.json` file with keys, tokens and passwords taken out.
- Image workflows can be picked on the New picture tab.

**Styles** are presets: words added after yours, words to avoid, a LoRA with its strength and a model.

## Characters

A character has a name, what never changes (face, hair, build), an outfit, and how it is kept the same:

- **Reference pictures** (up to six, from the Library or added here): IP-Adapter copies the face.
  Likeness sets how strongly.
- **A LoRA**: a LoRA file trained on the character, as ComfyUI lists it.
- **Words only**: the description (works with any engine).

**Make a reference sheet** draws front, side, back and three faces on one picture and keeps it with the
character. **Add her as a character** makes one from her portrait (companions, game art with her in it).

## Train a style

A small LoRA trained on **your own pictures only**, on the GPU host only:

1. Name it (a trigger word is made from the name unless you give one), set steps and size if you like.
2. Pick 5 to 40 of your own pictures. Only Library pictures you added yourself are offered: not ones she
   made or edited, and not ones that came from Discord, Telegram, add-ons or room archives.
3. Tick both consent boxes: these are my own pictures; nobody else can be recognised in them, or
   everyone who can has agreed. The words, their version, the time and each picture's file hash are
   kept with the training; a picture changed later is not trained.
4. **Get it ready**, then **Start training** when the GPU host is free. It goes through the GPU queue
   (kind `train`); when it is done it becomes a style.

It uses ComfyUI's own training nodes (`TrainLoraNode`, `SaveLoRANode`) or your own training workflow from
the library. ComfyUI saves the LoRA in its output folder (`loras/`); move it to `models/loras` on the GPU
host so pictures can use it.

## Brand kit (project → Ship)

Per project: name, tagline, voice, logos from the Library (main, small mark, for light and for dark
backgrounds), colours and fonts. Colours and fonts are the project's **design system** (Build tab), so
both always match. Where it is used, each with its own switch:

- **Pictures** she makes for the project get the brand colours and feel in their words.
- **Slides** made in a chat of the project use the colours, fonts and main logo (on the cover).
- **Websites** she builds for the project use the kit (it is in her instructions there).

**Write the brand files** puts `brand/logo-<role>.png`, `brand/brand.json`, `brand/README.md` and the
design token files into the project.

## Icons, splash screens and sprites (project → Ship)

From one picture (the small mark by default):

- **Icons**: Android mipmaps and the Play Store icon, the iOS `AppIcon.appiconset` with `Contents.json`,
  web favicon (`.ico`), PNGs, maskable icon and a manifest snippet, a Windows `app.ico`, macOS PNGs.
- **Splash screens** for phones and tablets, on the brand background.

From pictures you pick, in order:

- **Store screenshots** in the store sizes.
- **Sprite sheets**: `assets/sprites/<name>.png` with a TexturePacker-style `.json` of the frames.

Files go into the project's code folder, or are kept with the project (and downloadable on the card)
when it has none.

## In chat

- "Make a picture of Alex at a market stall in the ink comic style" (`image_make`; asks first)
- "What styles and characters do I have?" (`image_studio`)
- "Is my watercolour workflow ready on the GPU?" (`workflow_check`)
- "Save Alex as a character: short curly red hair, freckles" (`character_save`) and "draw Alex's
  reference sheet" (`character_sheet`; asks first)
- "Start training my sketchbook style" (`style_train`; only a training he prepared with consent on the
  page, asks first)
- "Set the brand colours of Lantern to blue and orange" (`brand_kit`)
- "Make the app icons for Lantern from the logo" (`app_assets`; asks first)

## For developers

Server: `src/imaging/` (comfy.ts the ComfyUI HTTP calls, recipes.ts the built-in workflows, store.ts the
tables, studio.ts the jobs, workflows.ts, characters.ts, train.ts, brand.ts, assets.ts), routes in
`src/routes/imaging.ts` (family `studio`), tools in `src/tools/imaging.ts`, the feature in
`src/features/imaging.ts`. Web: `web/studio.js`, `web/studio-ship.js`, `web/studio.css`. Tests:
`test/t212d-imaging.test.ts` (a fake ComfyUI; nothing real is called).
