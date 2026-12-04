// T212 wave 0 (docs/GPU.md): the GPU host and the GPU queue. The server has no graphics card: GPU work
// runs only on a GPU host the owner connects (src/gpu-host.ts), one job at a time (src/gpu-queue.ts).
// Settings → Models & usage → GPU (remote ComfyUI) (web/gpu-connect.js); her tools gpu_status and
// gpu_queue (src/tools/gpu.ts). Owner only: members get 403 on /api/gpu (not in MEMBER_ROUTES).
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T212: the GPU host (a remote ComfyUI, providers on it), the queue's limits, the last Test. */
    gpu?: import('../gpu-host.ts').GpuSettings;
  }
}

export const gpu: Feature = {
  id: 'gpu',
  task: 'T212',
  routes: lazyRoutes(['gpu'], () => import('../routes/gpu.ts'), (m) => m.createGpuRoutes),
  ownerSettings: ['gpu'],
  tools: ['gpu_status', 'gpu_queue'],
  pages: [{ id: 'models-gpu', keywords: ['gpu', 'graphics card', 'comfyui', 'remote comfyui', 'connect a gpu', 'gpu host', 'video card', 'vram', 'gpu queue', 'gpu minutes', 'stable diffusion', 'image generation'] }],
};
