// F5: types for web/easy-start-words.js (test/t72-easy-start.test.ts imports it).
type T = (s: string, v?: Record<string, unknown>) => string;
export const STEP_IDS: string[];
export const FAIL_CODES: string[];
export function machineWords(m: { platform: string; ramGb: number; gpu?: { name: string; vramGb: number }; appleSilicon?: boolean; diskFreeGb?: number | null }, t: T): string[];
export function itemWords(id: string, plan: { ollama: { sizeGb: number; exact: boolean }; embed: { model: string; sizeGb: number }; chat: { model: string; sizeGb: number } }, t: T): string;
export function stepNow(id: string | null, percent: number | null, t: T): string;
export function failWords(code: string, t: T): { text: string; retry: boolean; link?: boolean };
export function easyWords(t: T): Record<string, string> & { total: (gb: number, free: number | null) => string; go: (gb: number) => string; ready: (model: string) => string };
