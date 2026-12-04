// T212 C12 (owner, 2026-12-04): infrastructure as code for a project. Starters she writes into the
// workspace (Docker Compose with a Dockerfile for the project's stack, Terraform for a Docker host,
// Cloudflare Pages or a Hetzner server, Ansible for one of the owner's SSH servers), then plan and apply:
// the plan (docker compose --dry-run, terraform plan -out, ansible-playbook --check --diff) changes
// nothing and runs when asked; the apply runs ONLY after the owner's OK on the approval card that shows
// that plan (src/routes/infra.ts; her infra_apply tool asks with the plan on its card), and only while
// the files are the ones that were planned (Terraform applies the saved plan file itself). Every run is
// a background job with a time limit and a CPU cap (nice where there is one, GOMAXPROCS=2, -parallelism=2,
// two Ansible forks, COMPOSE_PARALLEL_LIMIT=2). Keys come from the project's secrets (the vault) through
// the environment, never from the files. Tests swap platformDeps (src/platform/common.ts) for fakes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { getBrief } from '../project-brief.ts';
import { clip } from '../tools/types.ts';
import { getConfig, needWorkspace, platformDeps, PlatformError, projectConversation, setConfig } from './common.ts';
import { getModel } from './data-api.ts';
import { projectEnv } from './secrets.ts';
import { projectStacks, type StackFacts } from './stack.ts';

export const STACKS = ['compose', 'terraform', 'ansible'] as const;
export type InfraStack = (typeof STACKS)[number];
export const TF_TEMPLATES = ['docker', 'cloudflare-pages', 'hetzner'] as const;
export type TfTemplate = (typeof TF_TEMPLATES)[number];
const PLAN_MS = 10 * 60_000;
const APPLY_MS = 30 * 60_000;
/** A plan older than this is made again before an apply. */
const PLAN_FRESH_MS = 60 * 60_000;
const RUNS_MAX = 30;

export const FOLDER: Record<InfraStack, string> = { compose: '.', terraform: 'infra/terraform', ansible: 'infra/ansible' };
export const STACK_NAME: Record<InfraStack, string> = { compose: 'Docker Compose', terraform: 'Terraform', ansible: 'Ansible' };

/** Plain cost notes (nothing here buys anything; a paid resource is made only by an apply he allowed). */
export const COST_NOTE: Record<'compose' | 'ansible' | TfTemplate, string> = {
  compose: 'Free: the containers run on this computer (or the Docker host you point it at).',
  ansible: 'Free: it changes one of your own servers over SSH.',
  docker: 'Free: the container runs on a Docker host you already have.',
  'cloudflare-pages': 'Free on the Cloudflare Pages free plan (unlimited sites, 500 builds a month). Nothing paid is turned on.',
  hetzner: 'Costs money: a Hetzner CX22 server is about 4 to 5 euros a month, billed by Hetzner to your account from the moment the apply makes it. Destroy it to stop paying.',
};

export interface InfraConfig {
  compose?: { file: string; db: 'none' | 'postgres' | 'mysql'; port: number };
  terraform?: { template: TfTemplate };
  ansible?: { server: string };
}

export interface InfraRun {
  id: number;
  stack: InfraStack;
  kind: 'plan' | 'apply';
  status: 'waiting' | 'running' | 'ok' | 'failed' | 'declined';
  title: string;
  output: string;
  /** Plans: what would change. */
  changes?: { add?: number; change?: number; destroy?: number; changed?: number; none?: boolean };
  /** The stack files the plan was made from (an apply needs the same). */
  hash?: string;
  /** Applies: the plan it applied. */
  planId?: number;
  jobId?: number;
  at: string;
  endedAt?: string;
}

export const infraConfig = (app: AppContext, p: Project): InfraConfig => getConfig<InfraConfig>(app, p.id, 'infra') ?? {};
const runsOf = (app: AppContext, p: Project): InfraRun[] => getConfig<InfraRun[]>(app, p.id, 'infra-runs') ?? [];
export const infraRuns = (app: AppContext, p: Project, limit = 15): InfraRun[] => runsOf(app, p).slice(-limit).reverse();

function putRun(app: AppContext, p: Project, run: InfraRun): InfraRun {
  const list = runsOf(app, p).filter((r) => r.id !== run.id);
  list.push({ ...run, output: run.output.slice(-20_000) });
  list.sort((a, b) => a.id - b.id);
  setConfig(app, p.id, 'infra-runs', list.slice(-RUNS_MAX));
  return run;
}
const nextId = (app: AppContext, p: Project) => (runsOf(app, p).at(-1)?.id ?? 0) + 1;
export const infraRun = (app: AppContext, p: Project, id: number): InfraRun | undefined => runsOf(app, p).find((r) => r.id === id);

export function checkStack(raw: unknown): InfraStack {
  const s = String(raw ?? '').toLowerCase().trim();
  if (!STACKS.includes(s as InfraStack)) throw new PlatformError('Pick Docker Compose, Terraform or Ansible.');
  return s as InfraStack;
}

// ---------------------------------------------------------------- the starters

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';

function dockerfileFor(f: StackFacts, port: number): string | null {
  const s = f.stacks;
  if (s.includes('node') || s.includes('web') || s.includes('pwa')) {
    const install = f.pm === 'pnpm' ? 'corepack enable && pnpm install --frozen-lockfile' : f.pm === 'yarn' ? 'corepack enable && yarn install --frozen-lockfile' : f.pm === 'bun' ? 'npm i -g bun && bun install' : 'npm ci';
    return `# Made by Sara: a small image for this Node project. Change it to fit.\nFROM node:22-alpine\nWORKDIR /app\nCOPY package*.json pnpm-lock.yaml* yarn.lock* ./\nRUN ${install}\nCOPY . .\nRUN npm run build --if-present\nENV NODE_ENV=production PORT=${port}\nEXPOSE ${port}\nUSER node\nCMD ["npm", "start"]\n`;
  }
  if (s.includes('python')) return `# Made by Sara: a small image for this Python project. Change it to fit.\nFROM python:3.12-slim\nWORKDIR /app\nCOPY requirements*.txt pyproject.toml* ./\nRUN pip install --no-cache-dir -r requirements.txt 2>/dev/null || pip install --no-cache-dir .\nCOPY . .\nENV PORT=${port}\nEXPOSE ${port}\nCMD ["python", "-m", "app"]\n`;
  if (s.includes('go')) return `# Made by Sara: a two-step image for this Go project.\nFROM golang:1.23 AS build\nWORKDIR /src\nCOPY . .\nRUN CGO_ENABLED=0 go build -o /app .\nFROM gcr.io/distroless/static\nCOPY --from=build /app /app\nEXPOSE ${port}\nENTRYPOINT ["/app"]\n`;
  if (s.includes('dotnet')) return `# Made by Sara: a two-step image for this .NET project.\nFROM mcr.microsoft.com/dotnet/sdk:9.0 AS build\nWORKDIR /src\nCOPY . .\nRUN dotnet publish -c Release -o /out\nFROM mcr.microsoft.com/dotnet/aspnet:9.0\nWORKDIR /app\nCOPY --from=build /out .\nENV ASPNETCORE_URLS=http://+:${port}\nEXPOSE ${port}\nENTRYPOINT ["dotnet", "${f.files.csproj?.replace(/^.*[\\/]/, '').replace(/\.csproj$/, '') ?? 'App'}.dll"]\n`;
  if (s.includes('rust')) return `# Made by Sara: a two-step image for this Rust project.\nFROM rust:1 AS build\nWORKDIR /src\nCOPY . .\nRUN cargo build --release\nFROM debian:bookworm-slim\nCOPY --from=build /src/target/release/${f.name ?? 'app'} /usr/local/bin/app\nEXPOSE ${port}\nCMD ["app"]\n`;
  return null;
}

function composeFile(name: string, port: number, db: 'none' | 'postgres' | 'mysql', hasBuild: boolean): string {
  const app = slug(name);
  const lines = [`# Made by Sara for ${name}. Plan and apply it from the project page (Infrastructure).`, `# Values like passwords come from the environment (the project's secrets), never from this file.`, 'services:', `  ${app}:`];
  lines.push(hasBuild ? '    build: .' : `    image: nginx:alpine`, `    ports:`, `      - "127.0.0.1:${port}:${hasBuild ? port : 80}"`, '    restart: unless-stopped');
  if (!hasBuild) lines.push('    volumes:', '      - ./dist:/usr/share/nginx/html:ro');
  if (db !== 'none') {
    lines.push('    environment:', db === 'postgres' ? `      DATABASE_URL: postgres://${app}:\${DB_PASSWORD:?set DB_PASSWORD in the project's secrets}@db:5432/${app}` : `      DATABASE_URL: mysql://${app}:\${DB_PASSWORD:?set DB_PASSWORD in the project's secrets}@db:3306/${app}`, '    depends_on:', '      - db');
    lines.push('  db:');
    if (db === 'postgres') lines.push('    image: postgres:17-alpine', '    environment:', `      POSTGRES_USER: ${app}`, `      POSTGRES_DB: ${app}`, `      POSTGRES_PASSWORD: \${DB_PASSWORD:?set DB_PASSWORD in the project's secrets}`, '    volumes:', '      - db-data:/var/lib/postgresql/data');
    else lines.push('    image: mysql:8.4', '    environment:', `      MYSQL_USER: ${app}`, `      MYSQL_DATABASE: ${app}`, `      MYSQL_PASSWORD: \${DB_PASSWORD:?set DB_PASSWORD in the project's secrets}`, `      MYSQL_RANDOM_ROOT_PASSWORD: "yes"`, '    volumes:', '      - db-data:/var/lib/mysql');
    lines.push('    restart: unless-stopped', 'volumes:', '  db-data:');
  }
  return `${lines.join('\n')}\n`;
}

const TF_GITIGNORE = '# Made by Sara: state and plans hold real values; they never go into git.\n.terraform/\n*.tfstate\n*.tfstate.*\ntfplan\n*.tfvars\n!example.tfvars\ncrash.log\n';

function terraformFiles(template: TfTemplate, name: string, port: number): Record<string, string> {
  const app = slug(name);
  const head = `# Made by Sara for ${name} (${template}). Plan it on the project page; apply only after your OK.\n# ${COST_NOTE[template]}\n`;
  if (template === 'docker')
    return {
      'main.tf': `${head}terraform {\n  required_providers {\n    docker = {\n      source  = "kreuzwerker/docker"\n      version = "~> 3.0"\n    }\n  }\n}\n\n# The Docker host: this computer by default, or DOCKER_HOST (like ssh://alex@web-box).\nprovider "docker" {}\n\nresource "docker_image" "app" {\n  name = "${app}:latest"\n  build {\n    context = "\${path.module}/../.."\n  }\n}\n\nresource "docker_container" "app" {\n  name    = "${app}"\n  image   = docker_image.app.image_id\n  restart = "unless-stopped"\n  ports {\n    internal = var.port\n    external = var.port\n    ip       = "127.0.0.1"\n  }\n}\n`,
      'variables.tf': `variable "port" {\n  description = "The port the app listens on"\n  type        = number\n  default     = ${port}\n}\n`,
      'outputs.tf': `output "address" {\n  value = "http://127.0.0.1:\${var.port}"\n}\n`,
      '.gitignore': TF_GITIGNORE,
    };
  if (template === 'cloudflare-pages')
    return {
      'main.tf': `${head}# The token comes from the project secret CLOUDFLARE_API_TOKEN (the environment), never from a file.\nterraform {\n  required_providers {\n    cloudflare = {\n      source  = "cloudflare/cloudflare"\n      version = "~> 4.0"\n    }\n  }\n}\n\nprovider "cloudflare" {}\n\nresource "cloudflare_pages_project" "site" {\n  account_id        = var.account_id\n  name              = "${app}"\n  production_branch = var.production_branch\n}\n`,
      'variables.tf': `variable "account_id" {\n  description = "Your Cloudflare account id (set TF_VAR_account_id in the project's secrets)"\n  type        = string\n}\n\nvariable "production_branch" {\n  type    = string\n  default = "main"\n}\n`,
      'outputs.tf': `output "address" {\n  value = "https://\${cloudflare_pages_project.site.subdomain}"\n}\n`,
      '.gitignore': TF_GITIGNORE,
    };
  return {
    'main.tf': `${head}# The token comes from the project secret HCLOUD_TOKEN (the environment), never from a file.\nterraform {\n  required_providers {\n    hcloud = {\n      source  = "hetznercloud/hcloud"\n      version = "~> 1.48"\n    }\n  }\n}\n\nprovider "hcloud" {}\n\nresource "hcloud_ssh_key" "owner" {\n  name       = "${app}-owner"\n  public_key = var.ssh_public_key\n}\n\nresource "hcloud_server" "app" {\n  name        = "${app}"\n  server_type = var.server_type\n  image       = "ubuntu-24.04"\n  location    = var.location\n  ssh_keys    = [hcloud_ssh_key.owner.id]\n}\n`,
    'variables.tf': `variable "ssh_public_key" {\n  description = "The public key that may sign in (set TF_VAR_ssh_public_key in the project's secrets)"\n  type        = string\n}\n\nvariable "server_type" {\n  description = "cx22 is the smallest shared server (paid monthly by Hetzner)"\n  type        = string\n  default     = "cx22"\n}\n\nvariable "location" {\n  type    = string\n  default = "nbg1"\n}\n`,
    'outputs.tf': `output "address" {\n  value = hcloud_server.app.ipv4_address\n}\n`,
    '.gitignore': TF_GITIGNORE,
  };
}

function ansibleFiles(app: AppContext, name: string, serverRef: string, f: StackFacts, port: number): Record<string, string> {
  const s = app.ssh?.find(serverRef);
  if (!s) throw new PlatformError('Pick one of your SSH servers (Settings → Projects & building → Servers over SSH).');
  const appName = slug(name);
  const runtime = f.stacks.includes('node') ? 'nodejs\n        - npm' : f.stacks.includes('python') ? 'python3\n        - python3-venv' : f.stacks.includes('dotnet') ? 'dotnet-sdk-8.0' : 'curl';
  const start = f.stacks.includes('node') ? '/usr/bin/npm start' : f.stacks.includes('python') ? '/usr/bin/python3 -m app' : `/srv/${appName}/app`;
  return {
    'ansible.cfg': `# Made by Sara. Two forks at a time; host keys are checked.\n[defaults]\ninventory = inventory.ini\nforks = 2\nhost_key_checking = True\nretry_files_enabled = False\nnocolor = True\n`,
    'inventory.ini': `# Made by Sara: your server “${s.name}”. Sara signs in with her own key for it (given through the environment, never written here).\n[app]\n${appName}-server ansible_host=${s.host} ansible_port=${s.port} ansible_user=${s.user} ansible_ssh_private_key_file="{{ lookup('env', 'SARA_SSH_KEY') }}"\n`,
    'playbook.yml': `# Made by Sara for ${name}: the packages, a service user, the code and a systemd service.\n# Plan it (check mode, nothing changes) on the project page; apply only after your OK.\n- hosts: app\n  become: true\n  vars:\n    app_name: ${appName}\n    app_dir: /srv/${appName}\n    app_port: ${port}\n    repo_url: "{{ lookup('env', 'APP_REPO_URL') }}"\n  tasks:\n    - name: Packages\n      ansible.builtin.apt:\n        update_cache: true\n        cache_valid_time: 3600\n        name:\n        - git\n        - ${runtime}\n    - name: Service user\n      ansible.builtin.user:\n        name: "{{ app_name }}"\n        system: true\n        create_home: false\n    - name: The code\n      ansible.builtin.git:\n        repo: "{{ repo_url }}"\n        dest: "{{ app_dir }}"\n        version: main\n      when: repo_url | length > 0\n    - name: The service\n      ansible.builtin.copy:\n        dest: /etc/systemd/system/{{ app_name }}.service\n        content: |\n          [Unit]\n          Description={{ app_name }}\n          After=network.target\n          [Service]\n          User={{ app_name }}\n          WorkingDirectory={{ app_dir }}\n          Environment=PORT={{ app_port }}\n          ExecStart=${start}\n          Restart=on-failure\n          CPUQuota=200%\n          [Install]\n          WantedBy=multi-user.target\n      notify: restart\n    - name: Started and on at boot\n      ansible.builtin.systemd:\n        name: "{{ app_name }}"\n        enabled: true\n        state: started\n        daemon_reload: true\n  handlers:\n    - name: restart\n      ansible.builtin.systemd:\n        name: "{{ app_name }}"\n        state: restarted\n        daemon_reload: true\n`,
  };
}

/** What starters fit: the project's stack, its database, the owner's servers. */
export function starterOptions(app: AppContext, p: Project) {
  const dir = needWorkspace(app, p);
  const brief = getBrief(app, p.id);
  const facts = projectStacks(dir, { kind: brief.kind ?? '', stack: { choice: brief.stack.choice ?? '' } });
  const m = getModel(app, p);
  return {
    stacks: facts.stacks,
    dockerfile: existsSync(join(dir, 'Dockerfile')) ? 'there' : dockerfileFor(facts, 3000) ? 'made' : 'none',
    db: m.tables.length ? m.db : 'none',
    port: facts.stacks.includes('python') ? 8000 : facts.stacks.includes('node') || facts.stacks.includes('web') ? 3000 : 8080,
    servers: (app.ssh?.list() ?? []).filter((s) => !s.draft).map((s) => ({ id: s.id, name: s.name })),
    templates: TF_TEMPLATES.map((t) => ({ id: t, cost: COST_NOTE[t], paid: t === 'hetzner' })),
    written: Object.fromEntries(STACKS.map((s) => [s, stackFiles(dir, s).length > 0])) as Record<InfraStack, boolean>,
  };
}

/** Writes a starter into the workspace. Files already there are kept unless `replace` (never a state file). */
export function writeStarter(app: AppContext, p: Project, body: Record<string, unknown>): { stack: InfraStack; files: string[]; kept: string[]; cost: string } {
  const dir = needWorkspace(app, p);
  const stack = checkStack(body.stack);
  const brief = getBrief(app, p.id);
  const facts = projectStacks(dir, { kind: brief.kind ?? '', stack: { choice: brief.stack.choice ?? '' } });
  const opts = starterOptions(app, p);
  const port = Number(body.port ?? opts.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new PlatformError('The port is a number like 3000.');
  const replace = body.replace === true;
  const cfg = infraConfig(app, p);
  let files: Record<string, string>;
  let cost: string;
  if (stack === 'compose') {
    const db = String(body.db ?? (opts.db === 'postgres' ? 'postgres' : 'none')) as 'none' | 'postgres' | 'mysql';
    if (!['none', 'postgres', 'mysql'].includes(db)) throw new PlatformError('Pick no database, Postgres or MySQL.');
    const existing = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].find((x) => existsSync(join(dir, x)));
    const file = existing ?? 'compose.yaml';
    const df = existsSync(join(dir, 'Dockerfile')) ? null : dockerfileFor(facts, port);
    files = { [file]: composeFile(p.name, port, db, Boolean(df) || existsSync(join(dir, 'Dockerfile'))), ...(df ? { Dockerfile: df } : {}) };
    cfg.compose = { file, db, port };
    cost = COST_NOTE.compose;
  } else if (stack === 'terraform') {
    const template = String(body.template ?? cfg.terraform?.template ?? 'docker') as TfTemplate;
    if (!TF_TEMPLATES.includes(template)) throw new PlatformError(`Pick one of ${TF_TEMPLATES.join(', ')}.`);
    files = Object.fromEntries(Object.entries(terraformFiles(template, p.name, port)).map(([k, v]) => [`${FOLDER.terraform}/${k}`, v]));
    cfg.terraform = { template };
    cost = COST_NOTE[template];
  } else {
    const server = String(body.server ?? cfg.ansible?.server ?? '');
    files = Object.fromEntries(Object.entries(ansibleFiles(app, p.name, server, facts, port)).map(([k, v]) => [`${FOLDER.ansible}/${k}`, v]));
    cfg.ansible = { server: app.ssh!.find(server)!.id };
    cost = COST_NOTE.ansible;
  }
  const written: string[] = [];
  const kept: string[] = [];
  for (const [rel, text] of Object.entries(files)) {
    const full = join(dir, rel);
    if (existsSync(full) && !replace) {
      kept.push(rel);
      continue;
    }
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
    written.push(rel);
  }
  setConfig(app, p.id, 'infra', cfg);
  return { stack, files: written, kept, cost };
}

// ---------------------------------------------------------------- plan and apply

/** The files of a stack (what a plan is made from; state, plans and .terraform left out). */
function stackFiles(dir: string, stack: InfraStack): string[] {
  if (stack === 'compose') return ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml', 'Dockerfile', '.env.example'].filter((f) => existsSync(join(dir, f)));
  const root = join(dir, FOLDER[stack]);
  const out: string[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 4 || out.length > 200) return;
    let names: string[] = [];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names.sort()) {
      if (/^(\.terraform|tfplan|.*\.tfstate.*|\.git|node_modules)$/.test(n)) continue;
      const f = join(d, n);
      const st = statSync(f);
      if (st.isDirectory()) walk(f, depth + 1);
      else if (st.size < 2_000_000) out.push(relative(dir, f).replace(/\\/g, '/'));
    }
  };
  walk(root, 0);
  return out;
}

export function stackHash(dir: string, stack: InfraStack): string {
  const h = createHash('sha256');
  for (const f of stackFiles(dir, stack)) h.update(f).update('\0').update(readFileSync(join(dir, f))).update('\0');
  return h.digest('hex').slice(0, 24);
}

const POSIX = process.platform !== 'win32';
/** One command with the CPU cap: nice where there is one (the tools' own caps are in the command and the environment). */
export const capped = (cmd: string): string => (POSIX ? `nice -n 10 ${cmd}` : cmd);

/** The commands of a plan or an apply (run in turn, from the stack's folder). */
export function stackCommands(app: AppContext, p: Project, stack: InfraStack, kind: 'plan' | 'apply'): string[] {
  const cfg = infraConfig(app, p);
  if (stack === 'compose') {
    const f = cfg.compose?.file ?? 'compose.yaml';
    return kind === 'plan' ? [`docker compose -f ${f} config --quiet`, `docker compose -f ${f} --dry-run up -d --build`] : [`docker compose -f ${f} up -d --build`];
  }
  if (stack === 'terraform') return kind === 'plan' ? ['terraform init -input=false -no-color', 'terraform plan -input=false -no-color -parallelism=2 -out=tfplan'] : ['terraform apply -input=false -no-color -parallelism=2 tfplan'];
  return kind === 'plan' ? ['ansible-playbook playbook.yml --check --diff -f 2'] : ['ansible-playbook playbook.yml --diff -f 2'];
}

function stackEnv(app: AppContext, p: Project, stack: InfraStack): Record<string, string> {
  const env: Record<string, string> = { ...projectEnv(app, p.id), GOMAXPROCS: '2', TF_IN_AUTOMATION: '1', CHECKPOINT_DISABLE: '1', ANSIBLE_FORKS: '2', ANSIBLE_NOCOLOR: '1', ANSIBLE_FORCE_COLOR: '0', COMPOSE_PARALLEL_LIMIT: '2', COMPOSE_PROJECT_NAME: slug(p.name) };
  if (stack === 'ansible') {
    const s = app.ssh?.find(infraConfig(app, p).ansible?.server ?? '');
    if (s?.key?.path) env.SARA_SSH_KEY = s.key.path;
  }
  return env;
}

/** What a plan's output says would change. */
export function planChanges(stack: InfraStack, output: string): NonNullable<InfraRun['changes']> {
  if (stack === 'terraform') {
    if (/No changes\.|Your infrastructure matches the configuration/.test(output)) return { none: true, add: 0, change: 0, destroy: 0 };
    const m = /Plan:\s*(\d+) to add,\s*(\d+) to change,\s*(\d+) to destroy/.exec(output);
    return m ? { add: Number(m[1]), change: Number(m[2]), destroy: Number(m[3]) } : {};
  }
  if (stack === 'ansible') {
    let changed = 0;
    for (const m of output.matchAll(/changed=(\d+)/g)) changed += Number(m[1]);
    return { changed, ...(changed === 0 && /PLAY RECAP/.test(output) ? { none: true } : {}) };
  }
  const n = (output.match(/\b(Creating|Recreate|Starting|Building|Pulling)\b/g) ?? []).length;
  return { changed: n, ...(n === 0 ? { none: true } : {}) };
}

export function changesText(stack: InfraStack, c: InfraRun['changes']): string {
  if (!c) return '';
  if (c.none) return 'no changes';
  if (stack === 'terraform' && c.add !== undefined) return `${c.add} to add, ${c.change} to change, ${c.destroy} to destroy`;
  return c.changed !== undefined ? `${c.changed} change${c.changed === 1 ? '' : 's'}` : '';
}

const MISSING: Record<InfraStack, string> = {
  compose: 'Docker isn’t on this computer (or isn’t running). Install it from the toolchain doctor (Docker), then plan again.',
  terraform: 'Terraform isn’t on this computer. Install it (developer.hashicorp.com/terraform/install, or OpenTofu and name it terraform), then plan again.',
  ansible: 'Ansible isn’t on this computer. Install it (pipx install ansible-core, or the ansible package), then plan again.',
};

async function execute(app: AppContext, p: Project, run: InfraRun, signal: AbortSignal, progress: (l: string) => void): Promise<InfraRun> {
  const dir = needWorkspace(app, p);
  const cwd = join(dir, FOLDER[run.stack]);
  const out: string[] = [];
  let ok = true;
  let missing = false;
  putRun(app, p, { ...run, status: 'running' });
  for (const cmd of stackCommands(app, p, run.stack, run.kind)) {
    if (signal.aborted) {
      ok = false;
      break;
    }
    out.push(`$ ${cmd}`);
    progress(`${STACK_NAME[run.stack]}: ${cmd.split(' ').slice(0, 3).join(' ')}`);
    const r = await platformDeps.run(app, cwd, capped(cmd), { env: stackEnv(app, p, run.stack), signal, timeoutMs: run.kind === 'plan' ? PLAN_MS : APPLY_MS, network: true });
    out.push(r.output.trimEnd() + (r.code === 0 ? '' : `\n(exit ${r.code ?? (r.timedOut ? 'timeout' : 'none')}${r.timedOut ? `, stopped after ${run.kind === 'plan' ? 10 : 30} minutes` : ''})`));
    putRun(app, p, { ...run, status: 'running', output: out.join('\n') });
    if (r.code !== 0) {
      ok = false;
      missing = r.code === 127 || /command not found|not recognized as an internal|No such file or directory.*(terraform|ansible|docker)|executable file not found/i.test(r.output);
      break;
    }
  }
  const output = out.join('\n');
  const changes = run.kind === 'plan' && ok ? planChanges(run.stack, output) : undefined;
  const title = missing ? MISSING[run.stack] : run.kind === 'plan' ? (ok ? `${STACK_NAME[run.stack]} plan: ${changesText(run.stack, changes) || 'made'}` : `${STACK_NAME[run.stack]} plan failed`) : ok ? `${STACK_NAME[run.stack]} applied` : signal.aborted ? `${STACK_NAME[run.stack]} apply stopped` : `${STACK_NAME[run.stack]} apply failed`;
  const done = putRun(app, p, { ...(infraRun(app, p, run.id) ?? run), status: ok ? 'ok' : 'failed', title, output, ...(changes ? { changes } : {}), endedAt: app.now().toISOString() });
  if (run.kind === 'apply') await app.push?.notifyOwner(ok ? 'Infrastructure applied' : 'Infrastructure apply failed', title, projectConversation(app, p), `infra-${p.id}-${run.id}`).catch(() => {});
  return done;
}

/** Starts a run as a background job (the jobs strip, its Stop button); `done` resolves when it ended. */
function start(app: AppContext, p: Project, run: InfraRun): { run: InfraRun; done: Promise<InfraRun> } {
  if (app.jobs && p.workspace) {
    let resolve!: (r: InfraRun) => void;
    const done = new Promise<InfraRun>((r) => (resolve = r));
    const { job } = app.jobs.startTask({
      conversationId: projectConversation(app, p),
      workspace: p.workspace,
      label: `${STACK_NAME[run.stack]} ${run.kind}: ${p.name}`,
      run: async (signal, progress) => {
        const fin = await execute(app, p, run, signal, progress);
        resolve(fin);
        return { ok: fin.status === 'ok', output: `${fin.title}\n${fin.output.slice(-3000)}`, result: { infraRun: fin.id } };
      },
    });
    return { run: putRun(app, p, { ...run, jobId: job.id }), done };
  }
  const done = execute(app, p, run, new AbortController().signal, () => {});
  return { run, done };
}

/** Makes a plan (changes nothing). */
export function startPlan(app: AppContext, p: Project, raw: unknown): { run: InfraRun; done: Promise<InfraRun> } {
  const dir = needWorkspace(app, p);
  const stack = checkStack(raw);
  if (!stackFiles(dir, stack).length) throw new PlatformError(`Write the ${STACK_NAME[stack]} starter first (or add your own files).`, 409);
  if (runsOf(app, p).some((r) => r.stack === stack && r.status === 'running')) throw new PlatformError(`A ${STACK_NAME[stack]} run is going already.`, 409);
  const run: InfraRun = { id: nextId(app, p), stack, kind: 'plan', status: 'running', title: `${STACK_NAME[stack]} plan`, output: '', hash: stackHash(dir, stack), at: app.now().toISOString() };
  putRun(app, p, run);
  return start(app, p, run);
}

/** The plan an apply would use: the latest one of the stack, made from the files as they are now and not too old. */
export function applyablePlan(app: AppContext, p: Project, raw: unknown): InfraRun {
  const dir = needWorkspace(app, p);
  const stack = checkStack(raw);
  const plan = runsOf(app, p).filter((r) => r.stack === stack && r.kind === 'plan').at(-1);
  if (!plan || plan.status !== 'ok') throw new PlatformError(`Make a ${STACK_NAME[stack]} plan first: the apply card shows it.`, 409);
  if (app.now().getTime() - new Date(plan.endedAt ?? plan.at).getTime() > PLAN_FRESH_MS) throw new PlatformError('That plan is more than an hour old. Make a new plan first.', 409);
  if (plan.hash !== stackHash(dir, stack)) throw new PlatformError('The files changed since the plan. Make a new plan first.', 409);
  if (plan.changes?.none) throw new PlatformError('The plan has no changes: nothing to apply.', 409);
  if (runsOf(app, p).some((r) => r.stack === stack && (r.status === 'running' || r.status === 'waiting'))) throw new PlatformError(`A ${STACK_NAME[stack]} run is going or waiting already.`, 409);
  return plan;
}

/** The cost line of a stack as it is set up now. */
export function stackCost(app: AppContext, p: Project, stack: InfraStack): string {
  return stack === 'terraform' ? COST_NOTE[infraConfig(app, p).terraform?.template ?? 'docker'] : COST_NOTE[stack];
}

/** The plan's lines for the approval card (the change lines first, at most 60). */
export function planLines(plan: InfraRun): string[] {
  const lines = plan.output.split(/\r?\n/).filter((l) => l.trim() && !/^\$ /.test(l));
  const marks = lines.filter((l) => /^\s*([-+~]|<=|-\/\+)\s|will be (created|destroyed|updated|replaced)|must be replaced|^Plan:|changed:|^\s*TASK \[|Creating|Recreate|Building|Pulling/.test(l));
  return (marks.length ? marks : lines).slice(0, 60).map((l) => clip(l, 200));
}

/** The approval card's line. */
export function applySummary(app: AppContext, p: Project, plan: InfraRun): string {
  return `Apply the ${STACK_NAME[plan.stack]} plan of ${p.name} (${FOLDER[plan.stack] === '.' ? 'the project folder' : FOLDER[plan.stack]}): ${changesText(plan.stack, plan.changes) || 'see the plan'}. ${stackCost(app, p, plan.stack)}`;
}

/** The card's text when it shows the summary as a block (her infra_apply tool): the line, then the plan. */
export function applyCardText(app: AppContext, p: Project, plan: InfraRun): string {
  return `${applySummary(app, p, plan)}\n\nThe plan (#${plan.id}):\n${planLines(plan).join('\n')}`;
}

/** A waiting apply while the card is up. */
export function waitingApply(app: AppContext, p: Project, plan: InfraRun): InfraRun {
  return putRun(app, p, { id: nextId(app, p), stack: plan.stack, kind: 'apply', status: 'waiting', title: `Waiting for your OK: apply the ${STACK_NAME[plan.stack]} plan`, output: '', planId: plan.id, hash: plan.hash, at: app.now().toISOString() });
}

export function declineApply(app: AppContext, p: Project, id: number, why: string): void {
  const r = infraRun(app, p, id);
  if (r?.status === 'waiting') putRun(app, p, { ...r, status: 'declined', title: why.slice(0, 300), endedAt: app.now().toISOString() });
}

/** Runs an apply: only after the owner's OK, and only while the files still match the plan. */
export function startApply(app: AppContext, p: Project, planId: number, waitingId?: number): { run: InfraRun; done: Promise<InfraRun> } {
  const dir = needWorkspace(app, p);
  const plan = infraRun(app, p, planId);
  if (!plan || plan.kind !== 'plan') throw new PlatformError('That plan is gone.', 404);
  if (plan.hash !== stackHash(dir, plan.stack)) {
    if (waitingId) declineApply(app, p, waitingId, 'Not applied: the files changed after the plan. Make a new plan.');
    throw new PlatformError('The files changed after the plan. Make a new plan first.', 409);
  }
  const base = waitingId ? infraRun(app, p, waitingId) : undefined;
  const run: InfraRun = base ?? { id: nextId(app, p), stack: plan.stack, kind: 'apply', status: 'running', title: `${STACK_NAME[plan.stack]} apply`, output: '', planId: plan.id, hash: plan.hash, at: app.now().toISOString() };
  putRun(app, p, { ...run, status: 'running', title: `${STACK_NAME[plan.stack]} apply` });
  return start(app, p, { ...run, status: 'running' });
}

export function stopInfra(app: AppContext, p: Project, id: number): boolean {
  const r = infraRun(app, p, id);
  if (!r || r.status !== 'running' || !r.jobId || !app.jobs) return false;
  return app.jobs.stop(r.jobId);
}

/** Her words for the infrastructure of a project. */
export function infraText(app: AppContext, p: Project): string {
  const dir = needWorkspace(app, p);
  const cfg = infraConfig(app, p);
  const lines = STACKS.map((s) => {
    const files = stackFiles(dir, s);
    const last = runsOf(app, p).filter((r) => r.stack === s).at(-1);
    return `- ${STACK_NAME[s]}: ${files.length ? `${files.length} file${files.length === 1 ? '' : 's'}${s === 'terraform' && cfg.terraform ? ` (${cfg.terraform.template})` : ''}` : 'no files yet'}${last ? `; last ${last.kind} #${last.id}: ${last.title} (${last.status})` : ''}`;
  });
  return `Infrastructure of ${p.name}:\n${lines.join('\n')}\nApplies run only after the owner's OK on the card that shows the plan.`;
}
