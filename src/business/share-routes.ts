// T184 (C36): HTTP routes for retention, sharing and the departing-member export. The outer business
// runtime has already checked Origin and derived the principal from one live cookie; each service
// call authorizes its own role (organization administrator, workspace member or share recipient).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BusinessEvents } from './events.ts';
import { exportMember } from './member-export.ts';
import type { BusinessPages } from './pages.ts';
import { BusinessAccessError, exactFields } from './policy.ts';
import type { BusinessProfile } from './profile.ts';
import type { BusinessRetention } from './retention.ts';
import type { BusinessShares } from './shares.ts';
import type { BusinessControlStore } from './store.ts';
import type { BusinessPrincipal } from './types.ts';

interface Dependencies {
  profile: BusinessProfile; control: BusinessControlStore; retention: BusinessRetention; shares: BusinessShares; pages: BusinessPages; events: BusinessEvents;
  body: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  json: (response: ServerResponse, status: number, value: unknown) => void;
}
const workspacePattern = /^\/api\/business\/workspaces\/([^/]+)\/(retention|retention\/preview|sharing|shares|share-comments|share-candidates)$/;
const sharePattern = /^\/api\/business\/(?:shares\/([^/]+)\/revoke|shared(?:\/([^/]+)(\/comments)?)?)$/;
const exportPattern = /^\/api\/business\/org\/users\/([^/]+)\/export$/;

export function createBusinessShareRouter(deps: Dependencies) {
  return { matches: (path: string) => workspacePattern.test(path) || sharePattern.test(path) || exportPattern.test(path), async handle(req: IncomingMessage, res: ServerResponse, path: string, principal?: BusinessPrincipal): Promise<void> {
    const send = (status: number, value: unknown) => deps.json(res, status, value);
    try {
      if (!principal) throw new BusinessAccessError(401);
      const get = req.method === 'GET';
      if (!get && req.method !== 'POST') throw new BusinessAccessError(404);
      const data = get ? undefined : await deps.body(req);
      const person = exportPattern.exec(path);
      if (person) {
        if (!get) throw new BusinessAccessError(404);
        const value = exportMember(deps, principal, person[1]);
        const safe = value.person.name.replace(/[^\p{L}\p{N} _.-]/gu, '_').slice(0, 80).trim() || 'member';
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="export-${safe.replace(/[^\x20-\x7e]/g, '_')}.json"; filename*=UTF-8''${encodeURIComponent(`export-${safe}`)}.json`, 'cache-control': 'no-store' });
        return void res.end(JSON.stringify(value, null, 2));
      }
      const share = sharePattern.exec(path);
      if (share) {
        if (share[1]) { if (get) throw new BusinessAccessError(404); exactFields(data, []); deps.shares.revoke(principal, share[1]); return send(200, { ok: true }); }
        if (!share[2]) { if (!get) throw new BusinessAccessError(404); return send(200, deps.shares.sharedWithMe(principal)); }
        if (share[3]) { if (get) throw new BusinessAccessError(404); return send(201, deps.shares.comment(principal, share[2], data)); }
        if (get) return send(200, deps.shares.open(principal, share[2]));
        return send(200, deps.shares.edit(principal, share[2], data));
      }
      const match = workspacePattern.exec(path)!; const workspaceId = match[1]; const tail = match[2];
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (tail === 'retention') return send(200, get ? deps.retention.view(principal, workspaceId) : deps.retention.set(principal, workspaceId, data));
      if (tail === 'retention/preview') { if (get) throw new BusinessAccessError(404); return send(200, deps.retention.preview(principal, workspaceId, data)); }
      if (tail === 'sharing') return send(200, get ? deps.shares.canShare(principal, workspaceId) : deps.shares.setMode(principal, workspaceId, data));
      if (tail === 'shares') {
        if (get) return send(200, deps.shares.forResource(principal, workspaceId, url.searchParams.get('kind'), url.searchParams.get('id')));
        return send(201, deps.shares.share(principal, workspaceId, data));
      }
      if (tail === 'share-candidates') { if (!get) throw new BusinessAccessError(404); return send(200, deps.shares.candidates(principal, workspaceId)); }
      if (get) throw new BusinessAccessError(404);
      const comment = deps.shares.commentInWorkspace(principal, workspaceId, data);
      deps.events.publish(workspaceId, { kind: 'content.changed' });
      return send(201, comment);
    } catch (error) {
      const status = error instanceof BusinessAccessError ? error.status : 400;
      return send(status, { error: status === 404 ? 'Not found.' : status === 401 ? 'Sign-in required.' : error instanceof BusinessAccessError ? error.message : 'Request denied.' });
    }
  } };
}
