import { countWords, resultLine } from './lib.js';

const api = globalThis.chrome ?? globalThis.browser;
const out = document.getElementById('out');
const [tab] = await api.tabs.query({ active: true, currentWindow: true });
try {
  const [r] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.body?.innerText ?? '' });
  out.textContent = resultLine(countWords(r.result));
} catch {
  out.textContent = 'This page cannot be read by extensions.';
}
