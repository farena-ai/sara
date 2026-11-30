// T183 (D4): the Settings rail as web/settings-nav.js draws it, from the real index.html pages, so a
// test checks where a page shows up in Settings instead of matching the SETTINGS_ORDER source text.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../helpers.ts';
import { el, hookWebIdentity, installFakeDom } from './fake-dom.ts';

/** Every `<section class="settings-page" ...>` of web/index.html with its attributes (no contents). */
export function settingsSections(): Record<string, string>[] {
  const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
  return [...html.matchAll(/<section class="settings-page[^"]*"[^>]*>/g)].map((m) => {
    const attrs: Record<string, string> = { class: /class="([^"]*)"/.exec(m[0])![1]! };
    for (const a of m[0].matchAll(/\s([\w-]+)(?:="([^"]*)")?/g)) if (a[1] !== 'section' && a[1] !== 'class') attrs[a[1]!] = a[2] ?? '';
    return attrs;
  });
}

export interface RailGroup {
  group: string;
  /** The page ids of the group's entries, top to bottom. */
  pages: string[];
}

/**
 * Draws the rail with buildSettingsNav() for the owner (or a household member) on the web or in the desktop app (never the demo).
 * Returns the groups in order with their entries, and the restore function for the globals.
 */
export async function settingsRail(opts: { desktop?: boolean; member?: boolean } = {}): Promise<{ groups: RailGroup[]; order: string[]; restore: () => void }> {
  hookWebIdentity();
  const w = installFakeDom({ navigator: { language: 'en-US', languages: ['en-US'], userAgent: 'node' }, ...(opts.desktop ? { SaraDesktop: {} } : {}) });
  const d = w.document;
  const pages = el(d, 'div', { class: 'settings-pages' });
  for (const a of settingsSections()) pages.append(el(d, 'section', a));
  const settings = el(d, 'dialog', { id: 'settings' }, pages);
  d.body.append(settings, el(d, 'div', { id: 'settings-nav-list' }), el(d, 'input', { id: 'settings-search' }));
  try {
    const nav = await import(pathToFileURL(join(ROOT, 'web', 'settings-nav.js')).href);
    // What app.js lends the module (the owner, on the web).
    const make = (tag: string, cls?: string, text?: string) => {
      const e = d.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };
    nav.initSettingsNav({ isMember: () => Boolean(opts.member), el: make, showSettingsTab: () => {}, pageLead: () => '', openSearchPlace: () => {} });
    nav.buildSettingsNav();
    const groups = d.querySelectorAll('#settings-nav-list .settings-nav-group').map((g) => ({
      group: g.dataset.group!,
      pages: g.querySelectorAll('.settings-nav-item').map((b) => b.dataset.page!),
    }));
    // Every page (own entries and sections of a host) in the order the rail and a host page use.
    const order = (nav.settingsPages() as { dataset: Record<string, string> }[]).map((p) => p.dataset.page!);
    return { groups, order, restore: w.restore };
  } catch (err) {
    w.restore();
    throw err;
  }
}
