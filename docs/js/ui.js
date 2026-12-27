// Text always goes in as text, never as HTML, so nothing in a note or ticket can run as code.
export function el(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const n = document.createElement(name || 'div');
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return n;
}
export const $ = s => document.querySelector(s);
let timer;
export function toast(text, action, onAction) {
  const t = $('#toast');
  t.replaceChildren(el('span', {}, text), action ? el('button', { type: 'button', onclick: () => { t.hidden = true; onAction(); } }, action) : '');
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { t.hidden = true; }, action ? 8000 : 5000);
}
