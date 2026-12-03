import { cleanName } from './lib.js';

// window.__TAURI__ is there when the page runs inside the app (withGlobalTauri in tauri.conf.json).
const invoke = window.__TAURI__?.core?.invoke;

document.getElementById('greet').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = cleanName(document.getElementById('name').value);
  document.getElementById('out').textContent = invoke ? await invoke('greet', { name }) : `Hello, ${name} (open it in the app to reach the Rust side).`;
});
