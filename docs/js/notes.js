// The note file format: Markdown with the categories as fields at the top.
export const CATS = [
  { id: 'stage', name: 'Stage', many: false, start: ['Design', 'Construction', 'Assembly', 'Trialing and testing'] },
  { id: 'tool', name: 'Tool', many: true, start: ['Fusion', 'Onshape', 'VS Code'] },
  { id: 'type', name: 'Type', many: false, start: ['New feature', 'Roadblock', 'Test result', 'Reference', 'General progress'] },
  { id: 'part', name: 'Part', many: true, start: [] },
];
export const RESULTS = [{ id: 'tried', name: 'Didn’t work' }, { id: 'helped', name: 'Helped' }, { id: 'fixed', name: 'Fixed it' }];
export const resultName = id => RESULTS.find(r => r.id === id)?.name || '';
export const startOptions = () => Object.fromEntries(CATS.map(c => [c.id, [...c.start]]));
export function mergeOptions(base, extra) {
  const out = {};
  for (const c of CATS) {
    out[c.id] = [...(base?.[c.id] || [])];
    for (const o of extra?.[c.id] || []) if (!out[c.id].some(x => x.toLowerCase() === o.toLowerCase())) out[c.id].push(o);
  }
  return out;
}

const two = n => String(n).padStart(2, '0');
export function localStamp(d) {
  const o = -d.getTimezoneOffset(), a = Math.abs(o);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}${o < 0 ? '-' : '+'}${two(a / 60 | 0)}:${two(a % 60)}`;
}
export const slug = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');

export function titleFor(n) {
  if (n.title.trim()) return n.title.trim();
  const first = n.body.trim().split('\n')[0].trim();
  return first ? (first.length > 70 ? first.slice(0, 69).trimEnd() + '…' : first) : 'Untitled note';
}

const MARK = '<!-- screenshots -->';
const plain = s => s.replace(/\s+/g, ' ').replace(/([\\`*_[\]<>])/g, '\\$1');
// Fields are JSON values, which are also valid YAML.
export function toMarkdown(n) {
  const f = { title: titleFor(n), date: n.date, author: n.author, project: n.project,
    stage: n.stage || null, tool: n.tool, type: n.type || null, part: n.part, ticket: n.ticket || null, result: n.result || null,
    commit: n.commit?.sha || null, commit_title: n.commit?.title || null, branch: n.commit?.branch || null,
    changed_files: n.commit?.files || [], screenshots: n.shots.map(s => ({ file: s.file, caption: s.caption, tool: s.tool || null })), ...(n.originalFile ? { original: n.originalFile } : {}) };
  let out = '---\n' + Object.entries(f).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n---\n\n' + n.body.replace(/\s+$/, '') + '\n';
  if (n.shots.length) out += `\n${MARK}\n\n## Screenshots\n` + n.shots.map(s =>
    `\n![${plain(s.caption || 'Screenshot')}](../screenshots/${s.file})\n\n${plain([s.caption, s.tool && `(${s.tool})`].filter(Boolean).join(' '))}\n`).join('');
  return out;
}
export function fromMarkdown(text, path) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const f = {};
  for (const line of (m?.[1] || '').split(/\r?\n/)) {
    const i = line.indexOf(':'); if (i < 1) continue;
    const raw = line.slice(i + 1).trim();
    try { f[line.slice(0, i)] = JSON.parse(raw); } catch { f[line.slice(0, i)] = raw; } // edited by hand
  }
  const list = v => Array.isArray(v) ? v : v ? [String(v)] : [];
  const rest = text.slice(m?.[0].length || 0), cut = rest.lastIndexOf('\n' + MARK);
  return { path, title: String(f.title || path), date: String(f.date || ''), author: f.author || '', project: f.project || '',
    stage: f.stage || '', tool: list(f.tool), type: f.type || '', part: list(f.part), ticket: f.ticket || null, result: f.result || '', originalFile: f.original || '',
    commit: f.commit ? { sha: String(f.commit), title: f.commit_title || '', branch: f.branch || '', files: list(f.changed_files) } : null,
    shots: list(f.screenshots).filter(s => s && s.file), body: (cut >= 0 ? rest.slice(0, cut) : rest).trim() };
}
