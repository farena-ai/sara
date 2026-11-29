// C15: a picture engine refusing one of her look's pictures (its safety check) is said in plain words,
// not as a raw error. No imports: src/look.ts uses it without pulling in the engines' modules.
export type RefusingEngine = 'grok' | 'openai' | 'comfyui';

export const REFUSED: Record<RefusingEngine, string> = {
  grok: "Grok Imagine's safety check turned this picture down, so nothing was changed. Try other words, or another engine.",
  openai: "OpenAI's safety check turned this picture down, so nothing was changed. Try other words, or another engine.",
  comfyui: 'ComfyUI turned this picture down, so nothing was changed. Try other words.',
};

/** The readable message of an engine's error body (JSON `error` string or `error.message`, else the text). */
export function errorText(text: string): { message: string; code?: string } {
  try {
    const j = JSON.parse(text) as { error?: string | { message?: string; code?: string; type?: string } };
    if (typeof j.error === 'string') return { message: j.error };
    const code = j.error?.code ?? j.error?.type;
    return { message: j.error?.message ?? text.slice(0, 300), ...(code ? { code } : {}) };
  } catch {
    return { message: text.slice(0, 300) };
  }
}

/** True when an engine's error says its safety check refused the picture (not a key, quota or server problem). */
export function isRefusal(status: number, text: string): boolean {
  if (status !== 400 && status !== 403 && status !== 422) return false;
  const e = errorText(text);
  if (e.code && /moderation|content_policy|safety|filtered/i.test(e.code)) return true;
  return /safety (system|check|filter)|content (policy|moderation)|moderation|rejected by|filtered|inappropriate|not allowed to generate/i.test(e.message);
}

/** Grok Imagine's answer for a look picture: the plain refusal, or "The picture service said …". */
export function grokError(status: number, text: string): string {
  if (isRefusal(status, text)) return REFUSED.grok;
  return `The picture service said ${status}: ${errorText(text).message}`;
}
