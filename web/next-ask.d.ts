export function touchFirst(mm?: ((q: string) => { matches: boolean }) | undefined): boolean;
export function basePlaceholder(input: any): string;
export function setBasePlaceholder(input: any, v: string): void;
export function initNextAsk(o: {
  input: any;
  chip?: any;
  ask: (convId: string) => Promise<{ text?: string | null } | null | undefined>;
  current: () => string | null | undefined;
  busy?: () => boolean;
  touch?: () => boolean;
  doc?: any;
}): { offer(convId: string): Promise<void>; clear(): void; accept(): boolean; state: { text: string | null; convId: string | null; round: number; placeholder: string | null; accepting: boolean } };
