// The parts list. It lives in parts.json on the project-log branch, next to the notes.
import { local } from './store.js';
import * as G from './gh.js';
import { el, $, toast } from './ui.js';

export const STATUS = ['Needed', 'Under delivery', 'Available', 'Integrated'];
export const SYSTEMS = ['Electrical', 'Mechanical', 'Structural', 'Other'];
const SHOPS = { 'temu.com': 'Temu', 'amazon.': 'Amazon', 'aliexpress.': 'AliExpress', 'trademe.co.nz': 'Trade Me', 'bunnings.': 'Bunnings', 'jaycar.': 'Jaycar', 'pbtech.': 'PB Tech', 'mitre10.': 'Mitre 10', 'ebay.': 'eBay', 'mouser.': 'Mouser', 'digikey.': 'DigiKey', 'element14.': 'element14', 'adafruit.com': 'Adafruit', 'sparkfun.com': 'SparkFun', 'nicegear.': 'Nicegear' };
const CAD = /\.(stl|step|stp|3mf|f3d|f3z|sldprt|ipt|obj|dxf|kicad_pcb)$/i;

// ---------- reading what you type ----------
const HINTS = [
  ['Electrical', /\b(wires?|cables?|leds?|neopixels?|resistors?|capacitors?|motors?|servos?|drivers?|esp32|arduino|raspberry|pi|sensors?|batter(y|ies)|psu|power supply|pcbs?|boards?|switch(es)?|connectors?|fans?|mosfets?|relays?|controllers?|displays?|gauge|solder|breadboard|usb)\b/i],
  ['Mechanical', /\b(bearings?|screws?|bolts?|nuts?|t-nuts?|washers?|inserts?|springs?|belts?|pulleys?|gears?|rods?|shafts?|hinges?|magnets?|couplers?)\b/i],
  ['Structural', /\b(extrusions?|brackets?|panels?|petg|pla|filament|housings?|covers?|frames?|bars?|supports?|grills?|plates?|acrylic|polycarbonate|plywood|pine|wood|sheets?)\b/i],
];
export const guessSystem = name => HINTS.find(h => h[1].test(name))?.[0] || 'Other';

function fromLink(url) {
  let u; try { u = new URL(url); } catch { return {}; }
  if (!/^https?:$/.test(u.protocol)) return {};
  const host = u.hostname.replace(/^www\./, ''), shop = Object.entries(SHOPS).find(([k]) => host.includes(k))?.[1] || host.split('.')[0].replace(/^./, c => c.toUpperCase());
  const words = u.pathname.split('/').map(p => { try { return decodeURIComponent(p); } catch { return p; } })
    .map(p => p.replace(/\.html?$/i, '').replace(/-g-\d+$/i, '').split(/[-_+ ]+/).filter(w => w && !/^\d{5,}$/.test(w)))
    .filter(w => w.length > 1 && w.join('').replace(/[^a-z]/gi, '').length > 5).sort((a, b) => b.length - a.length)[0] || [];
  const name = words.slice(0, 8).join(' ');
  return { link: u.href, shop, name: name && name[0].toUpperCase() + name.slice(1) };
}
export function readPart(text, shops = []) {
  let s = ' ' + text.trim() + ' ', out = { qty: 1, price: null, shop: '', link: '' };
  s = s.replace(/\shttps?:\/\/\S+/i, m => { out = { ...out, ...fromLink(m.trim()) }; return ' '; });
  const linkName = out.name;
  s = s.replace(/\s(?:nz)?\$\s?(\d[\d,]*(?:\.\d{1,2})?)(?=\s)/i, (m, p) => { out.price = Number(p.replace(/,/g, '')); return ' '; });
  s = s.replace(/^\s(\d{1,4})\s?[x×]\s+/i, (m, q) => { out.qty = Number(q); return ' '; });
  if (out.qty === 1) s = s.replace(/\s(?:[x×]|qty\s?:?\s?)(\d{1,4})(?=\s)|\s[x×]\s(\d{1,4})(?=\s*$)/i, (m, q, r) => { out.qty = Number(q || r); return ' '; }); // "M3 x 10 bolts" is a size
  const known = [...new Set([...shops, ...Object.values(SHOPS), 'Ali Express', 'Mitre 10'])].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const k of known) {
    const at = new RegExp(`\\s(?:from\\s+|at\\s+)?${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
    if (at.test(s)) { out.shop = k; s = s.replace(at, ' '); break; }
  }
  if (!out.shop) s = s.replace(/\sfrom\s+(\S.*?)\s*$/i, (m, k) => { out.shop = k; return ' '; });
  out.qty ||= 1;
  out.name = s.replace(/\s+/g, ' ').trim() || linkName || '';
  out.system = guessSystem(out.name);
  return out;
}
export const fileKey = path => path.split('/').pop().replace(CAD, '').trim().toLowerCase();
export const cadFiles = paths => paths.filter(p => CAD.test(p));
const fileName = path => { const n = path.split('/').pop().replace(CAD, '').replace(/[_-]+/g, ' ').trim(); return n[0].toUpperCase() + n.slice(1); };

export const money = n => '$' + n.toLocaleString('en-NZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const total = list => list.reduce((n, p) => n + (p.price || 0), 0);

// ---------- keeping it ----------
const blank = () => ({ parts: [], skip: [] });
const opsKey = repo => 'parts-ops:' + repo;
// Changes are small steps replayed on top of whatever is on GitHub, so two devices don't undo each other.
function replay(data, ops) {
  const parts = new Map((data?.parts || []).map(p => [p.id, p])), skip = new Set(data?.skip || []);
  for (const o of ops) {
    if (o.set) parts.set(o.set.id, { ...parts.get(o.set.id), ...o.set });
    if (o.del) parts.delete(o.del);
    if (o.skip) skip.add(o.skip);
    if (o.unskip) skip.delete(o.unskip);
  }
  return { parts: [...parts.values()], skip: [...skip] };
}
async function fetchParts(repo) {
  const f = (await G.listFiles(repo)).find(x => x.path === 'parts.json');
  if (!f) return blank();
  return { ...blank(), ...JSON.parse(new TextDecoder().decode(await G.readBlob(repo, f.sha))) };
}
export async function getParts(repo) { return replay(await fetchParts(repo), local.get(opsKey(repo), [])).parts; }

export function partsPage({ project, ask, fail }) {
  const s = { repo: null, base: blank(), files: [], open: null, q: '', status: '', state: 'idle', now: local.get('part-status', 'Needed') };
  const data = () => replay(s.base, local.get(opsKey(s.repo), []));
  let timer, sending = null;

  function change(op) {
    local.set(opsKey(s.repo), [...local.get(opsKey(s.repo), []), op]);
    clearTimeout(timer); timer = setTimeout(() => send(s.repo), 1500);
    s.state = 'saving'; draw();
  }
  function send(repo) {
    clearTimeout(timer);
    return sending = (sending || Promise.resolve()).then(async () => {
      const ops = local.get(opsKey(repo), []);
      if (!ops.length || !local.get('token')) return;
      try {
        const next = replay(await fetchParts(repo), ops);
        await G.saveFiles(repo, [{ path: 'parts.json', text: JSON.stringify(next, null, 2) + '\n' }], 'Update parts');
        local.set(opsKey(repo), local.get(opsKey(repo), []).slice(ops.length));
        if (s.repo === repo) { s.base = next; s.state = local.get(opsKey(repo), []).length ? 'saving' : 'saved'; local.set('parts:' + repo, next); }
      } catch (e) { if (s.repo === repo) s.state = e.status === 0 ? 'offline' : 'failed'; if (e.status) fail(e); }
      if (s.repo === repo) draw();
    });
  }
  async function load() {
    const repo = project();
    if (s.repo !== repo) Object.assign(s, { repo, base: local.get('parts:' + repo) || blank(), files: [], open: null, q: '', status: '', state: 'idle' });
    draw();
    if (!repo || !local.get('token')) return;
    try {
      const [base, files] = await Promise.all([fetchParts(repo), G.projectFiles(repo).catch(() => [])]);
      if (s.repo !== repo) return;
      s.base = base; local.set('parts:' + repo, base); s.files = cadFiles(files);
      if (local.get(opsKey(repo), []).length) { s.state = 'saving'; send(repo); }
    } catch (e) { if (s.repo !== repo) return; s.state = e.status === 0 ? 'offline' : 'failed'; if (e.status) fail(e); }
    draw();
  }
  // CAD files that aren't in the list yet. The same name in two formats counts once.
  function found(paths = s.files, d = data()) {
    const have = new Set([...d.parts.map(p => p.file && fileKey(p.file)), ...d.parts.map(p => p.name.toLowerCase()), ...d.skip]), out = new Map();
    for (const p of paths) { const k = fileKey(p); if (k && !have.has(k) && !have.has(fileName(p).toLowerCase()) && !out.has(k)) out.set(k, p); }
    return [...out].map(([key, path]) => ({ key, path, name: fileName(path) }));
  }
  const add = (p, quiet) => {
    const part = { id: crypto.randomUUID().slice(0, 8), name: p.name, qty: p.qty || 1, price: p.price ?? null, shop: p.shop || '', link: p.link || '', system: p.system || guessSystem(p.name), status: s.now, file: p.file || '', added: new Date().toISOString() };
    if (!part.name) { part.name = part.shop ? `Part from ${part.shop}` : 'New part'; s.open = part.id; }
    change({ set: part });
    if (!quiet) toast(`Added ${part.name}.`, 'Undo', () => change({ del: part.id }));
    return part;
  };
  const addFile = f => add({ name: f.name, file: f.path, system: 'Structural' }, true);

  // ---------- the page ----------
  const box = $('#parts');
  const input = el('input', { id: 'new-part', placeholder: '4x 10mm bearings $15.55 Temu, or paste a link', 'aria-label': 'New part', maxLength: 600, autocomplete: 'off', enterKeyHint: 'done', oninput: preview });
  const hint = el('p.hint', { id: 'part-hint', 'aria-live': 'polite' });
  const shops = () => [...new Set(data().parts.map(p => p.shop).filter(Boolean))];
  const describe = p => [`${p.qty} ${p.name || '(name it next)'}`, p.price != null && money(p.price), p.shop && `from ${p.shop}`, p.system].filter(Boolean).join(', ');
  function preview() { hint.textContent = input.value.trim() ? `Enter adds: ${describe(readPart(input.value, shops()))}` : 'Quantity, price and shop are picked out for you. The price is for the whole line.'; }
  const form = el('form', { id: 'add-part', onsubmit: e => {
    e.preventDefault();
    if (!input.value.trim() || !s.repo) return;
    const p = readPart(input.value, shops()); input.value = ''; preview(); add(p);
  } }, input, el('div.lanes', { role: 'radiogroup', 'aria-label': 'Status for new parts' }, STATUS.slice(0, 3).map(x => el('label', {}, el('input', { type: 'radio', name: 'part-status', value: x, checked: x === s.now, onchange: () => { s.now = x; local.set('part-status', x); input.focus(); } }), el('span', {}, x)))), hint);
  const offers = el('div'), table = el('section', { id: 'part-list' });
  box.append(form, offers, table);

  const field = (p, k, name, props = {}) => el('label.pf', {}, name, el('input', { value: p[k] ?? '', ...props, onchange: e => {
    let v = e.target.value.trim();
    if (k === 'qty') v = Math.max(0, Math.round(Number(v)) || 0);
    if (k === 'price') v = v === '' ? null : Math.max(0, Number(v) || 0);
    if (k === 'name' && !v) { e.target.value = p.name; return; }
    change({ set: { id: p.id, [k]: v } });
  } }));
  const pick = (p, k, list, name) => el('select', { 'aria-label': `${name} of ${p.name}`, onchange: e => change({ set: { id: p.id, [k]: e.target.value } }) }, [...new Set([...list, p[k]])].map(o => el('option', { value: o, selected: o === p[k] }, o)));

  let behind = false;
  box.addEventListener('focusout', () => setTimeout(() => { if (behind) draw(); }));
  function draw() {
    if (table.contains(document.activeElement) && document.activeElement.matches('input')) { behind = true; return; } // don't disturb typing
    behind = false;
    const d = data(), new_ = found();
    form.hidden = !s.repo;
    offers.replaceChildren(new_.length ? el('section', { id: 'found' }, el('h2', {}, 'Found in your files'), el('p.hint', {}, 'CAD files in this project that aren’t in your parts list yet.'),
      el('ul', {}, new_.slice(0, 12).map(f => el('li', {}, el('span', {}, f.name, el('small', {}, f.path)), el('div.row', {},
        el('button.chip', { type: 'button', onclick: () => addFile(f) }, 'Add'), el('button.quiet', { type: 'button', 'aria-label': `Skip ${f.name}`, onclick: () => { change({ skip: f.key }); toast(`Skipped ${f.name}.`, 'Undo', () => change({ unskip: f.key })); } }, 'Skip'))))),
      new_.length > 1 && el('button.quiet', { type: 'button', onclick: () => { new_.forEach(addFile); toast(`Added ${new_.length} parts.`); } }, `Add all ${new_.length}`)) : '');
    const q = s.q.toLowerCase(), list = d.parts.filter(p => (!s.status || p.status === s.status) && (!q || [p.name, p.shop, p.system].join(' ').toLowerCase().includes(q))).sort((a, b) => String(b.added).localeCompare(String(a.added)));
    const save = { saving: 'Saving…', saved: 'Saved', offline: 'Offline. Changes are kept here and saved later.', failed: 'Not saved to GitHub yet.' }[s.state] || '';
    const rows = el('ul', {}, list.map(p => {
      const open = s.open === p.id;
      return el('li.part', {}, el('div.part-row', {},
        el('button.part-name', { type: 'button', 'aria-expanded': String(open), onclick: () => { s.open = open ? null : p.id; draw(); } }, p.name, el('small', {}, [p.shop, p.system].filter(Boolean).join(', '))),
        el('span.part-qty', {}, `× ${p.qty}`), el('span.part-price', {}, p.price != null ? money(p.price) : ''), pick(p, 'status', STATUS, 'Status')),
      open && el('div.part-more', {}, field(p, 'name', 'Name', { maxLength: 200 }), field(p, 'qty', 'Quantity', { type: 'number', min: 0, inputMode: 'numeric' }), field(p, 'price', 'Price for the lot', { type: 'number', min: 0, step: '0.01', inputMode: 'decimal' }),
        field(p, 'shop', 'Shop', { maxLength: 60 }), el('label.pf', {}, 'System', pick(p, 'system', SYSTEMS, 'System')), field(p, 'link', 'Link', { type: 'url' }),
        el('div.row', {}, /^https?:\/\//.test(p.link) && el('a', { href: p.link, target: '_blank', rel: 'noopener' }, 'Open the link'),
          p.file && el('a', { href: `https://github.com/${s.repo}/blob/HEAD/${p.file.split('/').map(encodeURIComponent).join('/')}`, target: '_blank', rel: 'noopener' }, 'Open the file'),
          el('button.quiet.danger', { type: 'button', onclick: () => { change({ del: p.id }); if (p.file) change({ skip: fileKey(p.file) }); toast(`Deleted ${p.name}.`, 'Undo', () => { change({ set: p }); if (p.file) change({ unskip: fileKey(p.file) }); }); } }, 'Delete'))));
    }));
    if (!table.children.length) table.append(el('h2', {}, 'Parts', el('span')), el('div.filters', {},
      el('input', { type: 'search', placeholder: 'Search parts', 'aria-label': 'Search parts', oninput: e => { s.q = e.target.value; refresh(); } }),
      el('select', { 'aria-label': 'Status', onchange: e => { s.status = e.target.value; draw(); } }, el('option', { value: '' }, 'Any status'), STATUS.map(x => el('option', { value: x }, x)))), el('div'), el('p.hint'));
    const [head, filters, body, foot] = table.children;
    head.lastChild.textContent = String(d.parts.length); filters.hidden = d.parts.length < 5;
    filters.lastChild.value = s.status; if (filters.firstChild !== document.activeElement) filters.firstChild.value = s.q;
    body.replaceChildren(list.length ? rows : el('p.hint', {}, d.parts.length ? 'No parts match.' : s.repo ? 'No parts yet. Add one above.' : 'Choose a project first.'));
    const waiting = d.parts.filter(p => p.status === 'Under delivery').length, need = d.parts.filter(p => p.status === 'Needed').length;
    foot.textContent = [d.parts.length && `Total ${money(total(d.parts))}`, need && `${need} needed`, waiting && `${waiting} on the way`, save].filter(Boolean).join('. ');
  }
  // Searching redraws only the rows, so the search box keeps your place.
  function refresh() { const f = table.querySelector('[type=search]'), at = f.selectionStart; f.blur(); draw(); f.focus(); f.setSelectionRange(at, at); }
  preview();
  addEventListener('online', () => { if (s.repo) send(s.repo); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && s.repo && local.get(opsKey(s.repo), []).length) send(s.repo); });
  return { load, draw, newIn: async paths => { if (s.repo !== project() || s.state === 'idle') await load(); return found(cadFiles(paths)); }, focus: () => { if (matchMedia('(pointer: fine)').matches) input.focus(); } };
}
