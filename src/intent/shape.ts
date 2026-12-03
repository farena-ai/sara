// T208 A item 1: "Shape it", a guided interview that fills the project brief. Her model asks the
// questions in a chat of the project, one at a time, in her own words; the question set adapts to the
// kind of project (a document is asked about readers, tone and template; a phone app about platforms
// and offline use…). Each answer goes into the brief with her brief tools right away, so stopping
// halfway loses nothing and the interview can be picked up later (in that chat or another of the
// project). It ends with the one-page brief shown as a card for OK (or Change).
import type { AppContext } from '../chat.ts';
import { BRIEF_KINDS, briefListOf, getBrief, isBriefEmpty, type BriefKind, type ProjectBrief } from '../project-brief.ts';
import { intentDb, json, ownProject } from './core.ts';

export interface ShapeQuestion {
  id: string;
  /** Where the answer goes: a brief field ('goal', 'style.tone'), a list ('list:doneMeans') or 'any' (wherever it fits). */
  target: string;
  /** What to find out (she asks it in her own words, in the owner's language). */
  ask: string;
}

const START: ShapeQuestion[] = [
  { id: 'kind', target: 'kind', ask: 'What kind of thing is it: a document, a web app, a phone app, a desktop app, a tool or script, an API or service, a browser extension, creative work, or something else?' },
  { id: 'goal', target: 'goal', ask: 'In a sentence or two: what should it do or achieve, and why now?' },
  { id: 'audience', target: 'audience', ask: 'Who is it for, and what do they already know or have?' },
];

const END: ShapeQuestion[] = [
  { id: 'must', target: 'mustHave', ask: 'What must it have so the first version is worth it? A few short lines.' },
  { id: 'not', target: 'notDoing', ask: 'What are we clearly not doing, at least for now?' },
  { id: 'constraints', target: 'constraints', ask: 'Any limits to keep: a deadline, budget, tools or platforms it must use or avoid, rules to follow?' },
  { id: 'done', target: 'list:doneMeans', ask: 'How will the owner know it is done? One or two "done when…" lines.' },
  { id: 'first', target: 'scope.first', ask: 'What is the smallest first version they would be happy to see? Anything that can wait goes to later.' },
];

/** The middle of the interview per kind (what only that kind needs). */
const BY_KIND: Record<BriefKind, ShapeQuestion[]> = {
  document: [
    { id: 'doc-reader', target: 'audience', ask: 'Who reads it and what should they do or decide after reading it?' },
    { id: 'doc-tone', target: 'style.tone', ask: 'How should it sound: formal, friendly, short and direct?' },
    { id: 'doc-level', target: 'style.readingLevel', ask: 'How easy should it be to read: plain words for anyone, or for experts?' },
    { id: 'doc-template', target: 'style.template', ask: 'Is there a template or house style to follow (a company Word template, a past document)?' },
    { id: 'doc-length', target: 'constraints', ask: 'How long, by when, and in what format (Word, PDF, slides)?' },
    { id: 'doc-sources', target: 'list:references', ask: 'Are there sources, notes or past documents to work from?' },
  ],
  web: [
    { id: 'web-devices', target: 'constraints', ask: 'Where will people use it: phones, computers, both? Any browsers that must work?' },
    { id: 'web-accounts', target: 'any', ask: 'Do people need to sign in or have accounts? Whose data does it keep?' },
    { id: 'web-look', target: 'list:references', ask: 'Any sites or apps whose look or flow they like?' },
    { id: 'web-host', target: 'stack.choice', ask: 'Where should it run (their own server, a free host, only on their computer for now), and any tech they want or want to avoid?' },
  ],
  mobile: [
    { id: 'mob-platforms', target: 'constraints', ask: 'iPhone, Android or both? Does it need to work offline?' },
    { id: 'mob-device', target: 'any', ask: 'Does it use the camera, location, notifications or other phone features?' },
    { id: 'mob-store', target: 'any', ask: 'Should it go in the app stores, or just on their own phone for now?' },
    { id: 'mob-look', target: 'list:references', ask: 'Any apps whose look or flow they like?' },
  ],
  desktop: [
    { id: 'desk-os', target: 'constraints', ask: 'Windows, Mac, Linux, or several? Does it need to run without the internet?' },
    { id: 'desk-files', target: 'any', ask: 'What does it open, save or connect to on the computer?' },
    { id: 'desk-install', target: 'any', ask: 'How should people get it: an installer, a portable file, just for themselves?' },
  ],
  tool: [
    { id: 'tool-input', target: 'any', ask: 'What goes in and what comes out (files, text, a report)? How often will it run?' },
    { id: 'tool-where', target: 'constraints', ask: 'Where does it run (their computer, a server, on a schedule) and in what language, if they care?' },
  ],
  api: [
    { id: 'api-clients', target: 'audience', ask: 'Who or what calls it (an app, other services, the public)?' },
    { id: 'api-data', target: 'any', ask: 'What data does it keep or pass on, and does it need sign-in or keys?' },
    { id: 'api-host', target: 'stack.choice', ask: 'Where should it run, and any tech they want or want to avoid?' },
  ],
  extension: [
    { id: 'ext-browsers', target: 'constraints', ask: 'Which browsers: Chrome, Edge, Firefox, Safari?' },
    { id: 'ext-sites', target: 'any', ask: 'Which sites does it work on, and what may it read or change there?' },
  ],
  creative: [
    { id: 'cre-form', target: 'any', ask: 'What form does it take (a story, a song, pictures, a video) and how long or big?' },
    { id: 'cre-tone', target: 'style.tone', ask: 'What mood or style should it have?' },
    { id: 'cre-refs', target: 'list:references', ask: 'Anything it should feel like (works, artists, pictures they like)?' },
  ],
  other: [{ id: 'other-what', target: 'any', ask: 'What does a good result look like, in their words?' }],
};

/** The questions for a kind, in order (no kind yet: the start, then the common end). */
export function shapeQuestions(kind: BriefKind | null): ShapeQuestion[] {
  const middle = kind ? BY_KIND[kind] : [];
  // A document asks about its reader in its own words: the common audience question is left out.
  const start = kind === 'document' || kind === 'api' ? START.filter((q) => q.id !== 'audience') : START;
  return [...start, ...middle, ...END];
}

/** True when the brief already holds an answer for this question's target. */
export function targetFilled(b: ProjectBrief, target: string): boolean {
  if (target === 'any') return false;
  if (target.startsWith('list:')) {
    const l = briefListOf(target.slice(5));
    return Boolean(l && b[l].length);
  }
  const [a, k] = target.split('.') as [string, string | undefined];
  const v = (b as unknown as Record<string, unknown>)[a];
  const x = k && v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : v;
  return Array.isArray(x) ? x.length > 0 : Boolean(x);
}

export type ShapeStatus = 'active' | 'review' | 'done' | 'stopped';
export interface ShapeState {
  projectId: number;
  conversationId: string | null;
  status: ShapeStatus;
  /** Questions answered or skipped (ids). */
  done: string[];
  approvedVersion: number | null;
  startedAt: string;
  updatedAt: string;
}
export interface ShapeView extends ShapeState {
  kind: BriefKind | null;
  /** The question to ask now (undefined: all asked). */
  next?: ShapeQuestion;
  /** How many are left (the one now included), and of how many. */
  left: number;
  total: number;
}

type Row = { project_id: number; conversation_id: string | null; done: string; status: string; approved_version: number | null; started_at: string; updated_at: string };

function rowOf(app: AppContext, projectId: number): ShapeState | undefined {
  const r = intentDb(app).prepare('SELECT * FROM intent_shape WHERE project_id = ?').get(projectId) as Row | undefined;
  if (!r) return undefined;
  return { projectId, conversationId: r.conversation_id, status: (['active', 'review', 'done', 'stopped'].includes(r.status) ? r.status : 'stopped') as ShapeStatus, done: json<string[]>(r.done, []), approvedVersion: r.approved_version === null ? null : Number(r.approved_version), startedAt: r.started_at, updatedAt: r.updated_at };
}

function save(app: AppContext, s: ShapeState): void {
  intentDb(app)
    .prepare('INSERT INTO intent_shape (project_id, conversation_id, kind, done, status, approved_version, started_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET conversation_id = excluded.conversation_id, done = excluded.done, status = excluded.status, approved_version = excluded.approved_version, updated_at = excluded.updated_at')
    .run(s.projectId, s.conversationId, JSON.stringify(s.done.slice(0, 60)), s.status, s.approvedVersion, s.startedAt, s.updatedAt);
}

/** The interview of a project as it stands (undefined: never started). Questions the brief already answers count as done. */
export function shapeView(app: AppContext, projectId: number): ShapeView | undefined {
  const s = rowOf(app, projectId);
  if (!s) return undefined;
  const b = getBrief(app, projectId);
  const qs = shapeQuestions(b.kind);
  const open = qs.filter((q) => !s.done.includes(q.id) && !targetFilled(b, q.target));
  return { ...s, kind: b.kind, ...(s.status === 'active' && open[0] ? { next: open[0] } : {}), left: open.length, total: qs.length };
}

/** Starts (or picks up) the interview in a chat; a kind given is put in the brief first by the caller. */
export function startShape(app: AppContext, projectId: number, conversationId: string | null): ShapeView {
  if (!ownProject(app, projectId)) throw new Error('No such project.');
  const now = app.now().toISOString();
  const cur = rowOf(app, projectId);
  const s: ShapeState = cur && cur.status !== 'done' ? { ...cur, status: 'active', conversationId: conversationId ?? cur.conversationId, updatedAt: now } : { projectId, conversationId, status: 'active', done: [], approvedVersion: cur?.approvedVersion ?? null, startedAt: now, updatedAt: now };
  save(app, s);
  return shapeView(app, projectId)!;
}

/** The current question was answered (or skipped): the next one. */
export function shapeAdvance(app: AppContext, projectId: number, questionId?: string): ShapeView {
  const v = shapeView(app, projectId);
  if (!v || v.status !== 'active') throw new Error('Shape it is not running for this project. Start it first.');
  const id = questionId?.trim() || v.next?.id;
  if (id && !v.done.includes(id)) v.done.push(id);
  save(app, { ...v, updatedAt: app.now().toISOString() });
  return shapeView(app, projectId)!;
}

/** All asked: the one-page brief goes to the owner for OK (status review). */
export function shapeFinish(app: AppContext, projectId: number): ShapeView {
  const v = shapeView(app, projectId);
  if (!v) throw new Error('Shape it was never started for this project.');
  save(app, { ...v, status: 'review', updatedAt: app.now().toISOString() });
  return shapeView(app, projectId)!;
}

/** The owner's answer to the one-page brief: OK (done, the version is kept) or Change (back to active). */
export function shapeAnswer(app: AppContext, projectId: number, ok: boolean): ShapeView {
  const v = shapeView(app, projectId);
  if (!v) throw new Error('Shape it was never started for this project.');
  const version = getBrief(app, projectId).version;
  save(app, { ...v, status: ok ? 'done' : 'active', approvedVersion: ok ? version : v.approvedVersion, updatedAt: app.now().toISOString() });
  return shapeView(app, projectId)!;
}

/** Stops the interview (picked up again with start). */
export function shapeStop(app: AppContext, projectId: number): ShapeView | undefined {
  const v = shapeView(app, projectId);
  if (!v) return undefined;
  if (v.status === 'active') save(app, { ...v, status: 'stopped', updatedAt: app.now().toISOString() });
  return shapeView(app, projectId);
}

export function dropShape(app: AppContext, projectId: number): void {
  intentDb(app).prepare('DELETE FROM intent_shape WHERE project_id = ?').run(projectId);
}

/** Her note while shaping (in the interview's own chat only). */
export function shapeNote(app: AppContext, projectId: number, projectName: string, owner: string): string | undefined {
  const v = shapeView(app, projectId);
  if (!v || v.status !== 'active') return undefined;
  const q = (s: string) => JSON.stringify(s);
  if (!v.next) {
    return `[Note from the app: Shape it for ${q(projectName)}: every question is asked. Make sure the answers are in the brief, then call shape_it with action "finish": it shows ${owner} the one-page brief for OK.]`;
  }
  const where = v.next.target === 'any' ? 'wherever it fits in the brief (a field, a decision, a constraint or an assumption)' : v.next.target.startsWith('list:') ? `the brief's ${v.next.target.slice(5)} list (project_brief_item)` : `the brief's ${v.next.target} (project_brief update)`;
  return [
    `[Note from the app: Shape it is on for ${q(projectName)}. You are helping ${owner} work out what they want, one question at a time. ${v.total - v.left} of ${v.total} done.`,
    `Ask now, in your own words and in one or two short sentences: ${v.next.ask}`,
    `When ${owner} answers, put the answer in ${where} right away, then call shape_it action "next" to get the next question. If they don't know or want to skip, call shape_it action "skip". Their own words go in as they said them; anything you guess goes in as an assumption. Don't start building yet. If ${owner} wants to stop, call shape_it action "stop": it can be picked up later.]`,
  ].join('\n');
}

const LABEL: Record<string, string> = { kind: 'Kind', goal: 'Goal', audience: 'Who it is for', mustHave: 'Must have', niceToHave: 'Nice to have', notDoing: 'Not doing', constraints: 'Constraints' };

/** The one-page brief as short Markdown (the review card, the printable page, the export). */
export function onePageBrief(b: ProjectBrief, projectName: string, words: (s: string) => string = (s) => s, kindWord: (k: BriefKind) => string = (k) => k): string {
  const out = [`# ${projectName}`];
  if (isBriefEmpty(b)) return [...out, '', words('The brief is empty.')].join('\n');
  const line = (label: string, v: string) => (v ? out.push('', `**${words(label)}:** ${v}`) : undefined);
  const list = (label: string, a: string[]) => (a.length ? out.push('', `## ${words(label)}`, ...a.map((x) => `- ${x}`)) : undefined);
  if (b.kind) line(LABEL.kind!, kindWord(b.kind));
  line(LABEL.goal!, b.goal);
  line(LABEL.audience!, b.audience);
  list('Must have', b.mustHave);
  list('Nice to have', b.niceToHave);
  list('Not doing', b.notDoing);
  list('Constraints', b.constraints);
  if (b.stack.choice) line('Stack', `${b.stack.choice}${b.stack.reasons ? ` (${b.stack.reasons})` : ''}`);
  list('First version', b.scope.first);
  list('Later', b.scope.later);
  const st = [b.style.tone && `${words('Tone')}: ${b.style.tone}`, b.style.readingLevel && `${words('Reading level')}: ${b.style.readingLevel}`, b.style.template && `${words('Template')}: ${b.style.template}`].filter(Boolean) as string[];
  if (st.length) line('Style', st.join(' · '));
  list('Done means', b.doneMeans.map((d) => `${d.feature ? `${d.feature}: ` : ''}${d.text}`));
  list('Decisions', b.decisions.map((d) => `${d.what}${d.why ? ` (${d.why})` : ''}`));
  list('Assumptions', b.assumptions.filter((a) => a.status !== 'corrected').map((a) => a.text).concat(b.assumptions.filter((a) => a.status === 'corrected').map((a) => a.correction ?? a.text)));
  list('Open questions', b.questions.filter((q) => q.status === 'open').map((q) => q.text));
  list('Risks', b.risks.filter((r) => r.status === 'open').map((r) => `${r.text}${r.spike ? ` (${words('Try first')}: ${r.spike})` : ''}`));
  list('Glossary', b.glossary.map((g) => `${g.term}: ${g.meaning}`));
  list('References', b.references.map((r) => `${r.url ?? r.path ?? ''}${r.note ? ` (${r.note})` : ''}`));
  return out.join('\n');
}

/** A kind from loose words ("phone app", "website", "report") for the tool and the start flow. */
export function kindOf(raw: unknown): BriefKind | undefined {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return undefined;
  if ((BRIEF_KINDS as readonly string[]).includes(v)) return v as BriefKind;
  const words: [RegExp, BriefKind][] = [
    [/\b(doc|document|report|proposal|letter|essay|policy|sop|grant|resume|cv|plan|memo|spreadsheet|slides?|deck)\b/, 'document'],
    [/\b(phone|mobile|ios|android|iphone)\b/, 'mobile'],
    [/\b(web ?site|web ?app|website|webapp|web|site|pwa)\b/, 'web'],
    [/\b(desktop|windows app|mac app|electron|tauri)\b/, 'desktop'],
    [/\b(extension|add-?on|plugin for (chrome|firefox|edge))\b/, 'extension'],
    [/\b(api|service|backend|server)\b/, 'api'],
    [/\b(script|tool|cli|command line|automation)\b/, 'tool'],
    [/\b(story|song|book|novel|art|video|music|creative|poem)\b/, 'creative'],
  ];
  return words.find(([re]) => re.test(v))?.[1] ?? 'other';
}

export const shapeLine = (v: ShapeView | undefined): string => (!v ? 'Shape it was never started for this project.' : v.status === 'active' ? (v.next ? `Shape it: ${v.total - v.left} of ${v.total} done. Ask next: ${v.next.ask} (answer goes to ${v.next.target}; id ${v.next.id})` : 'Shape it: every question is asked. Call shape_it action "finish".') : v.status === 'review' ? 'Shape it: the one-page brief is waiting for the owner\'s OK.' : v.status === 'done' ? `Shape it is done (brief version ${v.approvedVersion ?? '?'} was OKed).` : `Shape it is stopped at ${v.total - v.left} of ${v.total}. Start it again to pick it up.`);
