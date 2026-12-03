// The page: talks to the app only through window.app (preload.js).
const text = document.getElementById('text');
const out = document.getElementById('count');
text.addEventListener('input', async () => {
  const c = await window.app.count(text.value);
  out.textContent = `${c.words} words, ${c.chars} characters`;
});
