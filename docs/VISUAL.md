# Pictures, charts, 3D and print

Six visual helpers, each where it belongs. Owner only: household members, kid mode and the demo never
get them.

| What | Where | Her tool |
|---|---|---|
| Photo cleanup | Our moments → Your photo folder → **Tidy up** | `photo_cleanup` |
| Image to code | a project's **Build** tab → **From a picture** | `page_from_picture`, `match_look` |
| Charts and infographics | **Image studio → Charts** | `make_chart` |
| Vision check | a project's **Build** tab → **Vision check** | `vision_check` |
| 3D | **Image studio → 3D** | `make_3d` |
| Print-ready PDFs | **Image studio → Print** | `print_ready` |

Two kinds of work happen here:

- **On this computer's processor**: fingerprints and sharpness of photos, the four photo fixes, charts,
  the screenshot comparison and the PDFs. Every one of these has a time limit. Photos are read in a
  thread of their own, a few at a time, so the rest of the app stays quick. Blender renders here too,
  on at most two processor cores, with a time limit.
- **Only on your GPU host** (a computer with a graphics card running ComfyUI, see [GPU.md](GPU.md)): the
  AI touch-up of photos and picture to 3D. They go through the one GPU queue with its limits. Without a
  GPU host each of these shows the **Connect a GPU** card; everything else keeps working.

Everything made goes to the **Library**. Longer work (fixing photos, Blender, picture to 3D) shows as a
job you can stop; asked for in a chat it also shows in the jobs strip.

## Photo cleanup (I7)

Open **Our moments**, then **Tidy up** under your photo folder ([PHOTO_LIBRARY.md](PHOTO_LIBRARY.md)).

- In the background each photo gets a fingerprint and a sharpness score (a few photos every quarter
  minute). The status line says how far it is.
- **Doubles**: the very same file twice, or the same picture smaller, re-saved or lightly edited. The
  biggest and sharpest one is marked **Best**. **Not doubles** remembers that a group is not one.
- **Blurry**: photos under the sharpness line (**Blurry below**, 25 by default; higher finds more).
  **Meant to be soft** takes a photo off the list.
- **Fix photos**: tap photos in Doubles or Blurry (or **Pick the photos found above** to take the search
  results), choose the fixes and press **Make fixed copies**:
  - **Light** evens out dark or washed-out photos and a colour cast.
  - **Straighten** levels a tilted horizon (up to 10 degrees).
  - **Crop** trims plain borders, or crops to a shape (square, 4:3, 3:2, 16:9, 4:5).
  - **Denoise** smooths grain from low light.
  - **Fixed by: AI touch-up** sends each photo to your GPU host for a gentle redraw instead.

  Up to 50 photos at a time. Each fixed copy is a new JPEG in the Library, named "(fixed)".

**Your photos are never changed, moved or deleted.** Delete the doubles and blurry shots you don't want
in your own folder; the list updates on the next scan.

The made-for-you albums now also have **day albums** (a day with eight or more photos that is not a
trip) and a **Screenshots** album.

In chat: "find my blurry photos", "are there doubles in my photos?", "straighten and brighten the
photos from the beach trip".

## Image to code (I8)

On a project's **Build** tab, **From a picture**:

1. Add a picture: a sketch, a photo of a whiteboard, or a screenshot of an app you like.
2. **Build it as** a web page or an app screen (in the project's own framework), optionally **Where it
   goes** (for example `about.html` or `src/screens/Settings.tsx`) and anything the picture doesn't
   show.
3. **Build it** starts a chat of the project where she builds it with the project's design system and
   brand kit.

**Make it look like this** (with a running preview): she takes a screenshot of the preview, measures how
alike it is to the picture (0 to 100), and changes the code toward the picture. **Measure again** after
her change shows the score before and after.

In chat: send a picture and say "build this page in the Bakery project", or "make the preview look like
this".

## Charts and infographics (I9)

**Image studio → Charts**: a title, the numbers (paste a table, CSV lines or `label: value` lines, or pick
a CSV or Excel file from the Library), the kind (bars, columns, line, pie, donut, number tiles, or best
fit) and the size (wide, square, story, A4). **Infographic** adds a header band, number tiles, notes and
the source.

**Brand of** a project uses its brand kit (Ship tab): its colours, fonts and logo. The chart is an SVG in
the Library and, for a project with a code folder, in `brand/charts/`.

In chat: "make a pie chart of this month's spending", "an infographic of sales.csv in the Bakery brand".

## Vision check (I10)

On a project's **Build** tab, **Vision check**. After each build that passes its checks with a preview,
she takes screenshots of the preview at desktop and phone width (the pages you list, up to five) and:

- the first time, keeps them as the **approved look**;
- later, compares them with it: the changed parts are boxed in red and the share of the page that
  changed is shown (**Changed above (%)** sets when it counts as changed);
- lists layout problems the page itself reports: sideways scrolling, things sticking out past the edge,
  words on top of each other, cut-off text, pictures that did not load, an empty page;
- when something changed or looks broken, she looks at the pictures and says in a sentence whether it
  is broken.

**Looks right** makes the new screenshots the approved look. **Fix it** sends the pictures and what was
found to her in the project's chat. **Check now** runs it by hand; **Check after each build** turns the
automatic run off. Nothing leaves this computer, unless the model you picked for looking at pictures is
a cloud one.

## 3D (I11)

**Image studio → 3D**.

**In Blender** (only when Blender is installed; Settings → Programs installs it):

- **A ready prop**: a crate, barrel, coin, potion, chest, tree, rock or table, low-poly and clean for
  games. Ask her in chat for your own: she describes it as simple shapes with sizes and colours.
- **Pictures around a 3D file** from the Library (.glb, .gltf, .obj, .fbx, .stl).
- **A product shot**: studio light, a backdrop in the colour you pick (or the project's brand colour),
  or a see-through background.

Blender runs in the background here with one fixed script (nothing you type runs as code), on at most
two processor cores, stopped after **Time limit (minutes)** (5 by default, up to 30). The model (.glb),
the scene (.blend) and the pictures go to the Library, and with a project also to its `assets/3d/`.

**Send to the open Blender**: when the Blender MCP add-on is connected (Settings → Tools), the model is
built in the Blender you have open, as a new collection.

**Picture to 3D**: a Library picture of one object (on a plain background works best) becomes a 3D model
(.glb) on your GPU host, with ComfyUI's Hunyuan3D 2 nodes (put `hunyuan3d-dit-v2` or its mini version in
ComfyUI's models/checkpoints) or your own image-to-3D workflow from the Image studio's library.

In chat: "make a low-poly treasure chest for my game", "render chair.glb from four sides", "turn this
picture of a sword into a 3D model".

## Print-ready PDFs (I12)

**Image studio → Print**: pick a size (posters A4 to 24 × 36 in, business cards, postcards, greeting cards,
Avery-style label sheets and a 4 × 6 in shipping label), a Library picture and/or words, and press **Make
the PDF**.

- **Bleed**: the picture runs 3 mm (or 1/8 in) past the cut, so no white edge shows after trimming.
- **Crop marks** outside the bleed show the printer where to cut. The PDF sets its TrimBox and
  BleedBox, as print shops expect.
- **The DPI check** says, before you make it, how sharp the picture will be at that size: 300 DPI is
  print quality, lower is fine from a distance, and too low says how many pixels a sharp one needs.
- Words stay in the safe area, away from the cut. Label sheets put one label in every place (or the
  number you choose).

In chat: "make an A3 poster of this picture with 'Garden party, Saturday 3 pm'", "address labels for
Alex Example, 21 on an A4 sheet".

## Settings

The few choices live next to what they change: **Blurry below** in Tidy up, **Check after each build**,
**Changed above (%)** and **Pages to check** in the Vision check card, and **Time limit (minutes)** on the
3D tab. They are kept in `settings.json` as `visual`.

## For developers

Server: `src/visual/*.ts` (pixels, the JPEG writer, the photo thread, photo cleanup, charts, print, the
vision check, image to code, 3D), `src/routes/visual.ts` (`/api/visual/...`), her tools in
`src/tools/visual.ts`, the feature in `src/features/visual.ts`. Web: `web/visual-studio.js` (Image studio
tabs), `web/visual-build.js` (Build tab cards), `web/visual-photos.js` (Tidy up), `web/visual.css`.
Tests: `test/t212h-*.test.ts`.
