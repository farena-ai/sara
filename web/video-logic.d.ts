// T185: types for web/video-logic.js (src/call-mood.ts reads her face cue words to colour her voice on calls).
export type Expression = 'hurt' | 'caring' | 'sleepy' | 'playful' | 'happy';
export const CUE_WORDS: Record<Expression, Record<string, string[]>>;
export const CUE_MARKS: Record<Expression, string[]>;
export function expressionFromText(text: unknown): Expression | null;
export function formatCallTime(ms: unknown): string;
export function fitWithin(width: unknown, height: unknown, max?: number): { width: number; height: number };
export const MIN_GAP_MS: number;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const FramePacer: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const CaptionLog: any;
export const SIG_W: number;
export const SIG_H: number;
export function frameSig(rgba: ArrayLike<number>): string;
export function sigChanged(a: string | null | undefined, b: string): boolean;
