# GPU host (remote ComfyUI)

Noetrel's server has no graphics card. Everything that needs one (pictures made with ComfyUI, picture
edits and short video in the Library, her alive look, her look made with ComfyUI, and later music, voice,
training and 3D) runs on **a computer with a graphics card that you connect**, never on the server's
processor. Cloud engines (Grok, OpenAI images) are not GPU work and are not affected.

Where: **Settings → Models & usage → GPU (remote ComfyUI)** (owner only).

## Connect your own PC's ComfyUI over Tailscale

Example: Alex has a desktop PC with a graphics card at home and Noetrel on a small server.

1. On the PC, install ComfyUI and start it so other computers can reach it:
   `python main.py --listen` (it listens on port 8188). The portable Windows build: add `--listen` to
   the line in `run_nvidia_gpu.bat`.
2. Install [Tailscale](https://tailscale.com) on the PC and on the server and sign both in to the same
   tailnet. The PC gets a name such as `alex-pc` and an address such as `100.64.0.12`. Use Tailscale or
   your own private network. **Never open ComfyUI to the open internet**: it has no sign-in.
3. In Noetrel: Settings → Models & usage → GPU (remote ComfyUI), type `http://alex-pc:8188` (or
   `http://100.64.0.12:8188`) under **GPU host address** and press **Save and test**.
4. Test must say **A GPU answered** with the graphics card's name and memory. A ComfyUI that reports
   only a CPU is **not** a GPU host: nothing runs there, and the page says so plainly.
5. Local large models: add the Ollama or OpenAI-compatible endpoint on that PC as a provider (Models &
   usage → Providers), then tick it under **Model endpoints on the GPU host**.

Test reads ComfyUI's `/system_stats` (the device: cuda, rocm, mps or xpu, its name and graphics memory),
`/object_info` (how many node types) and `/queue`, and keeps the result with its time.

### Older settings keep working

Before 4.0 the ComfyUI address lived in two places. On the first read after the update, Noetrel copies
it into `settings.gpu.comfyUrl` once and leaves the old ones as they were:

- `alive.comfyUrl` (her alive look's ComfyUI address), else
- `COMFYUI_URL` of the `comfyui` tool server (Pictures from her → ComfyUI), from its saved secrets or its
  settings.

Changing the address on the GPU page also updates those two (and restarts the ComfyUI tool server), so
every path agrees. With nothing set, `http://127.0.0.1:8188` counts only when a ComfyUI there answers
**and** reports a graphics card.

## Trained styles (LoRA) land in the right folder

"Train a style" in the Image studio saves the finished LoRA with ComfyUI's own SaveLoRANode, which writes to
ComfyUI's **output** folder (`output/loras/noetrel-<word>-<n>_…safetensors`). ComfyUI's API cannot write
into `models/loras`, so do this once on the GPU host and every trained style is found by itself: add the
output folder as an extra loras folder in `ComfyUI/extra_model_paths.yaml`, then restart ComfyUI.

```yaml
noetrel_trained:
  base_path: C:/ComfyUI/          # Alex's ComfyUI folder; use yours
  loras: output/loras
```

Without it, the finished training says exactly where the file is; move it into `ComfyUI/models/loras` and
press **Check again**. Before a training starts, its nodes (TrainLoraNode, SaveLoRANode,
LoadImageSetFromFolderNode) are checked against what the host's ComfyUI reports; a missing one shows as
"missing nodes on the GPU host" with the names, and nothing is sent.

## Without a GPU host

No false failures and no new walls: where a feature needs the GPU, it shows the **Connect a GPU
(remote ComfyUI)** card (why, the address field, Test, the steps behind **How**) instead of an error.
She says the same in chat and her `gpu_status` tool lists the steps.

## The GPU queue

All GPU work goes through one queue: **one job at a time** on the GPU host. Limits (Settings, each with
a tip):

| Setting | Default | What it does |
|---|---|---|
| Jobs waiting at most | 10 | A new job past this is refused with a plain message. |
| Minutes per job at most | 30 | Longer: ComfyUI is told to stop (`/interrupt`), the job is taken off ComfyUI's queue, and it ends as "Stopped at the time limit". |
| GPU minutes a day | 240 | All jobs together; when used up, new jobs are refused until tomorrow. 0 = no cap. |
| Wait while the GPU host is busy | on | A job waits while ComfyUI is working on something else (your own work there). |
| Free graphics memory needed (GB) | 0 | A job waits until the card has this much free memory. 0 = do not check. |

Running and waiting GPU jobs show in the **jobs strip** above the chat (every chat) and on the GPU page,
each with **Cancel** (Cancel on a running job stops it in ComfyUI too).

**After a restart** jobs that were waiting or running are **never resumed blindly**: they wait on the
GPU page as "Waiting for you after a restart", with **Run again** (when the feature saved what it needs)
and **Dismiss**.

Her tools (owner only, not for household members or the demo):

- `gpu_status`: is a GPU host connected (graphics card, memory, node types, model endpoints), the queue and
  its limits; with none, the setup steps.
- `gpu_queue`: `list`, or `cancel` one job by number (asks first).

## For developers

Server: `src/gpu-host.ts` (the host), `src/gpu-queue.ts` (the queue), `src/routes/gpu.ts`,
`src/tools/gpu.ts`, `src/features/gpu.ts`. Web: `web/gpu-connect.js`, `web/gpu.css`.

### Is a GPU host ready?

```ts
import { gpuReady, gpuConnectState, type GpuKind } from './gpu-host.ts';
// kind: 'image' | 'video' | 'music' | 'voice' | 'train' | '3d' | 'llm'
const r = await gpuReady(app.settings, 'music', { vault: app.vault });
if (!r.ok) return r.state;      // GpuConnectState: { state: 'connect', title, kind, why, message, steps, settingsPage: 'models-gpu', url? }
r.host.url;                      // the ComfyUI base address ('comfyui'), or a provider's base URL ('llm')
r.host.device;                   // { name, type, vramTotalGb?, vramFreeGb? }
```

`gpuReady` caches a good Test for 2 minutes and a failed one for 20 seconds (pass `maxAgeMs`), and many
callers at once ask ComfyUI only once. `llm` is ready when a provider is ticked as on the GPU host.
Never fall back to the server's CPU: when `ok` is false, show `state` (send it to the page as `gpu` and
draw the card there), or say `state.message` in chat.

Other helpers: `gpuComfyUrl(settings, vault?)` (the address or undefined), `gpuComfyBase(settings, vault?)`
(the address or `http://127.0.0.1:8188`), `gpuProviders(settings)`, `testGpuHost(store, { url?, fetch?, vault? })`,
`gpuHostView(settings, vault?)`, `migrateGpuHost(store, vault?)`, `CONNECT_STEPS`.

### One turn on the GPU

Use the gate, so tests can pass a fake:

```ts
import { gpuGate, GpuQueueError, type GpuGate } from './gpu-queue.ts';
const gpu: GpuGate = deps.gpu ?? gpuGate(app.settings, { vault: app.vault });
const ready = await gpu.ready('music');
if (!ready.ok) return { gpu: ready.state };
const out = await gpu.run(
  { kind: 'music', label: 'A song (ComfyUI)', source: 'music', payload: { prompt }, signal: myAbort.signal },
  async (slot) => {
    const id = await postPrompt(slot.host, workflow, { signal: slot.signal });
    slot.setPromptId(id);        // so Cancel and the time limit take it out of ComfyUI's queue
    return await waitForOutput(slot.host, id, slot.signal);
  },
);
```

- `run(spec, fn)` waits for the turn, runs `fn(slot)`, and ends the job (done or failed). It rejects
  with `GpuQueueError` codes `full`, `daily-cap`, `cancelled`, `timeout`, `busy` (gave up after
  `maxWaitMs`) or `stopped`. Their `message` is plain English for chat.
- `acquire(spec)` / `release(id, { ok, error? })` for work that is not one function call (the alive look
  polls ComfyUI on its own timer).
- `GpuRunSpec`: `kind` (`image | video | music | train | voice | 3d`), `label` (shown in the strip; no
  secrets), `source`, `payload?` (JSON for Run again; no secrets, no picture bytes), `busyCheck?`
  (false skips the "host busy" wait), `minFreeVramGb?`, `maxWaitMs?`, `signal?`.
- `GpuSlot`: `id`, `host`, `signal` (aborts on Cancel, the time limit or your signal), `setPromptId(id)`,
  `timedOut`.
- Run again after a restart: `gpuQueueIfAny()?.registerResumer(source, (payload) => start(payload))`
  (main.ts does this for `media`). Without a resumer the review row only offers Dismiss.
- Other: `gpuQueue(settings)` (the server's queue; in memory when main.ts has not set one),
  `list(limit?)`, `get(id)`, `status()`, `cancel(id)`, `dismiss(id)`, `rerun(id)`.
- Events: `{ type: 'gpu', job: GpuJobView }` on every change.

### HTTP (owner only; members get 403, the demo 404)

| | |
|---|---|
| `GET /api/gpu` | `{ host, status, jobs, connect }` |
| `PUT /api/gpu` | `{ comfyUrl?, providerIds?, maxQueued?, maxMinutes?, dailyMinutes?, pauseWhenBusy?, minFreeVramGb? }` |
| `GET /api/gpu/ready?kind=` | `gpuReady` result |
| `POST /api/gpu/test` | `{ url? }`, returns `{ test, ...GET }` |
| `GET /api/gpu/queue` | `{ jobs, status }` |
| `POST /api/gpu/queue/:id/cancel`, `/dismiss`, `/rerun` | `{ jobs, status }` |

### The card in the app

```js
import { renderGpuConnect } from './gpu-connect.js';
const r = await renderGpuConnect(box, 'video', { onReady: () => reload(), showReady: false });
if (!r.ok) return; // the card is showing (why, address, Test, How, Open GPU settings)
```

It asks `/api/gpu/ready`, draws nothing when ready (or one line with `showReady`), and translates every
word itself. `kind: 'llm'` shows only the reason, the steps and Open GPU settings.
