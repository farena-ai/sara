// T126 (owner decision 2026-11-30): a new install shows no default companion name. Before anything
// else the owner names her (web/name-first.js); that name is used from then on. An existing install
// (owner.json or settings.json already there) is never asked and keeps the name it has.
import type { Pronouns } from './identity.ts';
import { validatePersona, withOwnPronouns, type Persona } from './persona.ts';

interface NamedSettings {
  get(): { companionNamed?: boolean };
  update(patch: { companionNamed: boolean }): unknown;
}

/**
 * First start of a brand-new data folder: mark the companion as not named yet. Anything already set
 * (an existing install, or a later start) is left alone, so an update never asks again.
 */
export function migrateNameFirst(settings: NamedSettings, existingInstall: boolean): boolean {
  if (existingInstall || settings.get().companionNamed !== undefined) return false;
  settings.update({ companionNamed: false });
  return true;
}

/** True only on a new install whose owner has not named her yet (missing means named). */
export const needsName = (s: { companionNamed?: boolean }): boolean => s.companionNamed === false;

export const MAX_NAME = 40;

/** The owner's name for her: trimmed, one line, 1–40 characters; undefined when it isn't usable. */
export function cleanCompanionName(raw: unknown): string | undefined {
  const name = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return name && name.length <= MAX_NAME ? name : undefined;
}

/** Her character with the owner's name (and pronouns, when given), as the persona page saves it. */
export function namedPersona(p: Persona, name: string, pronouns?: unknown): Persona {
  const pr: Pronouns | undefined = pronouns === 'she' || pronouns === 'he' || pronouns === 'they' ? pronouns : undefined;
  return withOwnPronouns(validatePersona({ ...p, name, ...(pr ? { pronouns: pr } : {}) }));
}

