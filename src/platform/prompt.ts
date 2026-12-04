// T208 D: her prompt in a chat of a project (owner only, never someone else's line, an outside request,
// a partner chat or an off-the-record twin): the project's design system (item 26), the names of its
// secrets (item 28: they are in the environment of her commands; values never), and its data design
// (item 27). Short and capped; nothing when the project has none of them.
import type { AppContext } from '../chat.ts';
import { projectById, projectDir } from '../project-home.ts';
import type { Conversation } from '../store.ts';
import { getConfig } from './db.ts';
import { designFilesWritten, designText, type DesignSystem } from './design.ts';
import type { DataModel } from './data-api.ts';
import { listSecrets } from './secrets.ts';
import { brandText, getBrand } from '../imaging/brand.ts';

export const PLATFORM_SECTION_CHARS = 900;

export function platformSection(app: AppContext, conv: Pick<Conversation, 'projectId' | 'partner'>, o: { othersLine?: boolean; outside?: boolean } = {}): string | undefined {
  if (!conv.projectId || conv.partner || o.othersLine || o.outside || app.member || app.demo || app.offRecord) return undefined;
  try {
    const p = projectById(app, conv.projectId);
    if (!p) return undefined;
    const parts: string[] = [];
    const d = getConfig<DesignSystem>(app, p.id, 'design');
    if (d) parts.push(designText(d, designFilesWritten(projectDir(app, p))));
    const secrets = listSecrets(app, p.id).filter((s) => s.set);
    if (secrets.length) parts.push(`Secrets (in the environment of your commands for this project; never write their values into files, read them from the environment): ${secrets.map((s) => s.name).join(', ')}.`);
    const m = getConfig<DataModel>(app, p.id, 'data');
    if (m?.tables.length) parts.push(`Tables: ${m.tables.map((t) => t.name).join(', ')} (${m.db}${m.orm !== 'none' ? `, ${m.orm}` : ''}; data_model shows the columns).`);
    // T212 D (I5): the brand kit, when it is on for sites.
    const brand = getBrand(app, p);
    if (brand.saved && brand.use.sites) parts.push(brandText(brand));
    if (!parts.length) return undefined;
    const text = parts.join('\n');
    return text.length > PLATFORM_SECTION_CHARS ? `${text.slice(0, PLATFORM_SECTION_CHARS - 1)}…` : text;
  } catch {
    return undefined;
  }
}
