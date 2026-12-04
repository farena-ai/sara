// T212 B (C13): a software bill of materials in CycloneDX 1.5 JSON, made from the project's own lockfiles
// and manifests (no tool to install, nothing sent anywhere): npm (package-lock.json), Cargo (Cargo.lock),
// Python (pinned requirements*.txt), NuGet (packages.lock.json, else the PackageReference lines) and Go
// (go.mod). Each component has a package URL (purl) so scanners and stores can read it.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '../identity.ts';
import { cargoLockVersions, dotnetProjects } from './packages.ts';

export interface SbomComponent { type: 'library'; 'bom-ref': string; name: string; version: string; purl: string; scope?: 'required' | 'optional' }
export interface Sbom {
  bomFormat: 'CycloneDX';
  specVersion: '1.5';
  serialNumber: string;
  version: 1;
  metadata: { timestamp: string; tools: { components: { type: 'application'; name: string }[] }; component: { type: 'application'; name: string; version?: string } };
  components: SbomComponent[];
}

const read = (f: string): string => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

/** A package URL: pkg:<type>/<namespace>/<name>@<version> (an npm scope is %40-encoded). */
export function purl(type: 'npm' | 'cargo' | 'pypi' | 'nuget' | 'golang', name: string, version: string): string {
  const enc = (s: string) => encodeURIComponent(s).replace(/%2F/gi, '/');
  const n = type === 'npm' && name.startsWith('@') ? `%40${enc(name.slice(1))}` : type === 'pypi' ? enc(name.toLowerCase().replace(/_/g, '-')) : enc(name);
  return `pkg:${type}/${n}@${enc(version)}`;
}

/** Every component the project's lockfiles and manifests name (duplicates once). */
export function sbomComponents(dir: string): SbomComponent[] {
  const out = new Map<string, SbomComponent>();
  const add = (type: Parameters<typeof purl>[0], name: string, version: string, optional = false) => {
    if (!name || !version) return;
    const p = purl(type, name, version);
    if (!out.has(p)) out.set(p, { type: 'library', 'bom-ref': p, name, version, purl: p, ...(optional ? { scope: 'optional' as const } : { scope: 'required' as const }) });
  };
  const lock = read(join(dir, 'package-lock.json'));
  if (lock) {
    try {
      const j = JSON.parse(lock) as { packages?: Record<string, { version?: string; dev?: boolean; name?: string }>; dependencies?: Record<string, { version?: string; dev?: boolean }> };
      for (const [k, v] of Object.entries(j.packages ?? {})) {
        const i = k.lastIndexOf('node_modules/');
        if (i < 0 || !v?.version) continue;
        add('npm', v.name ?? k.slice(i + 13), v.version, v.dev === true);
      }
      if (!j.packages) for (const [name, v] of Object.entries(j.dependencies ?? {})) if (v?.version) add('npm', name, v.version, v.dev === true);
    } catch {
      /* not JSON */
    }
  }
  for (const [name, version] of cargoLockVersions(read(join(dir, 'Cargo.lock')))) add('cargo', name, version);
  let top: string[] = [];
  try {
    top = readdirSync(dir);
  } catch {
    /* none */
  }
  for (const f of top.filter((n) => /^requirements[\w.-]*\.txt$/.test(n))) {
    for (const line of read(join(dir, f)).split(/\r?\n/)) {
      const m = /^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*==\s*([\w.!+-]+)/.exec(line);
      if (m) add('pypi', m[1], m[2], /dev|test/i.test(f));
    }
  }
  const nugetLock = [join(dir, 'packages.lock.json'), ...dotnetProjects(dir).filter((p) => p.includes('/')).map((p) => join(dir, p.split('/')[0], 'packages.lock.json'))];
  let lockedNuget = false;
  for (const f of nugetLock) {
    const t = read(f);
    if (!t) continue;
    try {
      const j = JSON.parse(t) as { dependencies?: Record<string, Record<string, { resolved?: string }>> };
      for (const fw of Object.values(j.dependencies ?? {})) for (const [name, v] of Object.entries(fw)) if (v.resolved) add('nuget', name, v.resolved);
      lockedNuget = true;
    } catch {
      /* not JSON */
    }
  }
  if (!lockedNuget) {
    for (const p of dotnetProjects(dir).filter((x) => !/\.slnx?$/i.test(x))) {
      for (const m of read(join(dir, p)).matchAll(/<PackageReference\s+Include="([^"]+)"\s+Version="([^"]+)"/gi)) add('nuget', m[1], m[2]);
    }
  }
  const gomod = read(join(dir, 'go.mod'));
  for (const m of gomod.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/[\w./-]+)\s+(v[\w.+-]+)/gm)) add('golang', m[1], m[2]);
  return [...out.values()].sort((a, b) => a.purl.localeCompare(b.purl));
}

/** The whole bill of materials for a project. */
export function makeSbom(dir: string, o: { name: string; now: Date }): Sbom {
  let version: string | undefined;
  if (existsSync(join(dir, 'package.json'))) {
    try {
      version = (JSON.parse(read(join(dir, 'package.json'))) as { version?: string }).version;
    } catch {
      version = undefined;
    }
  }
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: { timestamp: o.now.toISOString(), tools: { components: [{ type: 'application', name: BRAND }] }, component: { type: 'application', name: o.name, ...(version ? { version } : {}) } },
    components: sbomComponents(dir),
  };
}
