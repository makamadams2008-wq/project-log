// Turns notes into a PDF with the look of a LaTeX article. It arranges your words and never changes them.
import { el } from './ui.js';
import { taskCount } from './gh.js';
import { resultName } from './notes.js';
import { money, total as cost, plural } from './parts.js';

// Characters each font can draw, worked out from the font files.
const LATIN = /^[\u0020-\u007e\u00a0-\u0137\u0139-\u0148\u014a-\u0165\u0168-\u017f\u018e\u0192\u01a0-\u01a1\u01af-\u01b0\u01cd-\u01d4\u01d7-\u01dd\u01e6-\u01e7\u01ea-\u01eb\u01f0\u01f4-\u01f5\u01fa-\u0201\u0204-\u0205\u0208-\u0209\u020c-\u020d\u0210-\u0211\u0214-\u0215\u0218-\u021b\u0237\u0258-\u0259\u02be-\u02bf\u02c6-\u02c7\u02d8-\u02dd\u0300-\u0304\u0306-\u030c\u030f\u0311\u0323\u0326\u032e-\u0332\u0391-\u03a1\u03a3-\u03a9\u0e3f\u1e0c-\u1e0f\u1e24-\u1e27\u1e2a-\u1e2b\u1e2e-\u1e2f\u1e36-\u1e39\u1e42-\u1e47\u1e58-\u1e5d\u1e62-\u1e63\u1e6c-\u1e6f\u1e80-\u1e85\u1e92-\u1e93\u1e97\u1ea0-\u1ef9\u2010-\u2011\u2013-\u2014\u2016\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030-\u2031\u2039-\u203b\u203d\u203f-\u2040\u2044-\u2046\u2052\u2054\u20a1\u20a4\u20a6\u20a9\u20ab-\u20ac\u20b1\u2103\u2116-\u2117\u211e\u2120\u2122\u2126-\u2127\u212e\u2190-\u2193\u2212\u2215\u2217\u221a\u221e\u2222\u2300\u2329-\u232a\u2422-\u2423\u25e6\u266a\u26ad-\u26ae\u27e6-\u27e7\ue803\uea00-\uea11\uea14-\uea1f\uea25-\uea36\uea38-\uea46\ueb02-\ueb04\ueb08-\ueb0a\ueb0d\ueb0f-\ueb12\ueb15-\ueb17\ueb19\ueb1e-\ueb1f\ueb28-\ueb2b\ueb2e-\ueb32\ueb35-\ueb36\ueb3a-\ueb3b\ueb40\ueb43\ueb48-\ueb49\ueb4c-\ueb4d\ueb50-\ueb57\ueb5a\ueb61\ueb63-\ueb67\ueb6b\ueb6e-\ueb6f\ueb7e\uec00-\uec01\uec06-\uec0e\uec10-\uec11\uf638-\uf641\uf643-\uf64c\uf6be\uf6dc\uf6de\uf724\uf730-\uf739\uf7a2\ufb00-\ufb04]$/;
const SYMBOL = /^[\u0020-\u007e\u00a0-\u024f\u0370-\u0377\u037a-\u037f\u0384-\u038a\u038c\u038e-\u03a1\u03a3-\u04ff\u2000-\u2064\u206a-\u2071\u2074-\u208e\u2090-\u209c\u20a0-\u20b5\u20b8-\u20ba\u20bd\u2100-\u2109\u210b-\u2149\u214b\u214e\u2150-\u2185\u2189\u2190-\u2311\u2318-\u2319\u231c-\u2321\u2324-\u2328\u232b-\u232c\u2373-\u2375\u237a\u237d\u2387\u2394\u239b-\u23ae\u23ce-\u23cf\u23e3\u23e5\u23e8\u2500-\u269c\u269e-\u26b8\u26c0-\u26c3\u26e2\u2701-\u2704\u2706-\u2709\u270c-\u2727\u2729-\u274b\u274d\u274f-\u2752\u2756\u2758-\u275e\u2761-\u2794\u2798-\u27af\u27b1-\u27be\ufffd]$/;

let engine;
function load() {
  return engine ||= new Promise((ok, no) => {
    const s = el('script', { src: 'pdf/pdfmake.min.js', onload: () => {
      const at = f => new URL('pdf/' + f, location.href).href;
      window.pdfMake.fonts = {
        Latin: { normal: at('lm-regular.otf'), bold: at('lm-bold.otf'), italics: at('lm-italic.otf'), bolditalics: at('lm-bold.otf') },
        Symbol: { normal: at('symbols.ttf'), bold: at('symbols.ttf'), italics: at('symbols.ttf'), bolditalics: at('symbols.ttf') },
      };
      ok(window.pdfMake);
    }, onerror: () => { engine = null; s.remove(); no(new Error('The PDF maker couldn’t load. Check your connection and try again.')); } });
    document.head.append(s);
  });
}

// Splits text so symbols missing from the main font are drawn with the other one.
export function runs(text) {
  const out = [];
  for (const ch of String(text).normalize('NFC').replace(/\r/g, '').replace(/\t/g, '    ').replace(/[\ufe0e\ufe0f\u200b-\u200d]/g, '')) {
    if (/\p{Extended_Pictographic}|[\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}]/u.test(ch) && !LATIN.test(ch) && !SYMBOL.test(ch)) continue; // colour emoji can't be printed
    const font = ch === '\n' || LATIN.test(ch) ? 'Latin' : 'Symbol', c = font === 'Symbol' && !SYMBOL.test(ch) ? '\ufffd' : ch;
    const last = out[out.length - 1];
    if (last && last.font === font) last.text += c; else out.push({ text: c, font, preserveLeadingSpaces: true });
  }
  return out.length ? out : [{ text: '', font: 'Latin' }];
}
const T = (text, style = {}) => ({ text: runs(text), ...style });
const when = (iso, o) => { const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleDateString(undefined, o); };
const LONG = { day: 'numeric', month: 'long', year: 'numeric' }, SHORT = { day: 'numeric', month: 'short', year: 'numeric' };

async function picture(blob) { // JPEG on white, at print size, so the file stays small
  const bmp = await createImageBitmap(blob), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = el('canvas', { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) }), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  return { url: c.toDataURL('image/jpeg', 0.9), w: c.width, h: c.height };
}

const RULES = { hLineWidth: (i, n) => i === 0 || i === n.table.body.length ? 0.9 : i === 1 ? 0.5 : 0, vLineWidth: () => 0,
  paddingLeft: i => i ? 6 : 0, paddingRight: () => 6, paddingTop: () => 3, paddingBottom: () => 3 };

const render = (pdf, doc) => new Promise((ok, no) => { try { pdf.createPdf(doc).getBlob(ok); setTimeout(() => no(new Error('Making the PDF took too long.')), 120000); } catch (e) { no(e); } });

// The bill of materials on its own, sideways so every column fits.
export async function makeBomPdf({ project, bom, rows, filter, author, onStep }) {
  onStep('Making the PDF…');
  const pdf = await load(), u = bom.build.unit, right = { alignment: 'right' }, small = v => v == null ? '–' : v > 0 && v < 0.1 ? '$' + v.toFixed(3) : money(v);
  const table = list => ({ layout: RULES, fontSize: 9, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 42, 42, 36, 46, 44, 52, 52, 72], body: [
    ['Part', 'Ordered', `Per ${u}`, 'Left', 'Covers', 'Each', `Cost per ${u}`, 'Total', 'Status'].map((t, i) => T(t, { bold: true, ...(i && i < 8 ? right : {}) })),
    ...list.map(x => [{ stack: [T(x.name), x.shop && T(x.shop, { fontSize: 7.5, color: '#555' }), x.note && T(x.note, { fontSize: 7.5, italics: true, color: '#555' })].filter(Boolean) }, T(x.qty.toLocaleString('en-NZ'), right), T(x.per ?? '–', right), T(x.status === 'Needed' ? '–' : x.left.toLocaleString('en-NZ'), right),
      T(x.layers ?? '–', right), T(small(x.each), right), T(x.per ? small(x.perCost) : '–', right), T(x.price == null ? '–' : money(x.price), right), T(x.status)]),
    [T('Total', { bold: true }), '', '', '', '', '', T(list.some(x => x.per) ? money(list.reduce((n, x) => n + (x.perCost || 0), 0)) : '', { bold: true, ...right }), T(money(cost(list)), { bold: true, ...right }), ''],
  ] } });
  const used = rows.filter(x => x.per), shared = rows.filter(x => !x.per), h = t => T(t, { fontSize: 13, bold: true, margin: [0, 14, 0, 5] });
  const facts = [bom.all.n != null && [`Cost per ${u}`, money(bom.perCost)], bom.all.n != null && ['Can be built now', `${plural(bom.now.n, u)}${bom.now.n < bom.togo ? `, held up by ${bom.now.by.join(', ')}` : ''}`],
    bom.all.n != null && ['Once everything arrives', `${plural(bom.all.n, u)}, limited by ${bom.all.by.join(', ')}`], [`To buy for ${plural(bom.build.target, u)}`, bom.toBuy.length ? `${bom.toBuy.map(x => `${x.buy} × ${x.name}`).join(', ')} (about ${money(bom.buyCost)})` : 'Nothing'],
    ['Spent so far', money(bom.paid)], bom.build.built > 0 && ['Built so far', plural(bom.build.built, u)]].filter(Boolean);
  return render(pdf, {
    pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [48, 48, 48, 48], info: { title: `${project} bill of materials`, author }, defaultStyle: { font: 'Latin', fontSize: 10, lineHeight: 1.12 },
    footer: (page, of) => ({ text: `${page} of ${of}`, alignment: 'center', margin: [0, 16, 0, 0], fontSize: 9 }),
    content: [T(`${project}: bill of materials`, { fontSize: 20, margin: [0, 0, 0, 2] }), T(when(new Date().toISOString(), LONG) + (filter ? `. Only parts matching: ${filter}.` : ''), { italics: true, color: '#444', margin: [0, 0, 0, 10] }),
      filter ? '' : { layout: 'noBorders', table: { widths: [130, '*'], body: facts.map(([a, b]) => [T(a, { bold: true }), T(b)]) } },
      used.length ? h(`Used in each ${u}`) : '', used.length ? table(used) : '', shared.length ? h(used.length ? `Not counted per ${u}` : 'Parts') : '', shared.length ? table(shared) : ''],
  });
}

export async function makePdf({ project, repo, notes, tickets, parts = [], filter, getPicture, onStep }) {
  onStep('Loading the PDF maker…');
  const pdf = await load();
  const list = [...notes].sort((a, b) => a.path.localeCompare(b.path)); // oldest first
  const total = list.reduce((n, x) => n + x.shots.length, 0), titles = new Map(tickets.map(t => [t.n, t.title]));
  const authors = [...new Set(list.map(n => n.author).filter(Boolean))].join(', ');
  const link = (text, url) => ({ text: runs(text), link: url, color: '#1f3d99' });
  const body = []; let month = '', m = 0, s = 0, fig = 0, missing = 0;

  for (const n of list) {
    const name = when(n.date, { month: 'long', year: 'numeric' });
    const head = [];
    if (name !== month) {
      month = name; m++; s = 0;
      head.push(T(`${m}   ${name}`, { style: 'h1', tocItem: true, tocStyle: { bold: true }, tocMargin: [0, 7, 0, 0] }));
    }
    s++;
    head.push(T(`${m}.${s}   ${n.title}`, { style: 'h2', tocItem: true, tocMargin: [16, 1, 0, 0] }));
    const tags = [['Stage', n.stage], ['Tools', n.tool.join(', ')], ['Type', n.type], ['Parts', n.part.join(', ')]].filter(x => x[1]).map(x => `${x[0]}: ${x[1]}`).join('.  ');
    head.push(T(when(n.date, LONG) + (tags ? `.  ${tags}.` : ''), { style: 'meta' }));
    const paras = n.body ? n.body.split(/\n{2,}/) : [];
    const first = paras[0] !== undefined && paras[0].length < 900 ? [T(paras.shift(), { style: 'p', preserveLeadingSpaces: true })] : [];
    body.push({ stack: [...head, ...first], unbreakable: true });
    body.push(...paras.map(p => T(p, { style: 'p', preserveLeadingSpaces: true })));
    for (const shot of n.shots) {
      onStep(`Adding picture ${++fig} of ${total}…`);
      const caption = T(`Figure ${fig}: ${[shot.caption || 'Untitled', shot.tool && `(${shot.tool})`].filter(Boolean).join(' ')}`, { style: 'caption' });
      try {
        const p = await picture(await getPicture(shot.file)), k = Math.min(400 / p.w, 330 / p.h, 0.75);
        body.push({ stack: [{ image: p.url, width: p.w * k, alignment: 'center' }, caption], unbreakable: true, margin: [0, 8, 0, 10] });
      } catch { missing++; body.push({ stack: [T('This picture couldn’t be loaded.', { alignment: 'center', italics: true }), caption], margin: [0, 8, 0, 10] }); }
    }
    const refs = [];
    if (n.ticket) refs.push({ text: ['Ticket: ', link(`#${n.ticket}`, `https://github.com/${repo}/issues/${n.ticket}`), ...runs(titles.has(n.ticket) ? ` ${titles.get(n.ticket)}` : ''), ...runs(n.result ? ` (${resultName(n.result).toLowerCase()})` : '')], style: 'ref' });
    if (n.commit) refs.push({ text: ['Commit: ', link(n.commit.sha.slice(0, 7), `https://github.com/${repo}/commit/${n.commit.sha}`), ...runs(` ${n.commit.title}`)], style: 'ref' });
    if (n.commit?.files.length) refs.push(T(`Changed files: ${n.commit.files.slice(0, 12).join(', ')}${n.commit.files.length > 12 ? ` and ${n.commit.files.length - 12} more` : ''}`, { style: 'ref' }));
    if (refs.length) body.push({ stack: refs, margin: [0, 2, 0, 0] });
  }

  if (parts.length && !filter) {
    body.push(T(`${++m}   Parts`, { style: 'h1', tocItem: true, tocStyle: { bold: true }, tocMargin: [0, 7, 0, 0] }));
    body.push({ layout: RULES, fontSize: 9.5, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 24, 60, 60, 72, 52], body: [
      ['Part', 'Qty', 'System', 'Shop', 'Status', 'Price'].map((t, i) => T(t, { bold: true, alignment: i === 5 ? 'right' : 'left' })),
      ...[...parts].sort((a, b) => a.system.localeCompare(b.system) || a.name.localeCompare(b.name)).map(p => [T(p.name), T(p.qty), T(p.system), T(p.shop), T(p.status), T(p.price != null ? money(p.price) : '', { alignment: 'right' })]),
    ] } }, T(`Total: ${money(cost(parts))}`, { alignment: 'right', fontSize: 9.5, bold: true, margin: [0, 5, 6, 0] }));
  }
  if (tickets.length && !filter) {
    body.push(T(`${m + 1}   Tickets`, { style: 'h1', tocItem: true, tocStyle: { bold: true }, tocMargin: [0, 7, 0, 0] }));
    body.push({ layout: RULES, fontSize: 9.5, table: { headerRows: 1, dontBreakRows: true, widths: [22, '*', 130, 58, 58], body: [
      ['No.', 'Ticket', 'Labels', 'Added', 'Finished'].map(t => T(t, { bold: true })),
      ...[...tickets].sort((a, b) => a.n - b.n).map(t => [T(t.n), T(t.title + (taskCount(t.body) ? ` (${taskCount(t.body)})` : '')), T(t.labels.map(l => l.replace(/^(stage|tool|type|part): /, '')).join(', ')), T(when(t.created, SHORT)), T(t.closed ? when(t.closed, SHORT) : 'Open')]),
    ] } });
  }

  onStep('Putting it together…');
  const span = [when(list[0].date, LONG), when(list[list.length - 1].date, LONG)];
  const doc = {
    pageSize: 'A4', pageMargins: [78, 74, 78, 74], info: { title: `${project} documentation`, author: authors },
    defaultStyle: { font: 'Latin', fontSize: 11, lineHeight: 1.18 },
    footer: page => ({ text: String(page), alignment: 'center', margin: [0, 26, 0, 0], fontSize: 10 }),
    styles: {
      h1: { fontSize: 15.5, bold: true, margin: [0, 20, 0, 6] }, h2: { fontSize: 12.5, bold: true, margin: [0, 13, 0, 2] },
      meta: { italics: true, fontSize: 9.5, color: '#444', margin: [0, 0, 0, 6] }, p: { margin: [0, 0, 0, 7] },
      caption: { fontSize: 9.5, alignment: 'center', margin: [20, 6, 20, 0] }, ref: { fontSize: 9.5, margin: [0, 0, 0, 2] },
    },
    content: [
      T(project, { fontSize: 24, alignment: 'center', margin: [0, 40, 0, 4] }),
      T('Project documentation', { fontSize: 14, alignment: 'center', margin: [0, 0, 0, 14] }),
      authors ? T(authors, { fontSize: 12, alignment: 'center', margin: [0, 0, 0, 4] }) : '',
      T(span[0] === span[1] ? span[0] : `${span[0]} to ${span[1]}`, { fontSize: 11, alignment: 'center', margin: [0, 0, 0, filter ? 4 : 26] }),
      filter ? T(`Only notes matching: ${filter}`, { fontSize: 10, italics: true, alignment: 'center', margin: [0, 0, 0, 26] }) : '',
      { toc: { title: { text: 'Contents', bold: true, fontSize: 15.5, margin: [0, 0, 0, 2] } } },
      { text: '', pageBreak: 'after' },
      ...body,
    ],
  };
  const blob = await render(pdf, doc);
  return { blob, missing };
}
export function save(blob, name) {
  const url = URL.createObjectURL(blob), a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
