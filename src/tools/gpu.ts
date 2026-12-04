// T212 wave 0 (docs/GPU.md): her GPU tools, the owner's only (not for household members or the demo).
//   gpu_status  is a GPU host connected (a ComfyUI that reports a graphics card, providers on it), the
//               queue's numbers and limits; with none, the plain "Connect a GPU (remote ComfyUI)" steps.
//   gpu_queue   list the GPU queue, or cancel one job (asks first: it stops work the owner started).
import type { AppContext } from '../chat.ts';
import { CONNECT_STEPS, gpuHostView, gpuReady, migrateGpuHost } from '../gpu-host.ts';
import { gpuQueue, type GpuJobView } from '../gpu-queue.ts';
import type { Tool } from './types.ts';
import { ToolError } from './types.ts';

const line = (j: GpuJobView): string =>
  `#${j.id} ${j.kind} · ${j.label} · ${j.state}${j.why ? ` (${j.why})` : ''}${j.position ? ` · place ${j.position}` : ''}${j.minutes ? ` · ${j.minutes} min` : ''}${j.error ? ` · ${j.error}` : ''}`;

export function createGpuTools(getApp: () => AppContext): Tool[] {
  return [
    {
      spec: {
        name: 'gpu_status',
        description:
          'Is a GPU host connected for pictures, video, music, voice, training, 3D and local models? This server has no graphics card: GPU work runs only on a computer with one that they connect (a remote ComfyUI, checked with Test). Shows the host, its graphics card, the queue and its limits, or the setup steps when none is connected.',
        parameters: { type: 'object', properties: {} },
      },
      defaultPermission: 'auto',
      changes: false,
      summarize: () => 'GPU host status',
      async run() {
        const app = getApp();
        if (app.member) throw new ToolError('The GPU host is the owner’s.');
        migrateGpuHost(app.settings, app.vault);
        const r = await gpuReady(app.settings, 'image', { vault: app.vault });
        const v = gpuHostView(app.settings.get(), app.vault);
        const st = gpuQueue(app.settings).status();
        const lim = st.limits;
        const out: string[] = [];
        if (r.ok) {
          const d = r.host.device;
          out.push(`GPU host: ${r.host.url}${d ? ` · ${d.name}${d.vramTotalGb ? `, ${d.vramTotalGb} GB` : ''}${d.vramFreeGb !== undefined ? ` (${d.vramFreeGb} GB free)` : ''}` : ''}.`);
          if (v.lastTest?.nodes) out.push(`ComfyUI lists ${v.lastTest.nodes} node types.`);
        } else {
          out.push(r.state.message);
          out.push('Setup steps:', ...CONNECT_STEPS.map((s, i) => `${i + 1}. ${s.text}`));
        }
        const on = v.providers.filter((p) => p.onHost);
        out.push(on.length ? `Model endpoints on the GPU host: ${on.map((p) => p.label).join(', ')}.` : 'No model endpoint is marked as on the GPU host.');
        out.push(`Queue: ${st.running ? `running ${line(st.running)}` : 'nothing running'}; ${st.waiting} waiting${st.reviews ? `; ${st.reviews} waiting for a review after a restart` : ''}.`);
        out.push(`Limits: one job at a time, ${lim.maxQueued} waiting at most, ${lim.maxMinutes} minutes per job, ${lim.dailyMinutes ? `${lim.dailyMinutes} GPU minutes a day (${st.usedMinutesToday} used today)` : 'no daily cap'}, ${lim.pauseWhenBusy ? 'waits while the host is busy' : 'does not wait for a busy host'}.`);
        return out.join('\n');
      },
    },
    {
      spec: {
        name: 'gpu_queue',
        description: 'The GPU queue (one job at a time on the connected GPU host): list the jobs (running, waiting, waiting for a review after a restart, recent), or cancel one by its number (a running one is stopped in ComfyUI too).',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['list', 'cancel'] },
            job: { type: 'number', description: 'cancel: the job number from the list.' },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      // Cancelling stops work the owner started: that one asks first.
      asksFirst: (a) => a.action === 'cancel',
      summarize: (a) => (a.action === 'cancel' ? `Cancel GPU job #${String(a.job ?? '?')}` : 'List the GPU queue'),
      async run(args) {
        const app = getApp();
        if (app.member) throw new ToolError('The GPU queue is the owner’s.');
        const q = gpuQueue(app.settings);
        if (args.action === 'cancel') {
          const id = Number(args.job);
          const j = Number.isInteger(id) ? q.get(id) : undefined;
          if (!j) throw new ToolError(`There is no GPU job #${String(args.job)}.`);
          if (!['queued', 'waiting-host', 'running'].includes(j.state)) return `GPU job #${id} is not waiting or running (${j.state}); nothing to cancel.`;
          const after = await q.cancel(id);
          return `Cancelled GPU job #${id} (${j.label})${j.state === 'running' ? '; ComfyUI was told to stop it' : ''}. Now: ${after?.state ?? 'cancelled'}.`;
        }
        const jobs = q.list(20);
        if (!jobs.length) return 'The GPU queue is empty.';
        return jobs.map(line).join('\n');
      },
    },
  ];
}
