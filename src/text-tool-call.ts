// T146: tool calls a model wrote as XML-like text instead of a real call. toolCallFromText
// (src/chat.ts) reads the JSON forms; this reads the two tag forms models are known to write:
//
//   <tool_call><function=read_file><parameter=path>src/a.ts</parameter></function></tool_call>
//     (Qwen3 coder and its fine-tunes; the <tool_call> wrapper is optional)
//   <function_calls><invoke name="read_file"><parameter name="path">src/a.ts</parameter></invoke></function_calls>
//     (the wrapper is optional)
//
// Same rule as the JSON forms: the WHOLE answer must be one call naming a tool offered this step.
// Prose around it, two calls, a tool not offered, or a repeated parameter: no call, her words stay.
import type { ToolSpec } from './providers/types.ts';

export interface TextCall {
  name: string;
  arguments: Record<string, unknown>;
}

const MAX_TEXT = 20_000;

/** A parameter's value: as written, or read as JSON when the tool's schema says it is not a string. */
function valueFor(raw: string, schema: unknown): unknown {
  // One newline after the opening tag and one before the closing tag are layout, not the value.
  const v = raw.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  const type = schema && typeof schema === 'object' ? (schema as { type?: unknown }).type : undefined;
  const types = Array.isArray(type) ? type : [type];
  if (types.includes('string') || types.every((t) => t === undefined)) return v;
  try {
    return JSON.parse(v.trim());
  } catch {
    return v;
  }
}

function propsOf(spec: ToolSpec | undefined): Record<string, unknown> {
  const p = spec?.parameters?.properties;
  return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
}

/** Reads `<tag NAME>value</tag>` pairs; undefined when anything else is between them or a name repeats. */
function params(body: string, open: RegExp, close: string, spec: ToolSpec | undefined): Record<string, unknown> | undefined {
  const props = propsOf(spec);
  const out: Record<string, unknown> = {};
  let rest = body.trim();
  while (rest) {
    const m = open.exec(rest);
    if (!m || m.index !== 0) return undefined;
    const key = m[1]!.trim();
    const end = rest.indexOf(close, m[0].length);
    if (!key || end < 0 || Object.hasOwn(out, key) || key === '__proto__') return undefined;
    out[key] = valueFor(rest.slice(m[0].length, end), props[key]);
    rest = rest.slice(end + close.length).trim();
  }
  return out;
}

/**
 * T146: one tool call written in a tag form (see the top of this file), or undefined. `offered` are
 * the tools offered this step; their schemas decide which values are read as numbers, true/false,
 * lists or objects.
 */
export function xmlToolCallFromText(text: string, offered: readonly ToolSpec[]): TextCall | undefined {
  let t = text.trim();
  if (!t.startsWith('<') || !t.endsWith('>') || t.length > MAX_TEXT) return undefined;
  const wrapped = /^<(tool_call|function_calls)>([\s\S]*)<\/\1>$/i.exec(t);
  if (wrapped) t = wrapped[2]!.trim();
  // Qwen3 coder: <function=NAME> … </function>
  let m = /^<function=([^>\s]+)>([\s\S]*)<\/function>$/i.exec(t);
  if (m) {
    const spec = offered.find((s) => s.name === m![1]);
    if (!spec || /<function[=\s>]/i.test(m[2]!)) return undefined;
    const args = params(m[2]!, /^<parameter=([^>]+)>/i, '</parameter>', spec);
    return args ? { name: spec.name, arguments: args } : undefined;
  }
  // <invoke name="NAME"> … </invoke>
  m = /^<invoke\s+name="([^"]+)"\s*>([\s\S]*)<\/invoke>$/i.exec(t);
  if (m) {
    const spec = offered.find((s) => s.name === m![1]);
    if (!spec || /<invoke[\s>]/i.test(m[2]!)) return undefined;
    const args = params(m[2]!, /^<parameter\s+name="([^"]+)"\s*>/i, '</parameter>', spec);
    return args ? { name: spec.name, arguments: args } : undefined;
  }
  return undefined;
}
