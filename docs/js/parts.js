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
export function readPart(text, shops = [], unit = 'layer') {
  let s = ' ' + text.trim() + ' ', out = { qty: 1, per: null, price: null, shop: '', link: '' };
  s = s.replace(/\shttps?:\/\/\S+/i, m => { out = { ...out, ...fromLink(m.trim()) }; return ' '; });
  const linkName = out.name;
  s = s.replace(new RegExp(`\\s(\\d{1,4}(?:\\.\\d+)?)\\s?(?:per|/|a|each)\\s?(?:${unit.replace(/[^\w ]/g, '')}|layer|build|unit)(?=\\s)`, 'i'), (m, q) => { out.per = Number(q); return ' '; });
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

// ---------- bill of materials ----------
export const plural = (n, unit) => `${n} ${n === 1 ? unit : /[^aeiou]y$/.test(unit) ? unit.slice(0, -1) + 'ies' : /(s|x|ch|sh)$/.test(unit) ? unit + 'es' : unit + 's'}`;
const START = { unit: 'build', target: 1, built: 0 };
// ordered: everything on the list, whether or not it has come. per: how many go into one layer. left: what remains after the layers already built.
export function bom(parts, given) {
  const build = { ...START, ...given }, togo = Math.max(0, build.target - build.built);
  const rows = parts.map(p => {
    const per = p.per > 0 ? p.per : null, each = p.price != null && p.qty ? p.price / p.qty : null;
    const have = p.status !== 'Needed', left = have ? Math.max(0, p.qty - (per || 0) * build.built) : 0;
    const spare = have ? left : p.qty, buy = per ? Math.max(0, per * togo - left) : have ? 0 : p.qty;
    return { ...p, per, each, left, layers: per ? Math.floor(spare / per + 1e-9) : null, perCost: per && each != null ? each * per : null, buy,
      buyCost: !buy ? 0 : p.price == null ? null : have || !p.qty ? (each || 0) * buy : p.price * Math.ceil(buy / p.qty) };
  });
  const used = rows.filter(x => x.per), least = l => l.length ? Math.min(...l.map(x => x.n)) : null;
  const now = used.map(x => ({ n: x.status === 'Available' || x.status === 'Integrated' ? Math.floor(x.left / x.per + 1e-9) : 0, x })), all = used.map(x => ({ n: x.layers, x }));
  const short = l => { const n = least(l); return { n, by: l.filter(y => y.n === n).map(y => y.x.name) }; };
  const toBuy = rows.filter(x => x.buy > 0);
  return { build, rows, togo, now: short(now), all: short(all), perCost: used.reduce((n, x) => n + (x.perCost || 0), 0), unpriced: used.filter(x => x.each == null).length,
    paid: total(rows.filter(x => x.status !== 'Needed')), toBuy, buyCost: toBuy.reduce((n, x) => n + (x.buyCost || 0), 0) };
}
const COLUMNS = [
  { id: 'name', name: 'Part', get: x => x.name.toLowerCase() }, { id: 'qty', name: 'Ordered', num: true, get: x => x.qty }, { id: 'per', name: u => `Per ${u}`, num: true, get: x => x.per },
  { id: 'left', name: 'Left', num: true, get: x => x.left }, { id: 'layers', name: u => `Covers`, num: true, get: x => x.layers }, { id: 'each', name: 'Each', num: true, get: x => x.each },
  { id: 'perCost', name: u => `Cost per ${u}`, num: true, get: x => x.perCost }, { id: 'price', name: 'Total', num: true, get: x => x.price }, { id: 'status', name: 'Status', get: x => STATUS.indexOf(x.status) },
];
const colName = (c, u) => typeof c.name === 'function' ? c.name(u) : c.name;
export function sortRows(rows, by, down) {
  const c = COLUMNS.find(x => x.id === by);
  if (!c) return [...rows].sort((a, b) => String(b.added).localeCompare(String(a.added)));
  return [...rows].sort((a, b) => { const x = c.get(a), y = c.get(b); // blanks always go last
    return x == null ? (y == null ? 0 : 1) : y == null ? -1 : (x < y ? -1 : x > y ? 1 : 0) * (down ? -1 : 1) || a.name.localeCompare(b.name); });
}
export function toCsv(b, rows) {
  const u = b.build.unit, n = (v, d = 4) => v == null ? '' : Number(v.toFixed(d));
  const cell = v => { let t = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }; // a spreadsheet must never run a name as a formula
  const lines = [['Part', 'Ordered', `Per ${u}`, 'Left', `Covers (${plural(2, u).slice(2)})`, 'Each (NZD)', `Cost per ${u} (NZD)`, 'Total (NZD)', 'Status', `To buy for ${plural(b.build.target, u)}`, 'System', 'Shop', 'Link', 'Note'],
    ...rows.map(x => [x.name, x.qty, x.per, x.left, x.layers, n(x.each), n(x.perCost), n(x.price, 2), x.status, x.buy, x.system, x.shop, x.link, x.note || ''])];
  return '\ufeff' + lines.map(l => l.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------- keeping it ----------
const blank = () => ({ parts: [], skip: [], build: {} });
const opsKey = repo => 'parts-ops:' + repo;
// Changes are small steps replayed on top of whatever is on GitHub, so two devices don't undo each other.
function replay(data, ops) {
  const parts = new Map((data?.parts || []).map(p => [p.id, p])), skip = new Set(data?.skip || []);
  let build = data?.build || {};
  for (const o of ops) {
    if (o.set) parts.set(o.set.id, { ...parts.get(o.set.id), ...o.set });
    if (o.del) parts.delete(o.del);
    if (o.skip) skip.add(o.skip);
    if (o.unskip) skip.delete(o.unskip);
    if (o.build) build = { ...build, ...o.build };
  }
  return { parts: [...parts.values()], skip: [...skip], build };
}
async function fetchParts(repo) {
  const files = await G.listFiles(repo);
  const read = async name => { const f = files.find(x => x.path === name); return f ? JSON.parse(new TextDecoder().decode(await G.readBlob(repo, f.sha))) : null; };
  const [list, build] = await Promise.all([read('parts.json'), read('build.json')]);
  return { ...blank(), ...list, build: build || {} };
}
export async function getParts(repo) { return replay(await fetchParts(repo), local.get(opsKey(repo), [])).parts; }

export function partsPage({ project, ask, fail }) {
  const s = { repo: null, base: blank(), files: [], open: null, q: '', f: {}, by: null, down: false, state: 'idle', now: local.get('part-status', 'Needed') };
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
        const { build, ...list } = next, text = x => JSON.stringify(x, null, 2) + '\n';
        await G.saveFiles(repo, [ops.some(o => !o.build) && { path: 'parts.json', text: text(list) }, ops.some(o => o.build) && { path: 'build.json', text: text(build) }].filter(Boolean), 'Update parts');
        local.set(opsKey(repo), local.get(opsKey(repo), []).slice(ops.length));
        if (s.repo === repo) { s.base = next; s.state = local.get(opsKey(repo), []).length ? 'saving' : 'saved'; local.set('parts:' + repo, next); }
      } catch (e) { if (s.repo === repo) s.state = e.status === 0 ? 'offline' : 'failed'; if (e.status) fail(e); }
      if (s.repo === repo) draw();
    });
  }
  async function load() {
    const repo = project();
    if (s.repo !== repo) Object.assign(s, { repo, base: local.get('parts:' + repo) || blank(), files: [], open: null, q: '', f: {}, state: 'idle' });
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
    const part = { id: crypto.randomUUID().slice(0, 8), name: p.name, qty: p.qty || 1, per: p.per ?? null, price: p.price ?? null, shop: p.shop || '', link: p.link || '', system: p.system || guessSystem(p.name), status: s.now, file: p.file || '', added: new Date().toISOString() };
    if (!part.name) { part.name = part.shop ? `Part from ${part.shop}` : 'New part'; s.open = part.id; }
    change({ set: part });
    if (!quiet) toast(`Added ${part.name}.`, 'Undo', () => change({ del: part.id }));
    return part;
  };
  const addFile = f => add({ name: f.name, file: f.path, system: 'Structural' }, true);

  // ---------- the page ----------
  const box = $('#parts');
  const input = el('input', { id: 'new-part', placeholder: '20x 10mm bearings $15.55 Temu 4 per layer, or paste a link', 'aria-label': 'New part', maxLength: 600, autocomplete: 'off', enterKeyHint: 'done', oninput: preview });
  const hint = el('p.hint', { id: 'part-hint', 'aria-live': 'polite' });
  const shops = () => [...new Set(data().parts.map(p => p.shop).filter(Boolean))];
  const unit = () => data().build.unit || START.unit;
  const describe = p => [`${p.qty} ${p.name || '(name it next)'}`, p.per != null && `${p.per} per ${unit()}`, p.price != null && money(p.price), p.shop && `from ${p.shop}`, p.system].filter(Boolean).join(', ');
  function preview() { hint.textContent = input.value.trim() ? `Enter adds: ${describe(readPart(input.value, shops(), unit()))}` : `Quantity, price, shop and “4 per ${unit()}” are picked out for you. The price is for the whole line.`; }
  const form = el('form', { id: 'add-part', onsubmit: e => {
    e.preventDefault();
    if (!input.value.trim() || !s.repo) return;
    const p = readPart(input.value, shops(), unit()); input.value = ''; preview(); add(p);
  } }, input, el('div.lanes', { role: 'radiogroup', 'aria-label': 'Status for new parts' }, STATUS.slice(0, 3).map(x => el('label', {}, el('input', { type: 'radio', name: 'part-status', value: x, checked: x === s.now, onchange: () => { s.now = x; local.set('part-status', x); input.focus(); } }), el('span', {}, x)))), hint);
  const summary = el('section', { id: 'build' }), offers = el('div'), table = el('section', { id: 'part-list' });
  box.append(summary, form, offers, table);

  const field = (p, k, name, props = {}) => el('label.pf', {}, name, el('input', { value: p[k] ?? '', ...props, onchange: e => {
    let v = e.target.value.trim();
    if (k === 'qty') v = Math.max(0, Math.round(Number(v)) || 0);
    if (k === 'per') v = v === '' ? null : Math.max(0, Number(v) || 0) || null;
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
    const b = bom(d.parts, d.build), u = b.build.unit, q = s.q.toLowerCase(), f = s.f;
    drawBuild(b); preview();
    const shows = { layer: x => x.per, shared: x => !x.per, buy: x => x.buy > 0, low: x => x.per && x.layers < b.togo };
    const list = sortRows(b.rows.filter(x => (!f.status || x.status === f.status) && (!f.system || x.system === f.system) && (!f.shop || x.shop === f.shop) && (!f.show || shows[f.show](x)) && (!q || [x.name, x.shop, x.system, x.note].join(' ').toLowerCase().includes(q))), s.by, s.down);
    s.list = list; s.bom = b;
    const save = { saving: 'Saving…', saved: 'Saved', offline: 'Offline. Changes are kept here and saved later.', failed: 'Not saved to GitHub yet.' }[s.state] || '';
    const cash = v => v == null ? '' : v > 0 && v < 0.1 ? '$' + v.toFixed(3) : money(v);
    const cell = (c, v, cls = '') => el('td' + cls, { 'data-label': colName(COLUMNS.find(x => x.id === c), u) }, v ?? '');
    const sort = c => { if (s.by === c.id) { if (s.down === Boolean(c.num)) s.down = !s.down; else { s.by = null; s.down = false; } } else { s.by = c.id; s.down = Boolean(c.num); } draw(); };
    const head = el('thead', {}, el('tr', {}, COLUMNS.map(c => el(c.num ? 'th.num' : 'th', { scope: 'col', 'aria-sort': s.by === c.id ? (s.down ? 'descending' : 'ascending') : null }, el('button', { type: 'button', onclick: () => sort(c) }, colName(c, u))))));
    const rows = el('table', {}, head, list.map(p => {
      const open = s.open === p.id;
      return el('tbody.part', {}, el('tr.part-row', {},
        el('td.part-cell', {}, el('button.part-name', { type: 'button', 'aria-expanded': String(open), onclick: () => { s.open = open ? null : p.id; draw(); } }, p.name, el('small', {}, [p.shop, p.system].filter(Boolean).join(', '))), p.note && el('p.part-note', {}, p.note)),
        cell('qty', p.qty.toLocaleString('en-NZ'), '.num'), cell('per', p.per ?? '–', '.num'), cell('left', p.status === 'Needed' ? '–' : p.left.toLocaleString('en-NZ'), '.num'),
        cell('layers', p.layers == null ? '–' : plural(p.layers, u), p.per && p.layers < b.togo ? '.num.low' : '.num'), cell('each', cash(p.each), '.num'), cell('perCost', p.per ? cash(p.perCost) : '–', '.num'), cell('price', p.price != null ? money(p.price) : '', '.num.part-price'),
        el('td.part-status', {}, pick(p, 'status', STATUS, 'Status'))),
      open && el('tr', {}, el('td.part-open', { colSpan: COLUMNS.length }, el('div.part-more', {}, field(p, 'name', 'Name', { maxLength: 200 }), field(p, 'qty', 'Ordered', { type: 'number', min: 0, inputMode: 'numeric' }), field(p, 'per', `Per ${u} (blank if shared)`, { type: 'number', min: 0, step: 'any', inputMode: 'decimal' }),
        field(p, 'price', 'Price for the lot', { type: 'number', min: 0, step: '0.01', inputMode: 'decimal' }), field(p, 'shop', 'Shop', { maxLength: 60 }), el('label.pf', {}, 'System', pick(p, 'system', SYSTEMS, 'System')), field(p, 'link', 'Link', { type: 'url' }), field(p, 'note', 'Note', { maxLength: 300, spellcheck: true }),
        el('div.row', {}, /^https?:\/\//.test(p.link) && el('a', { href: p.link, target: '_blank', rel: 'noopener' }, 'Open the link'),
          p.file && el('a', { href: `https://github.com/${s.repo}/blob/HEAD/${p.file.split('/').map(encodeURIComponent).join('/')}`, target: '_blank', rel: 'noopener' }, 'Open the file'),
          el('button.quiet.danger', { type: 'button', onclick: () => { const was = d.parts.find(x => x.id === p.id); change({ del: p.id }); if (p.file) change({ skip: fileKey(p.file) }); toast(`Deleted ${p.name}.`, 'Undo', () => { change({ set: was }); if (p.file) change({ unskip: fileKey(p.file) }); }); } }, 'Delete')))))
      );
    }), el('tfoot', {}, el('tr', {}, el('td', {}, list.length === d.parts.length ? 'Total' : `Total for these ${list.length}`), el('td', { colSpan: 5 }), cell('perCost', money(list.reduce((n, x) => n + (x.perCost || 0), 0)), '.num'), cell('price', money(total(list)), '.num'), el('td'))));
    if (!table.children.length) {
      const choose = (k, name) => el('select', { 'aria-label': name, 'data-f': k, onchange: e => { s.f[k] = e.target.value; draw(); } });
      table.append(el('h2', {}, 'Bill of materials', el('span')), el('div.filters', {}, el('input', { type: 'search', placeholder: 'Search parts', 'aria-label': 'Search parts', oninput: e => { s.q = e.target.value; refresh(); } }),
        choose('show', 'Show'), choose('status', 'Status'), choose('system', 'System'), choose('shop', 'Shop'),
        el('select', { 'aria-label': 'Sort by', id: 'part-sort', onchange: e => { const [by, dir] = e.target.value.split(':'); s.by = by || null; s.down = dir === 'down'; draw(); } })),
      el('div'), el('p.hint'), el('div.row', { id: 'part-export' }, el('button.pill', { type: 'button', onclick: e => exportPdf(e.currentTarget) }, 'Download as PDF'), el('button.pill', { type: 'button', onclick: exportCsv }, 'Download as a spreadsheet')));
    }
    const [title, filters, body, foot, out] = table.children;
    title.lastChild.textContent = list.length === d.parts.length ? String(d.parts.length) : `${list.length} of ${d.parts.length}`;
    filters.hidden = d.parts.length < 5; out.hidden = !list.length;
    const fill = (k, any, opts) => { const x = filters.querySelector(`[data-f=${k}]`); x.replaceChildren(el('option', { value: '' }, any), ...opts.map(([v, t]) => el('option', { value: v }, t))); x.value = f[k] || ''; if (x.value !== (f[k] || '')) x.value = f[k] = ''; };
    fill('show', 'All parts', [['layer', `Used in each ${u}`], ['shared', 'Shared supplies'], ['buy', 'Need to buy'], ['low', `Runs out before ${plural(b.build.target, u)}`]]);
    fill('status', 'Any status', STATUS.map(x => [x, x])); fill('system', 'Any system', SYSTEMS.filter(x => d.parts.some(p => p.system === x)).map(x => [x, x])); fill('shop', 'Any shop', shops().sort().map(x => [x, x]));
    const by = filters.querySelector('#part-sort');
    by.replaceChildren(el('option', { value: '' }, 'Newest first'), ...COLUMNS.flatMap(c => (c.num ? [['down', 'most first'], ['up', 'least first']] : [['up', 'A to Z'], ['down', 'Z to A']]).map(([dir, t]) => el('option', { value: `${c.id}:${dir}` }, `${colName(c, u)}, ${c.id === 'status' ? (dir === 'up' ? 'needed first' : 'needed last') : t}`))));
    by.value = s.by ? `${s.by}:${s.down ? 'down' : 'up'}` : '';
    if (filters.firstChild !== document.activeElement) filters.firstChild.value = s.q;
    body.replaceChildren(list.length ? rows : el('p.hint', {}, d.parts.length ? 'No parts match.' : s.repo ? 'No parts yet. Add one above.' : 'Choose a project first.'));
    foot.textContent = save;
  }
  // The summary at the top.
  function drawBuild(b) {
    summary.hidden = !b.rows.length;
    if (summary.hidden || (summary.contains(document.activeElement) && document.activeElement.matches('input'))) { behind ||= !summary.hidden; if (summary.hidden) return; }
    const u = b.build.unit, names = l => l.length > 3 ? `${l.slice(0, 2).join(', ')} and ${l.length - 2} more` : l.join(', ');
    const set = (k, label, props) => el('label.pf', {}, label, el('input', { ...props, 'data-b': k, value: b.build[k], onchange: e => { const v = k === 'unit' ? e.target.value.trim().toLowerCase() || 'build' : Math.max(k === 'target' ? 1 : 0, Math.round(Number(e.target.value)) || 0); e.target.value = v; change({ build: { [k]: v } }); preview(); } }));
    const fact = (value, label, more, cls = '') => el('div.fact' + cls, {}, el('b', {}, value), el('span', {}, label), more && el('small', {}, more));
    const any = b.all.n != null, ready = any && b.now.n >= b.togo;
    const cards = el('div.facts', {},
      any && fact(money(b.perCost), `per ${u}`, b.unpriced ? `${b.unpriced} part${b.unpriced > 1 ? 's have' : ' has'} no price` : null),
      any && fact(plural(b.now.n, u), 'you can build now', ready ? `Enough for the ${b.togo} still to go` : `Held up by ${names(b.now.by)}`, ready ? '.good' : '.bad'),
      any && fact(plural(b.all.n, u), 'once everything has arrived', `${names(b.all.by)} ${b.all.by.length > 1 ? 'run' : 'runs'} out first`),
      fact(b.toBuy.length ? `about ${money(b.buyCost)}` : 'Nothing', `to buy for ${plural(b.build.target, u)}`, b.toBuy.length ? b.toBuy.slice(0, 3).map(x => `${x.buy} × ${x.name}`).join(', ') + (b.toBuy.length > 3 ? ` and ${b.toBuy.length - 3} more` : '') : null),
      fact(money(b.paid), 'spent so far'));
    const editing = summary.contains(document.activeElement) && document.activeElement.matches('input');
    if (!editing) summary.replaceChildren(el('h2', {}, 'Summary'), cards, el('div.build-set', {}, set('target', 'Planned', { type: 'number', min: 1, inputMode: 'numeric' }), set('built', 'Built so far', { type: 'number', min: 0, inputMode: 'numeric' }), set('unit', 'One is called a', { maxLength: 20 })),
      any ? '' : el('p.hint', {}, `Open a part and fill in how many go in each ${u} to see costs and what runs out first.`));
    else summary.querySelector('.facts')?.replaceWith(cards);
  }
  const filterText = () => [s.f.show && { layer: `used in each ${unit()}`, shared: 'shared supplies', buy: 'need to buy', low: 'runs out early' }[s.f.show], s.f.status, s.f.system, s.f.shop, s.q && `“${s.q}”`].filter(Boolean).join(', ');
  const fileTitle = () => `${s.repo.split('/')[1]} bill of materials${filterText() ? ' (filtered)' : ''}`;
  async function exportCsv() {
    const { save } = await import('./pdf.js');
    save(new Blob([toCsv(s.bom, s.list)], { type: 'text/csv;charset=utf-8' }), fileTitle() + '.csv'); toast('Spreadsheet saved to your downloads.');
  }
  async function exportPdf(btn) {
    const label = btn.textContent; btn.disabled = true;
    try {
      const { makeBomPdf, save } = await import('./pdf.js');
      save(await makeBomPdf({ project: s.repo.split('/')[1], bom: s.bom, rows: s.list, filter: filterText(), author: local.get('author', ''), onStep: t => { btn.textContent = t; } }), fileTitle() + '.pdf'); toast('PDF saved to your downloads.');
    } catch (e) { fail(e); }
    btn.disabled = false; btn.textContent = label;
  }
  // Searching redraws only the rows, so the search box keeps your place.
  function refresh() { const f = table.querySelector('[type=search]'), at = f.selectionStart; f.blur(); draw(); f.focus(); f.setSelectionRange(at, at); }
  preview();
  addEventListener('online', () => { if (s.repo) send(s.repo); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && s.repo && local.get(opsKey(s.repo), []).length) send(s.repo); });
  return { load, draw, newIn: async paths => { if (s.repo !== project() || s.state === 'idle') await load(); return found(cadFiles(paths)); }, focus: () => { if (matchMedia('(pointer: fine)').matches) input.focus(); } };
}
