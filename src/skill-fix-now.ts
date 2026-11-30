// G16 (T120): learn from a fix right away.
//
// After a coding run that used a skill, where one of its steps failed and a different step of the
// same tool then worked, she patches the skill at once (src/skill-learning.ts builds the new body
// from the run's own steps: no model call). This file decides WHERE the patch goes and how Undo
// puts things back:
//   - her own skills and the owner's (companion / shared, made by hand, learned, from a recipe):
//     changed in place; the old SKILL.md is kept as a version and Undo restores that version;
//   - a skill from the Store (source "imported") or a plugin: never edited in place. It is copied
//     into her skills (same name when that shadows the original, so the plugin's or shared copy is
//     left as it was; otherwise "<name>-2", with the Store original switched off) and the copy gets
//     the patch. Undo moves the copy to the trash and switches the original back on;
//   - built-in and project skills: left alone (no patch).
// Every patch shows the same "Changed skill" line with Open skill and Undo in the chat.
import type { SkillStore, SkillView } from './skill-store.ts';
import { uniqueName } from './skills.ts';

/** What a patch did (kept in the fix's evidence, so Undo knows what to put back). */
export interface FixNow {
  /** The skill that holds the patch now. */
  scope: string;
  name: string;
  /** In place: the version holding the SKILL.md from before the patch. */
  version: number | null;
  /** A copy: the skill it was copied from (left unchanged). */
  copiedFrom?: { scope: string; name: string } | undefined;
  /** A copy under another name: the original, switched off while the copy stands in for it. */
  switchedOff?: { scope: string; name: string } | undefined;
}

type Plan = { mode: 'in-place' } | { mode: 'copy'; as: string; switchOff: boolean };

/** Where a patch to this skill may go (undefined: nowhere, it is read only for her). */
export function patchPlan(skills: SkillStore, v: SkillView): Plan | undefined {
  if (v.scope === 'builtin' || v.scope.startsWith('project:')) return undefined;
  const fromPlugin = v.scope.startsWith('plugin:') || v.source === 'plugin';
  const fromStore = v.source === 'imported';
  if (!fromPlugin && !fromStore) return v.scope === 'companion' || v.scope === 'shared' ? { mode: 'in-place' } : undefined;
  if (!skills.writableScopes().includes('companion')) return undefined;
  // A copy in her skills with the same name stands in for a shared or plugin skill (it comes first).
  if (v.scope !== 'companion' && !skills.get('companion', v.name)) return { mode: 'copy', as: v.name, switchOff: false };
  if (v.scope !== 'companion') return undefined; // her own copy exists and was not the one used: leave both
  return { mode: 'copy', as: uniqueName(v.name, (n) => Boolean(skills.get('companion', n))), switchOff: true };
}

const fieldsOf = (v: SkillView) => ({ description: v.description, metadata: v.metadata, ...(v.license ? { license: v.license } : {}), ...(v.compatibility ? { compatibility: v.compatibility } : {}), ...(v.allowedTools ? { allowedTools: v.allowedTools } : {}) });

/** Writes the patched body (in place, or on a copy); undefined when the skill may not be patched. */
export function applyFixNow(skills: SkillStore, v: SkillView, body: string, why: string): FixNow | undefined {
  const plan = patchPlan(skills, v);
  if (!plan) return undefined;
  if (plan.mode === 'in-place') {
    skills.save(v.scope, { name: v.name, ...fieldsOf(v), body }, { why });
    const version = skills.detail(v.scope, v.name)?.versions[0]?.version ?? null;
    return { scope: v.scope, name: v.name, version };
  }
  skills.copy(v.scope, v.name, 'companion', plan.as);
  try {
    skills.save('companion', { name: plan.as, ...fieldsOf(v), body }, { why });
  } catch (err) {
    skills.delete('companion', plan.as);
    throw err;
  }
  if (plan.switchOff) skills.setSwitches(v.scope, v.name, { enabled: false });
  return { scope: 'companion', name: plan.as, version: null, copiedFrom: { scope: v.scope, name: v.name }, ...(plan.switchOff ? { switchedOff: { scope: v.scope, name: v.name } } : {}) };
}

/** Undo: the version from before the patch back, or the copy to the trash and the original back on. */
export function undoFixNow(skills: SkillStore, now: FixNow): void {
  if (now.copiedFrom) {
    if (skills.get(now.scope, now.name)) skills.delete(now.scope, now.name);
    if (now.switchedOff && skills.get(now.switchedOff.scope, now.switchedOff.name)) skills.setSwitches(now.switchedOff.scope, now.switchedOff.name, { enabled: true });
    return;
  }
  if (!skills.get(now.scope, now.name)) throw new Error('That skill is gone already.');
  if (!now.version) throw new Error('No earlier version to go back to.');
  skills.restore(now.scope, now.name, now.version);
}
