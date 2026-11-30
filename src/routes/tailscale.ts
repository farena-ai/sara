// T89: Settings → Connections → Apps and services → Tailscale (src/tailscale-setup.ts, src/tailscale-nodes.ts).
// The owner's only; the demo answers none of it. Every change needs `confirm: true` (the person
// pressed the button that said what happens), and apps signed in with a device code can't change it.
//   GET  /api/tailscale                 this computer's Tailscale (installed, version, newer one out), the install
//                                       plan and job, and the open companion's own device or the computer's
//                                       (mode system), with plain problem codes and the 3-step checklist
//                                       ?quick=1 skips the version feed (the hub's tile)
//   POST /api/tailscale/check           the same, and Sara tries her address (step 3)
//   POST /api/tailscale/install         {confirm}: the official installer for this computer
//   POST /api/tailscale/install/reset   forgets a finished or failed install
//   POST /api/tailscale/update          {confirm}: Tailscale's own `tailscale update`; her devices restart on it
//   POST /api/tailscale/auto-update     {on, confirm}: Tailscale's own "update by itself"
//   POST /api/tailscale/device          {action: on|signin|off|forget|fix, confirm}: the open companion's own device
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { DEVICE_TOKEN_PREFIX } from '../auth.ts';
import { HttpError, readJson, send } from '../http.ts';
import { localAllowed, privateLocalOn } from '../net-guard.ts';
import { qrSvg } from '../qr.ts';
import { browserOrigin, checkReach, listenPort, resolveReach, TAILSCALE_GET } from '../reach.ts';
import { parseNodeStatus, problemsOf, tailnodes, type NodeOwner } from '../tailscale-nodes.ts';
import { ADMIN_LINKS, autoUpdateOn, detectTailscale, installJob, installPlan, LINUX_INSTALL_COMMAND, MAC_DAEMON_COMMAND, latestTailscale, newerVersion, resetInstallJob, setAutoUpdate, setupDeps, startInstall, updateTailscale } from '../tailscale-setup.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

/** The companion a request is for, as her own device sees her. */
export const ownerOf = (app: AppContext): NodeOwner => {
  const id = app.companionId ?? 'main';
  return { id, name: app.persona.name, dir: app.dataDir, main: id === 'main' };
};

const svg = (s: string) => `data:image/svg+xml;base64,${Buffer.from(qrSvg(s)).toString('base64')}`;

export function createTailscaleRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const offline = () => privateLocalOn() && !localAllowed('model-downloads');
  const all = (): NodeOwner[] => (app.companions?.all().map((c) => ownerOf(c.app)) ?? [ownerOf(app)]);

  async function view(req: import('node:http').IncomingMessage, o: { quick?: boolean; check?: boolean } = {}) {
    const me = ownerOf(app);
    const inst = await detectTailscale();
    const latest = o.quick || privateLocalOn() ? null : await latestTailscale();
    const her = await tailnodes.view(me, { systemInstalled: inst.installed, check: o.check });
    let system: Record<string, unknown> | null = null;
    if (her.mode === 'system' && inst.cli) {
      // The computer's own Tailscale: read only here (turning its serve on is "Use Sara away from home").
      const r = await resolveReach({ origin: browserOrigin(req), dataDir: app.dataDir, fresh: Boolean(o.check), port: listenPort(req) });
      const raw = await setupDeps().run(inst.cli, ['status', '--json'], { timeoutMs: 8000 }).catch(() => ({ code: -1, out: '' }));
      const st = parseNodeStatus(raw.out.slice(Math.max(0, raw.out.indexOf('{'))));
      const reached = o.check && r.awayAddress ? (await checkReach(r.awayAddress)).ok : null;
      system = {
        state: r.tailscale.state,
        running: r.tailscale.running,
        dnsName: r.tailscale.dnsName,
        address: r.awayAddress,
        problems: problemsOf(st, { now: Date.now(), serveOk: r.tailscale.running ? Boolean(r.awayAddress) : null }).filter((p) => p.code !== 'SERVE_OFF'),
        checklist: { computer: r.tailscale.running, phone: st.phones.online ? 'online' : st.phones.total ? 'offline' : 'none', address: r.awayAddress, reached },
      };
    }
    const job = installJob();
    const address = her.mode === 'own' ? her.address : ((system?.address as string | null) ?? null);
    return {
      installed: inst,
      latest: latest ? { version: latest.feed.version, sizeMb: latest.sizeMb } : null,
      updateAvailable: Boolean(inst.installed && latest && newerVersion(latest.feed.version, inst.version)),
      autoUpdate: o.quick || !inst.installed ? null : await autoUpdateOn(inst.cli),
      install: { plan: inst.installed && job.state !== 'running' ? null : await installPlan(), job },
      companion: { id: me.id, name: me.name, main: me.main },
      her,
      system,
      qr: { ...(her.authUrl ? { signIn: svg(her.authUrl) } : {}), ...(address ? { address: svg(address) } : {}), tailscaleAndroid: svg(TAILSCALE_GET.android), tailscaleIos: svg(TAILSCALE_GET.ios) },
      links: { ...ADMIN_LINKS, get: TAILSCALE_GET },
      commands: { linux: LINUX_INSTALL_COMMAND, macDaemon: MAC_DAEMON_COMMAND },
    };
  }

  return async (req, res, method, parts) => {
    const [a, b, c] = parts;
    if (a !== 'tailscale') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    if (!b && method === 'GET') return send(res, 200, await view(req, { quick: new URL(req.url ?? '/', 'http://x').searchParams.get('quick') === '1' }));
    if (method !== 'POST') throw new HttpError(404, 'Not found');
    if (b === 'check' && !c) return send(res, 200, await view(req, { check: true }));
    if (String(req.headers.authorization ?? '').startsWith(`Bearer ${DEVICE_TOKEN_PREFIX}`)) throw new HttpError(403, 'Apps signed in with a device code can\'t change how Sara is reached. Use the web app.');
    const body = await readJson(req, 4096);
    if (b === 'install' && c === 'reset') {
      resetInstallJob();
      return send(res, 200, { job: installJob() });
    }
    // Everything below changes something: never without the person's OK.
    if (body.confirm !== true) throw new HttpError(400, 'Confirm first: this changes how your devices reach {brand}.', { needsConfirm: true });
    if (b === 'install' && !c) {
      if (offline()) throw new HttpError(409, 'Downloading needs the internet. Turn "Nothing leaves this computer" off for the download, then on again.', { code: 'private' });
      return send(res, 202, { job: startInstall(join(app.dataDir, 'tmp', 'tailscale-setup')) });
    }
    if (b === 'update' && !c) {
      if (offline()) throw new HttpError(409, 'Downloading needs the internet. Turn "Nothing leaves this computer" off for the download, then on again.', { code: 'private' });
      const r = await updateTailscale();
      // Her devices run the program that was just replaced: they start again on the new one.
      if (r.ok && r.code !== 'current') await tailnodes.restartAll(all());
      return send(res, 200, r);
    }
    if (b === 'auto-update' && !c) {
      if (typeof body.on !== 'boolean') throw new HttpError(400, 'Say on or off.');
      return send(res, 200, await setAutoUpdate(body.on));
    }
    if (b === 'device' && !c) {
      const me = ownerOf(app);
      const action = String(body.action ?? '');
      if ((action === 'on' || action === 'signin' || action === 'fix') && privateLocalOn()) throw new HttpError(409, 'Paused in private local mode: nothing reaches {brand} from other devices while it is on.');
      const r =
        action === 'on' ? await tailnodes.turnOn(me)
        : action === 'signin' ? await tailnodes.signIn(me)
        : action === 'off' ? await tailnodes.turnOff(me)
        : action === 'forget' ? await tailnodes.forget(me)
        : action === 'fix' ? await tailnodes.fix(me)
        : null;
      if (!r) throw new HttpError(400, 'Say on or off.');
      return send(res, 200, { ...r, ...(r.authUrl ? { qr: svg(r.authUrl) } : {}), view: await view(req, { quick: true }) });
    }
    throw new HttpError(404, 'Not found');
  };
}
