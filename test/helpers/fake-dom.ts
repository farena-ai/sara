// T183 (D4): a small document for running web modules in Node, so web tests check what a module does
// (what it draws, what it asks the server, what a key or a click changes) instead of matching its
// source text. Enough of the DOM for the modules we drive: elements with attributes, data-*, classes,
// children, text, focus and bubbling events, and querySelector(All) with the usual selector forms
// (tag, #id, .class, [attr], [attr="v"], :not(...), descendant and child combinators, comma lists).
// Not a browser: no layout, no styles, no innerHTML parsing.
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../helpers.ts';

type Listener = (e: FakeEvent) => void;

export class FakeEvent {
  type: string;
  target: FakeElement | null = null;
  currentTarget: FakeElement | FakeDocument | null = null;
  defaultPrevented = false;
  stopped = false;
  bubbles: boolean;
  key?: string;
  constructor(type: string, init: { bubbles?: boolean; key?: string } = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? true;
    if (init.key !== undefined) this.key = init.key;
  }
  preventDefault(): void {
    this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.stopped = true;
  }
}

const dataKey = (attr: string) => attr.slice(5).replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
const dataAttr = (key: string) => `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

export class FakeElement {
  readonly tagName: string;
  readonly ownerDocument: FakeDocument;
  readonly attrs = new Map<string, string>();
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  /** T195: text nodes included, as in a browser (nodeType 3 for text, 1 for elements). */
  get childNodes(): FakeElement[] {
    return this.children;
  }
  get nodeType(): number {
    return this.tagName === '#TEXT' ? 3 : 1;
  }
  #text = '';
  #listeners = new Map<string, Listener[]>();
  value = '';
  type = '';
  placeholder = '';
  checked = false;
  disabled = false;
  tabIndex = 0;
  readonly dataset: Record<string, string>;
  readonly classList: { add: (...c: string[]) => void; remove: (...c: string[]) => void; toggle: (c: string, on?: boolean) => boolean; contains: (c: string) => boolean };

  constructor(doc: FakeDocument, tag: string) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    const el = this;
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_t, k) => (typeof k === 'string' ? (el.attrs.get(dataAttr(k)) ?? undefined) : undefined),
      set: (_t, k, v) => (el.attrs.set(dataAttr(String(k)), String(v)), true),
      has: (_t, k) => el.attrs.has(dataAttr(String(k))),
      deleteProperty: (_t, k) => (el.attrs.delete(dataAttr(String(k))), true),
      ownKeys: () => [...el.attrs.keys()].filter((a) => a.startsWith('data-')).map(dataKey),
      getOwnPropertyDescriptor: (_t, k) => (el.attrs.has(dataAttr(String(k))) ? { enumerable: true, configurable: true, value: el.attrs.get(dataAttr(String(k))) } : undefined),
    });
    const classes = () => new Set((el.attrs.get('class') ?? '').split(/\s+/).filter(Boolean));
    const write = (s: Set<string>) => el.attrs.set('class', [...s].join(' '));
    this.classList = {
      add: (...c) => write(new Set([...classes(), ...c])),
      remove: (...c) => {
        const s = classes();
        for (const x of c) s.delete(x);
        write(s);
      },
      toggle: (c, on) => {
        const s = classes();
        const want = on ?? !s.has(c);
        if (want) s.add(c);
        else s.delete(c);
        write(s);
        return want;
      },
      contains: (c) => classes().has(c),
    };
  }

  get id(): string {
    return this.attrs.get('id') ?? '';
  }
  set id(v: string) {
    this.attrs.set('id', v);
  }
  get className(): string {
    return this.attrs.get('class') ?? '';
  }
  set className(v: string) {
    this.attrs.set('class', v);
  }
  get hidden(): boolean {
    return this.attrs.has('hidden');
  }
  set hidden(v: boolean) {
    if (v) this.attrs.set('hidden', '');
    else this.attrs.delete('hidden');
  }
  get title(): string {
    return this.attrs.get('title') ?? '';
  }
  set title(v: string) {
    this.attrs.set('title', v);
  }
  get textContent(): string {
    return this.#text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.#text = String(v ?? '');
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  get nextElementSibling(): FakeElement | null {
    const sibs = this.parentNode?.children ?? [];
    return sibs[sibs.indexOf(this) + 1] ?? null;
  }
  get previousElementSibling(): FakeElement | null {
    const sibs = this.parentNode?.children ?? [];
    return sibs[sibs.indexOf(this) - 1] ?? null;
  }
  get firstElementChild(): FakeElement | null {
    return this.children.find((c) => c.tagName !== '#TEXT') ?? null;
  }
  get childElementCount(): number {
    return this.children.filter((c) => c.tagName !== '#TEXT').length;
  }
  get isConnected(): boolean {
    let n: FakeElement | null = this;
    while (n.parentNode) n = n.parentNode;
    return n === this.ownerDocument.documentElement;
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  toggleAttribute(k: string, on?: boolean): boolean {
    const want = on ?? !this.attrs.has(k);
    if (want) this.attrs.set(k, '');
    else this.attrs.delete(k);
    return want;
  }

  #adopt(kids: (FakeElement | string)[]): FakeElement[] {
    return kids.map((k) => {
      const el = typeof k === 'string' ? this.ownerDocument.createTextNode(k) : k;
      el.remove();
      el.parentNode = this;
      return el;
    });
  }
  append(...kids: (FakeElement | string)[]): void {
    this.children.push(...this.#adopt(kids));
  }
  appendChild(k: FakeElement): FakeElement {
    this.append(k);
    return k;
  }
  prepend(...kids: (FakeElement | string)[]): void {
    this.children.unshift(...this.#adopt(kids));
  }
  replaceChildren(...kids: (FakeElement | string)[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.#text = '';
    this.append(...kids);
  }
  insertBefore(k: FakeElement, ref: FakeElement | null): FakeElement {
    if (k === ref) return k;
    const [el] = this.#adopt([k]);
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(el!);
    else this.children.splice(i, 0, el!);
    return k;
  }
  before(...kids: (FakeElement | string)[]): void {
    const p = this.parentNode;
    if (!p) return;
    for (const k of kids) p.insertBefore(typeof k === 'string' ? this.ownerDocument.createTextNode(k) : k, this);
  }
  after(...kids: (FakeElement | string)[]): void {
    const p = this.parentNode;
    if (!p) return;
    const sibs = p.children;
    const next = sibs.slice(sibs.indexOf(this) + 1).find((x) => !kids.includes(x)) ?? null;
    for (const k of kids) p.insertBefore(typeof k === 'string' ? this.ownerDocument.createTextNode(k) : k, next);
  }
  remove(): void {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  contains(other: unknown): boolean {
    for (let n = other as FakeElement | null; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  closest(sel: string): FakeElement | null {
    for (let n: FakeElement | null = this; n; n = n.parentNode) if (n.matches(sel)) return n;
    return null;
  }
  matches(sel: string): boolean {
    return matchesList(this, sel);
  }
  querySelectorAll(sel: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (n: FakeElement) => {
      for (const c of n.children) {
        if (c.tagName !== '#TEXT' && matchesList(c, sel, this)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): FakeElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  getElementsByTagName(tag: string): FakeElement[] {
    return this.querySelectorAll(tag);
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(fn);
    this.#listeners.set(type, list);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  /** Runs this element's own listeners for the event (no bubbling). */
  fire(e: FakeEvent): void {
    e.currentTarget = this;
    for (const fn of [...(this.#listeners.get(e.type) ?? [])]) fn(e);
  }
  dispatchEvent(e: FakeEvent): boolean {
    e.target ??= this;
    for (let n: FakeElement | null = this; n && !e.stopped; n = e.bubbles ? n.parentNode : null) n.fire(e);
    if (e.bubbles && !e.stopped && this.isConnected) this.ownerDocument.fire(e);
    return !e.defaultPrevented;
  }
  click(): void {
    if (!this.disabled) this.dispatchEvent(new FakeEvent('click'));
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  blur(): void {
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
  }
  scrollIntoView(): void {}
  showModal(): void {
    this.attrs.set('open', '');
  }
  show(): void {
    this.attrs.set('open', '');
  }
  close(): void {
    this.attrs.delete('open');
    this.fire(new FakeEvent('close', { bubbles: false }));
  }
  get open(): boolean {
    return this.attrs.has('open');
  }
  getBoundingClientRect() {
    return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
}

/** Text between elements (only its textContent counts; selectors never match it). */
class FakeText extends FakeElement {
  constructor(doc: FakeDocument, text: string) {
    super(doc, '#text');
    this.textContent = text;
  }
}

export class FakeDocument {
  readonly documentElement: FakeElement;
  readonly head: FakeElement;
  readonly body: FakeElement;
  activeElement: FakeElement | null;
  #listeners = new Map<string, Listener[]>();
  constructor() {
    this.documentElement = new FakeElement(this, 'html');
    this.head = new FakeElement(this, 'head');
    this.body = new FakeElement(this, 'body');
    this.documentElement.append(this.head, this.body);
    this.activeElement = this.body;
  }
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
  createElementNS(_ns: string, tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
  createTextNode(text: string): FakeElement {
    return new FakeText(this, text);
  }
  createDocumentFragment(): FakeElement {
    return new FakeElement(this, '#fragment');
  }
  getElementById(id: string): FakeElement | null {
    return this.querySelector(`#${id}`);
  }
  querySelectorAll(sel: string): FakeElement[] {
    return matchesList(this.documentElement, sel) ? [this.documentElement, ...this.documentElement.querySelectorAll(sel)] : this.documentElement.querySelectorAll(sel);
  }
  querySelector(sel: string): FakeElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  addEventListener(type: string, fn: Listener): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(fn);
    this.#listeners.set(type, list);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  fire(e: FakeEvent): void {
    e.currentTarget = this;
    for (const fn of [...(this.#listeners.get(e.type) ?? [])]) fn(e);
  }
  dispatchEvent(e: FakeEvent): boolean {
    this.fire(e);
    return !e.defaultPrevented;
  }
  /** Sends a key press to the focused element (it bubbles up to the document like a real one). */
  key(key: string): FakeEvent {
    const e = new FakeEvent('keydown', { key });
    (this.activeElement ?? this.body).dispatchEvent(e);
    return e;
  }
}

// ---------- selectors ----------

type Simple = { tag?: string; id?: string; classes: string[]; attrs: { name: string; value?: string }[]; nots: string[] };

function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const c of s) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === sep && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

function parseCompound(s: string): Simple {
  const out: Simple = { classes: [], attrs: [], nots: [] };
  const tag = /^(\*|[a-zA-Z][\w-]*)/.exec(s);
  let at = 0;
  if (tag) {
    if (tag[1] !== '*') out.tag = tag[1]!.toUpperCase();
    at = tag[0].length;
  }
  const re = /#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)"|='([^']*)'|=([\w-]+))?\]|:not\(((?:[^()]|\([^()]*\))*)\)/y;
  while (at < s.length) {
    re.lastIndex = at;
    const m = re.exec(s);
    if (!m) throw new Error(`fake-dom: selector not understood: ${s}`);
    at = re.lastIndex;
    if (m[1]) out.id = m[1];
    else if (m[2]) out.classes.push(m[2]);
    else if (m[3]) out.attrs.push({ name: m[3], value: m[4] ?? m[5] ?? m[6] });
    else if (m[7] !== undefined) out.nots.push(m[7]);
  }
  return out;
}

function matchesSimple(el: FakeElement, c: Simple): boolean {
  if (el.tagName === '#TEXT') return false;
  if (c.tag && el.tagName !== c.tag) return false;
  if (c.id && el.id !== c.id) return false;
  for (const k of c.classes) if (!el.classList.contains(k)) return false;
  for (const a of c.attrs) {
    if (!el.attrs.has(a.name)) return false;
    if (a.value !== undefined && el.attrs.get(a.name) !== a.value) return false;
  }
  for (const n of c.nots) if (matchesList(el, n)) return false;
  return true;
}

/** One complex selector ("a b > c"), matched right to left. */
function matchesComplex(el: FakeElement, sel: string, scope?: FakeElement): boolean {
  // T195: split on whitespace outside brackets only, so `:not(.a, b)` stays one compound.
  const tokens: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of sel) {
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (depth === 0 && (/\s/.test(c) || c === '>')) {
      if (cur) tokens.push(cur);
      cur = '';
      if (c === '>') tokens.push('>');
      continue;
    }
    cur += c;
  }
  if (cur) tokens.push(cur);
  const parts: { simple: Simple; comb: ' ' | '>' }[] = [];
  let comb: ' ' | '>' = ' ';
  for (const tk of tokens) {
    if (tk === '>') {
      comb = '>';
      continue;
    }
    parts.push({ simple: parseCompound(tk), comb });
    comb = ' ';
  }
  const inScope = (n: FakeElement) => !scope || scope.contains(n);
  const go = (node: FakeElement | null, i: number): boolean => {
    if (!node || !matchesSimple(node, parts[i]!.simple)) return false;
    if (i === 0) return true;
    if (parts[i]!.comb === '>') return node.parentNode ? inScope(node.parentNode) && go(node.parentNode, i - 1) : false;
    for (let p = node.parentNode; p && inScope(p); p = p.parentNode) if (go(p, i - 1)) return true;
    return false;
  };
  return go(el, parts.length - 1);
}

function matchesList(el: FakeElement, sel: string, scope?: FakeElement): boolean {
  return splitTop(sel, ',').some((s) => matchesComplex(el, s, scope));
}

// ---------- installing it ----------

export interface FakeWindow {
  document: FakeDocument;
  /** Restores the globals that were there before. */
  restore: () => void;
}

/**
 * Puts a fresh document (and the few window globals web modules read) on globalThis. Call `restore()`
 * when the test ends (t.after) so other tests in the file see Node as it was.
 */
export function installFakeDom(extra: Record<string, unknown> = {}): FakeWindow {
  const doc = new FakeDocument();
  const mem = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  const set: Record<string, unknown> = {
    document: doc,
    window: globalThis,
    Node: FakeElement,
    Element: FakeElement,
    HTMLElement: FakeElement,
    Event: FakeEvent,
    KeyboardEvent: FakeEvent,
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
    matchMedia: (q: string) => ({ matches: /min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    ...extra,
  };
  const before = new Map(Object.keys(set).map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]));
  for (const [k, v] of Object.entries(set)) Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  return {
    document: doc,
    restore() {
      for (const [k, d] of before) {
        if (d) Object.defineProperty(g, k, d);
        else delete g[k];
      }
    },
  };
}

/** Builds elements from a small tree: el('div', { id: 'x', class: 'a b', hidden: '' }, child, 'text'). */
export function el(doc: FakeDocument, tag: string, attrs: Record<string, string | boolean> = {}, ...kids: (FakeElement | string)[]): FakeElement {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false) e.setAttribute(k, v === true ? '' : v);
  e.append(...kids);
  return e;
}

let hooked = false;
/**
 * web/naming.js imports /identity.js, which the server builds from src/identity.ts: the same here, so
 * a web module can be imported as it is (with its real t() and brand words).
 */
export function hookWebIdentity(): void {
  if (hooked) return;
  hooked = true;
  const identity = pathToFileURL(join(ROOT, 'src', 'identity.ts')).href;
  registerHooks({
    resolve: (spec, context, next) => (spec === './identity.js' && String(context.parentURL).endsWith('/web/naming.js') ? next(identity, context) : next(spec, context)),
  });
}

/** Lets queued promise callbacks and zero timers run (a click handler that awaits, then draws). */
export const settle = async (rounds = 5): Promise<void> => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
