import { addItem, parseList, removeItem, summary, toggleItem } from './lib.js';

const KEY = 'items';
let list = parseList(localStorage.getItem(KEY));
const $ = (s) => document.querySelector(s);

function save() {
  localStorage.setItem(KEY, JSON.stringify(list));
  draw();
}

function draw() {
  $('#list').replaceChildren(...list.map((it) => {
    const li = document.createElement('li');
    li.className = it.done ? 'done' : '';
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: it.done });
    box.setAttribute('aria-label', it.text);
    box.addEventListener('change', () => { list = toggleItem(list, it.id); save(); });
    const text = document.createElement('span');
    text.textContent = it.text;
    const del = Object.assign(document.createElement('button'), { textContent: 'Remove', type: 'button' });
    del.addEventListener('click', () => { list = removeItem(list, it.id); save(); });
    li.append(box, text, del);
    return li;
  }));
  $('#status').textContent = summary(list);
}

$('#add').addEventListener('submit', (e) => {
  e.preventDefault();
  list = addItem(list, $('#text').value);
  $('#text').value = '';
  save();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
draw();
