// T190 (D4): "no timer of its own" checked by running the code and counting the timers Node holds
// (instead of reading the source for setInterval / setTimeout as text).

const timeouts = (): number => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

/**
 * Runs `fn` and returns how many timers it left running (timers it started and cleared again, or that
 * already fired, don't count). Node's own timers from other work in the test may come and go: callers
 * compare against 0 for code that must leave none.
 */
export async function timersLeftBy(fn: () => unknown): Promise<number> {
  // Let timers from earlier steps settle first.
  await new Promise((r) => setImmediate(r));
  const before = timeouts();
  await fn();
  await new Promise((r) => setImmediate(r));
  return Math.max(0, timeouts() - before);
}
