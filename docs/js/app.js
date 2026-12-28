import { local, drafts, blobs, wipe } from './store.js';
import * as G from './gh.js';
import { CATS, RESULTS, resultName, startOptions, mergeOptions, localStamp, slug, titleFor, toMarkdown, fromMarkdown } from './notes.js';
import { el, $, toast } from './ui.js';
import { partsPage, getParts } from './parts.js';

const LANES = G.LANES;
const short = repo => repo.split('/')[1] || repo;
const uid = () => crypto.randomUUID();
let project = local.get('project');          // the selected "owner/name"
let options = startOptions();                // category options for the selected project
let draft;                                   // the note on screen
let view = 'write';
const projects = () => local.get('projects', []);
const fail = e => { console.warn(e); toast(e.message || String(e), e.status === 401 ? 'Connect again' : null, showConnect); };

// ---------- projects ----------
function setProjects(list) { local.set('projects', [...new Set(list)].sort((a, b) => short(a).localeCompare(short(b)))); }

async function selectProject(repo) {
  if (draft.project !== repo) {
    if (draft.commit || isEdit(draft)) await newNote({}, repo);   // these belong to their own project
    else { draft.project = repo; draft.ticket = null; touch(); }
  }
  useProject(repo);
}
function useProject(repo) {
  project = repo;
  local.set('project', repo);
  $('#project-name').textContent = repo ? short(repo) : 'Choose a project';
  options = mergeOptions(local.get('options:' + repo) || startOptions(), local.get('pending:' + repo));
  tickets.list = local.get('tickets:' + repo, []);
  tickets.open = null; tickets.fresh.clear(); tickets.error = '';
  finished.open = false; finished.lastChild.replaceChildren();
  drawNote(); drawTickets();
  if (view === 'past') showPast();
  if (view === 'parts') parts.load();
  if (!repo || !local.get('token')) return;
  loadTickets();
  G.readOptions(repo).then(o => {
    if (!o) return;
    local.set('options:' + repo, o);
    if (project === repo) { options = mergeOptions(o, local.get('pending:' + repo)); drawCats(); drawTickets(); }
  }).catch(() => {});
}
async function addProject(repo) {
  let o = await G.readOptions(repo);
  const isNew = !o;
  if (isNew) {
    o = startOptions();
    await G.saveFiles(repo, [{ path: 'options.json', text: JSON.stringify(o, null, 2) + '\n' }], 'Set up Project Log');
    await G.makeLabels(repo);
  }
  local.set('options:' + repo, o);
  setProjects([...projects(), repo]);
  await selectProject(repo);
  return isNew;
}
// Projects added on one device are found on the others by the branch they carry.
async function findProjects(repos) {
  const found = await G.pool(repos.slice(0, 60), 6, async r => {
    try { const o = await G.readOptions(r.full_name); if (o) local.set('options:' + r.full_name, o); return o && r.full_name; } catch { return null; }
  });
  setProjects([...projects(), ...found.filter(Boolean)]);
}

function openDialog(...kids) {
  const d = $('#dialog');
  d.replaceChildren(...kids);
  if (!d.open) d.showModal();
  return d;
}
const closeDialog = () => $('#dialog').close();
const dialogHead = title => el('div.dialog-head', {}, el('h2', {}, title), el('button.quiet', { type: 'button', onclick: closeDialog }, 'Close'));

function projectDialog() {
  let repos = null, problem = '';
  const mine = el('ul.repos'), more = el('ul.repos'), note = el('p.hint', { role: 'status' });
  const find = el('input', { type: 'search', placeholder: 'Find a repository', 'aria-label': 'Find a repository', oninput: draw });
  const pick = (full, added) => el('li', {}, el('button', { type: 'button', 'aria-current': full === project ? 'true' : null, onclick: async e => {
    if (added) { closeDialog(); return selectProject(full).catch(fail); }
    e.currentTarget.disabled = true; note.textContent = `Adding ${short(full)}…`;
    try { const isNew = await addProject(full); isNew ? optionsDialog(true) : closeDialog(); }
    catch (err) { note.textContent = `Couldn’t add ${short(full)}. ${err.message}`; draw(); }
  } }, el('span', {}, short(full)), el('small', {}, full.split('/')[0])));
  function draw() {
    const q = find.value.trim().toLowerCase(), has = projects(), hit = f => f.toLowerCase().includes(q);
    mine.replaceChildren(...has.filter(hit).map(f => pick(f, true)));
    more.replaceChildren(...(repos || []).map(r => r.full_name).filter(f => !has.includes(f) && hit(f)).map(f => pick(f, false)));
    if (!more.children.length) more.append(el('li.hint', {}, problem || (repos ? 'No other repositories. A new repo shows up here if your token covers it.' : 'Loading…')));
    mineHead.hidden = !has.length;
  }
  const mineHead = el('h3', {}, 'Your projects');
  openDialog(dialogHead('Projects'), find, note, mineHead, mine, el('h3', {}, 'Add from GitHub'), more,
    el('div.dialog-foot', {},
      project && projects().includes(project) && el('button.quiet', { type: 'button', onclick: () => optionsDialog(false) }, `Edit ${short(project)}’s categories`),
      project && projects().includes(project) && el('button.quiet', { type: 'button', onclick: () => {
        const gone = project; setProjects(projects().filter(p => p !== gone));
        selectProject(projects()[0] || null).then(() => { closeDialog(); toast(`${short(gone)} was taken off this device’s list. Its notes and tickets are still on GitHub.`); });
      } }, `Remove ${short(project)} from list`),
      el('button.quiet', { type: 'button', onclick: signOut }, 'Sign out')));
  draw();
  G.listRepos().then(async r => { repos = r.filter(x => !x.archived && x.permissions?.push !== false); draw(); })
    .catch(e => { problem = e.message; draw(); });
}

function optionsDialog(isNew) {
  const repo = project;
  const boxes = CATS.map(c => [c, el('input', { id: 'opt-' + c.id, value: options[c.id].join(', '), placeholder: c.id === 'part' ? 'Sensor bar, Housing, Firmware' : '' })]);
  const note = el('p.hint', { role: 'status' });
  const form = el('form', { onsubmit: async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); btn.disabled = true; note.textContent = 'Saving…';
    const o = Object.fromEntries(boxes.map(([c, b]) => [c.id, [...new Set(b.value.split(',').map(s => s.trim()).filter(Boolean))]]));
    try {
      await G.saveFiles(repo, [{ path: 'options.json', text: JSON.stringify(o, null, 2) + '\n' }], 'Update categories');
      local.set('options:' + repo, o); local.del('pending:' + repo);
      if (project === repo) { options = o; drawCats(); drawTickets(); }
      closeDialog(); toast('Categories saved.');
    } catch (err) { note.textContent = err.message; btn.disabled = false; }
  } }, boxes.map(([c, b]) => el('div.field', {}, el('label', { htmlFor: b.id }, c.name), b)), note, el('button.main', { type: 'submit' }, 'Save categories'));
  openDialog(dialogHead(isNew ? `${short(repo)} is added` : `${short(repo)}’s categories`),
    el('p.hint', {}, isNew ? 'List its main parts so you can tag notes with them. You can change any of this later.' : 'Separate options with commas.'), form);
  $('#opt-part').focus();
}

// ---------- signing in ----------
const tokenLink = 'https://github.com/settings/personal-access-tokens/new?name=Project+Log&description=Notes+and+tickets&expires_in=366&contents=write&issues=write';
function showConnect() {
  if ($('#dialog').open) closeDialog();
  document.body.classList.add('signed-out');
  const box = $('#connect'), note = el('p.hint', { role: 'status' });
  const token = el('input', { type: 'password', id: 'token', autocomplete: 'off', placeholder: 'github_pat_…', required: true });
  box.replaceChildren(el('h1', {}, 'Connect to GitHub'), el('p', {}, 'You do this once on each device. After that, the app opens straight to a blank note.'),
    el('ol', {},
      el('li', {}, el('a', { href: tokenLink, target: '_blank', rel: 'noopener' }, 'Create a token on GitHub'), '. The name and permissions are already filled in.'),
      el('li', {}, 'Under Repository access, choose All repositories. New projects will then work without a new token.'),
      el('li', {}, 'Generate the token, copy it and paste it here.')),
    el('form', { onsubmit: async e => {
      e.preventDefault();
      const t = token.value.trim(), btn = e.submitter; btn.disabled = true; note.textContent = 'Connecting…';
      try {
        const me = await G.gh('/user', { token: t });
        const repos = await G.listRepos({ token: t });
        const before = local.get('login');
        if (before && before !== me.login) { setProjects([]); project = null; }
        local.set('token', t); local.set('login', me.login); local.set('author', me.name || me.login);
        note.textContent = 'Looking for your projects…';
        await findProjects(repos);
        navigator.storage?.persist?.();
        document.body.classList.remove('signed-out'); box.hidden = true;
        useProject(draft.commit || projects().includes(project) ? draft.project || project : projects()[0] || null);
        if (!draft.project) { draft.project = project; drawNote(); }
        if (!projects().length) projectDialog(); else $('#body').focus();
      } catch (err) { note.textContent = err.status === 401 ? 'GitHub didn’t accept that token. Copy it again and check nothing is missing.' : err.message; btn.disabled = false; }
    } }, el('div.field', {}, el('label', { htmlFor: 'token' }, 'Token'), token), note, el('button.main', { type: 'submit' }, 'Connect')),
    el('p.hint', {}, 'The token stays on this device and is sent only to GitHub.'));
  box.hidden = false;
  token.focus();
}
async function signOut() {
  const n = (await drafts.all()).filter(d => !isBlank(d)).length;
  if (!confirm(`Sign out on this device?${n ? ` This also deletes ${n} unfinished note${n > 1 ? 's' : ''} that ${n > 1 ? 'aren’t' : 'isn’t'} saved to GitHub.` : ''}`)) return;
  clearTimeout(saveTimer);
  await wipe(); location.reload();
}

// ---------- the note ----------
const isEdit = d => d.path && !d.isNew;
const isBlank = d => !d.title.trim() && !d.body.trim() && !d.shots.length;
let saveTimer, saving = false;
function keep() { clearTimeout(saveTimer); if (draft && !saving && (!isBlank(draft) || draft.commit)) return drafts.put(draft).catch(console.warn); if (draft && !saving) return drafts.del(draft.id).catch(() => {}); }
function touch() { clearTimeout(saveTimer); saveTimer = setTimeout(keep, 300); }

async function newNote(given = {}, repo = project) {
  if (draft) await keep();
  draft = { id: uid(), project: repo, date: localStamp(new Date()), title: '', body: '', stage: '', type: '', tool: [], part: [], ticket: null, result: '', commit: null, shots: [], ...given };
  if (draft.commit) await keep();
  drawNote(); drawDraftChip();
}
async function openDraft(d) { await keep(); draft = d; show('write'); if (d.project !== project) useProject(d.project); else drawNote(); drawDraftChip(); $('#body').focus(); }

const nice = iso => { const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };
function grow() { const b = $('#body'); b.style.height = 'auto'; b.style.height = b.scrollHeight + 2 + 'px'; }

function drawNote() {
  if (!draft) return;
  $('#title').value = draft.title; $('#body').value = draft.body;
  $('#when').textContent = nice(draft.date) + (isEdit(draft) ? ' (editing a saved note)' : '');
  $('#save').textContent = isEdit(draft) ? 'Save changes' : 'Save note';
  const c = draft.commit, strip = $('#commit');
  strip.hidden = !c;
  const known = !draft.project || projects().includes(draft.project);
  if (c) strip.replaceChildren(
    el('div', {}, el('strong', {}, c.title), el('span', {}, `${short(draft.project)}, commit ${c.sha.slice(0, 7)}${c.branch ? ' on ' + c.branch : ''}`)),
    c.files.length ? el('details', {}, el('summary', {}, `${c.files.length} changed file${c.files.length > 1 ? 's' : ''}`), el('ul', {}, c.files.map(f => el('li', {}, f)))) : '',
    known ? '' : el('button', { type: 'button', onclick: addMissing }, `Add ${short(draft.project)} to your projects`));
  drawShots(); drawCats(); drawTicketPicker(); grow();
  if (fixes.for !== draft.id) Object.assign(fixes, { for: draft.id, list: null, skip: new Set() });
  drawCheck(); offerParts().catch(() => {});
}
async function addMissing() {
  toast(`Adding ${short(draft.project)}…`);
  try { await addProject(draft.project); drawNote(); toast(`${short(draft.project)} is added.`); } catch (e) { fail(e); }
}

// Waits for a mouse press to finish, so redrawing never swallows the click.
let pressed = false; const waiting = new Set();
document.addEventListener('pointerdown', () => { pressed = true; }, true);
for (const up of ['pointerup', 'pointercancel']) document.addEventListener(up, () => setTimeout(() => { pressed = false; const w = [...waiting]; waiting.clear(); w.forEach(f => f()); }), true);
const afterPress = f => { if (pressed) waiting.add(f); else f(); };

function learn(c, v) {
  const old = options[c.id].find(o => o.toLowerCase() === v.toLowerCase());
  if (old) return old;
  const p = local.get('pending:' + project, {}); p[c.id] = [...(p[c.id] || []), v]; local.set('pending:' + project, p);
  options = mergeOptions(options, { [c.id]: [v] });
  return v;
}
// One row of options. Used by notes and tickets.
function chipRow(c, scope, chosen, set) {
  const pick = v => {
    set(chosen.includes(v) ? chosen.filter(x => x !== v) : c.many ? [...chosen, v] : [v]);
    document.querySelector(`[data-key="${CSS.escape(`${scope}/${c.id}/${v}`)}"]`)?.focus();
  };
  return el('div.cat', { role: 'group', 'aria-label': c.name }, el('span.cat-name', {}, c.name), el('div.chips', {},
    pruning ? options[c.id].map(v => el('button.chip.prune', { type: 'button', 'aria-label': `Remove ${v}`, onclick: () => dropOption(c, v) }, v, el('span', { 'aria-hidden': true }, '×'))) :
    [...new Set([...options[c.id], ...chosen])].map(v => el('button.chip', { type: 'button', 'data-key': `${scope}/${c.id}/${v}`, 'aria-pressed': String(chosen.includes(v)), onclick: () => pick(v) }, v)),
    !pruning && el('button.chip.other', { type: 'button', onclick: e => {
      const box = el('input.chip', { 'aria-label': `Other ${c.name.toLowerCase()}`, maxLength: 40, onblur: () => {
        const v = box.value.trim().replace(/,/g, ' ');
        const known = v && learn(c, v);
        set(!known || chosen.includes(known) ? chosen : c.many ? [...chosen, known] : [known], Boolean(known));
      }, onkeydown: k => {
        if (k.key === 'Enter') { k.preventDefault(); box.blur(); } else if (k.key === 'Escape') { box.value = ''; box.blur(); } } });
      e.currentTarget.replaceWith(box); box.focus();
    } }, 'Other')));
}
// Tidying up: every option shows a cross, and clicking one removes it for good.
let pruning = false;
const pruneButton = () => el('button.quiet.prune-toggle', { type: 'button', 'aria-pressed': String(pruning), onclick: () => { pruning = !pruning; drawCats(); drawTickets(); } }, pruning ? 'Finished removing' : 'Remove tags');
function dropOption(c, v) {
  const repo = project, label = `${c.id}: ${v}`;
  if (!repo) return;
  ask(`Remove “${v}”?`, `It won’t be offered under ${c.name} any more, and it comes off any tickets that use it. Notes you’ve already saved keep it.`, null, async () => {
    const o = mergeOptions(await G.readOptions(repo) || startOptions(), local.get('pending:' + repo));
    o[c.id] = o[c.id].filter(x => x !== v);
    await G.saveFiles(repo, [{ path: 'options.json', text: JSON.stringify(o, null, 2) + '\n' }], `Remove ${label}`);
    local.set('options:' + repo, o); local.del('pending:' + repo);
    await G.dropLabel(repo, label);
    if (project !== repo) return;
    options = o;
    if (c.many) draft[c.id] = draft[c.id].filter(x => x !== v); else if (draft[c.id] === v) draft[c.id] = '';
    for (const s of draft.shots) if (c.id === 'tool' && s.tool === v) s.tool = '';
    if (newTags[c.id]) newTags[c.id] = newTags[c.id].filter(x => x !== v);
    const strip = t => ({ ...t, labels: t.labels.filter(l => l !== label), tags: { ...t.tags, [c.id]: (t.tags[c.id] || []).filter(x => x !== v) } });
    tickets.list = tickets.list.map(strip);
    for (const f of tickets.fresh.values()) if (f.ticket) f.ticket = strip(f.ticket);
    local.set('tickets:' + repo, tickets.list);
    touch(); drawShots(); drawCats(); drawTickets(); toast(`Removed ${v}.`);
  }, 'Remove');
}
function drawCats() {
  if (!draft) return;
  $('#cats').replaceChildren(...CATS.map(c => chipRow(c, 'note', [draft[c.id]].flat().filter(Boolean), v => {
    draft[c.id] = c.many ? v : v[0] || '';
    touch(); afterPress(drawCats);
  })), pruneButton());
}
async function syncOptions(repo) {
  afterPress(drawCats); // notes offer it straight away
  const p = local.get('pending:' + repo); if (!p) return;
  try {
    const o = mergeOptions(await G.readOptions(repo) || startOptions(), p);
    await G.saveFiles(repo, [{ path: 'options.json', text: JSON.stringify(o, null, 2) + '\n' }], 'Update categories');
    local.set('options:' + repo, o);
    if (JSON.stringify(local.get('pending:' + repo)) === JSON.stringify(p)) local.del('pending:' + repo);
  } catch { /* goes up with the next note instead */ }
}

function drawTicketPicker() {
  if (!draft) return;
  const s = $('#ticket'), list = draft.project === project ? tickets.list : [];
  s.replaceChildren(el('option', { value: '' }, 'None'), ...LANES.map(l => {
    const t = list.filter(x => x.lane === l.id);
    return t.length ? el('optgroup', { label: l.name }, t.map(x => el('option', { value: x.n }, `#${x.n} ${x.title}`))) : '';
  }));
  if (draft.ticket && !list.some(t => t.n === draft.ticket)) s.append(el('option', { value: draft.ticket }, `#${draft.ticket}`));
  s.value = draft.ticket || '';
  drawResult();
}
function drawResult() { // only for notes about a problem
  const t = tickets.list.find(x => x.n === draft.ticket), box = $('#result');
  box.hidden = !draft.ticket || !(t ? t.problem : draft.result);
  if (box.hidden) return;
  box.replaceChildren(el('div.cat', { role: 'group', 'aria-label': 'How did it go?' }, el('span.cat-name', {}, 'Result'), el('div.chips', {}, RESULTS.map(x =>
    el(`button.chip.${x.id}`, { type: 'button', 'aria-pressed': String(draft.result === x.id), 'data-key': 'result/' + x.id, onclick: () => { draft.result = draft.result === x.id ? '' : x.id; touch(); drawResult(); document.querySelector(`[data-key="result/${x.id}"]`).focus(); } }, x.name)))));
}

// ---------- spelling and grammar ----------
const fixes = { for: null, list: null, skip: new Set(), busy: false };
let checkTimer;
const textFields = d => [{ id: 'title', name: 'Title', get: () => d.title, set: v => { d.title = v; } }, { id: 'body', name: '', get: () => d.body, set: v => { d.body = v; } },
  ...d.shots.map(s => ({ id: s.id, name: 'Caption', get: () => s.caption, set: v => { s.caption = v; } }))];
async function runCheck() {
  const d = draft;
  clearTimeout(checkTimer);
  if (!fixes.list) { fixes.busy = true; drawCheck(); }
  try {
    const { check } = await import('./check.js');
    if (!local.get('words:' + d.project)) local.set('words:' + d.project, (d.project && local.get('token') && await G.readJson(d.project, 'words.json').catch(() => null)) || []);
    const words = [...local.get('words:' + d.project, []), ...Object.values(options).flat(), short(d.project || '')], found = [];
    for (const p of textFields(d)) for (const f of await check(p.get(), words)) if (!fixes.skip.has(f.kind + f.word)) found.push({ ...f, part: p, text: p.get() });
    if (draft !== d) return;
    fixes.list = found;
  } catch (e) { fail(e); }
  fixes.busy = false; drawCheck();
}
function applyFix(f, to) {
  const p = f.part;
  if (p.get() !== f.text) return runCheck(); // the text has moved on
  draft.original ||= { title: draft.title, body: draft.body, captions: Object.fromEntries(draft.shots.map(s => [s.id, s.caption])) };
  const box = { title: $('#title'), body: $('#body') }[p.id];
  let end = f.end, start = f.start;
  if (!to && f.text[end] === ' ') end++;
  if (box && matchMedia('(pointer: fine)').matches) { // typed in, so Ctrl+Z works
    box.focus(); box.setSelectionRange(start, end);
    if (!document.execCommand(to ? 'insertText' : 'delete', false, to)) box.setRangeText(to, start, end, 'end');
    p.set(box.value);
  } else { p.set(f.text.slice(0, start) + to + f.text.slice(end)); if (box) box.value = p.get(); else drawShots(); }
  grow(); touch(); runCheck().then(() => $('#check .fix button')?.focus());
}
async function addWord(word) {
  const repo = draft.project;
  local.set('words:' + repo, [...new Set([...local.get('words:' + repo, []), word])]);
  runCheck();
  if (!repo) return;
  try {
    const all = [...new Set([...(await G.readJson(repo, 'words.json') || []), ...local.get('words:' + repo, [])])].sort();
    await G.saveFiles(repo, [{ path: 'words.json', text: JSON.stringify(all, null, 2) + '\n' }], 'Add a word');
  } catch { /* still remembered on this device */ }
}
function drawCheck() {
  const box = $('#check'), l = fixes.list, o = draft.original;
  const around = f => { const a = f.text.slice(Math.max(0, f.start - 28), f.start), b = f.text.slice(f.end, f.end + 28);
    return el('p', {}, (f.start > 28 ? '…' : '') + a.replace(/^\S*\s/, m => f.start > 28 ? '' : m), el('mark', {}, f.word), b + (f.end + 28 < f.text.length ? '…' : '')); };
  box.replaceChildren(
    el('div.row', {}, el('button.pill', { type: 'button', disabled: fixes.busy, onclick: runCheck }, fixes.busy ? 'Checking…' : 'Check writing'),
      l && el('span.hint', { role: 'status' }, l.length ? `${l.length} to look at` : 'No mistakes found.'),
      l && l.length > 0 && el('button.quiet', { type: 'button', onclick: () => { fixes.list = null; drawCheck(); } }, 'Hide'),
      o && el('button.quiet', { type: 'button', onclick: () => {
        draft.title = o.title; draft.body = o.body; for (const s of draft.shots) if (s.id in o.captions) s.caption = o.captions[s.id];
        delete draft.original; fixes.list = null; touch(); drawNote();
      } }, 'Put my original back')),
    l && l.length ? el('ul.fixes', {}, l.map(f => el('li.fix', {}, el('div', {}, f.part.name && el('small', {}, f.part.name), around(f), el('small', {}, f.message.replace(/`/g, '“').replace(/“([^“]*)“/g, '“$1”'))),
      el('div.chips', {}, f.fixes.map(t => el('button.chip', { type: 'button', onclick: () => applyFix(f, t) }, t || 'Remove it')),
        el('button.quiet', { type: 'button', onclick: () => { fixes.skip.add(f.kind + f.word); fixes.list = fixes.list.filter(x => x.kind + x.word !== f.kind + f.word); drawCheck(); } }, 'Leave it'),
        f.kind === 'Spelling' && el('button.quiet', { type: 'button', onclick: () => addWord(f.word) }, 'Add to my words'))))) : '');
}
// While the list is open it keeps up with your typing.
function recheck() { if (!fixes.list) return; clearTimeout(checkTimer); checkTimer = setTimeout(runCheck, 700); }

// ---------- pictures ----------
const urls = new Map();
const urlFor = s => { if (!urls.has(s.id)) urls.set(s.id, URL.createObjectURL(s.blob)); return urls.get(s.id); };
async function addPictures(files) {
  const target = draft;
  for (const f of files) {
    let blob = f;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type) || f.size > 3e6) {
      try {
        const bmp = await createImageBitmap(f), k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
        const c = el('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.88));
      } catch { toast(`This browser can’t read ${f.name || 'that picture'}. Try a PNG or JPEG.`); continue; }
    }
    target.shots.push({ id: uid(), blob, caption: '', tool: '' });
  }
  touch();
  if (draft === target) { drawShots(); $('#shots').lastElementChild?.querySelector('input')?.focus(); }
}
function drawShots() {
  $('#shots').replaceChildren(...draft.shots.map(s => {
    const img = el('img', { alt: s.caption || 'Screenshot' });
    if (s.blob) img.src = urlFor(s); else loadPicture(draft.project, s.file).then(b => { img.src = URL.createObjectURL(b); }).catch(() => {});
    const tools = [...new Set([...options.tool, s.tool].filter(Boolean))];
    return el('div.shot', {}, img, el('div', {},
      el('input', { value: s.caption, placeholder: 'Caption', 'aria-label': 'Caption', maxLength: 300, spellcheck: true, oninput: e => { s.caption = e.target.value; touch(); } }),
      el('div.shot-row', {},
        el('select', { 'aria-label': 'Tool used', onchange: e => {
          s.tool = e.target.value;
          if (s.tool && !draft.tool.includes(s.tool)) { draft.tool.push(s.tool); drawCats(); }
          touch(); } },
          el('option', { value: '' }, 'Tool used'), tools.map(t => el('option', { value: t, selected: t === s.tool }, t))),
        el('button.quiet', { type: 'button', onclick: () => { draft.shots = draft.shots.filter(x => x !== s); touch(); drawShots(); } }, 'Remove'))));
  }));
}
let tree = { repo: null, files: [] };
async function loadPicture(repo, file) {
  if (tree.repo !== repo) tree = { repo, files: await G.listFiles(repo) };
  const f = tree.files.find(x => x.path === 'screenshots/' + file);
  if (!f) throw new Error('missing picture');
  let b = await blobs.get('img:' + f.sha).catch(() => null);
  if (!b) {
    const ext = file.split('.').pop(), type = { png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[ext] || 'image/jpeg';
    b = new Blob([await G.readBlob(repo, f.sha)], { type });
    blobs.put('img:' + f.sha, b).catch(() => {});
  }
  return b;
}

// ---------- saving ----------
async function saveNote() {
  if (saving) return;
  if (isBlank(draft)) { if (!draft.commit) { toast('Write something first.'); $('#body').focus(); return; } }
  if (!draft.project) return projectDialog();
  if (!projects().includes(draft.project)) return toast(`${short(draft.project)} isn’t in your projects yet.`, 'Add it', addMissing);
  const d = draft, repo = d.project;
  if (!d.path) { d.isNew = true; d.path = `notes/${d.date.slice(0, 19).replace('T', '-').replace(/:/g, '')}-${slug(titleFor(d)) || 'note'}.md`; } // fixed now, so a retry can't make a second copy
  await keep();
  saving = true; $('#note').inert = true; $('#save-hint').textContent = 'Saving…';
  try {
    const base = d.path.slice(6, -3), files = [];
    for (const s of d.shots) if (s.blob) {
      const ext = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[s.blob.type] || 'jpg';
      s.file = `${base}-${s.id.slice(0, 6)}.${ext}`;
      files.push({ path: 'screenshots/' + s.file, bytes: new Uint8Array(await s.blob.arrayBuffer()) });
    }
    if (d.original && !d.originalFile) {
      d.originalFile = `originals/${base}.txt`;
      files.push({ path: d.originalFile, text: [d.original.title, d.original.body, ...Object.values(d.original.captions).filter(Boolean).map(c => 'Caption: ' + c)].filter(Boolean).join('\n\n') + '\n' });
    }
    files.push({ path: d.path, text: toMarkdown({ ...d, author: d.author || local.get('author', '') }) });
    const pending = local.get('pending:' + repo);
    if (pending) {
      const merged = mergeOptions(await G.readOptions(repo) || startOptions(), pending);
      files.push({ path: 'options.json', text: JSON.stringify(merged, null, 2) + '\n' });
      local.set('options:' + repo, merged);
    }
    await G.saveFiles(repo, files, `${d.isNew ? 'Note' : 'Edit note'}: ${titleFor(d)}`);
    if (pending) local.del('pending:' + repo);
    await drafts.del(d.id);
    tree = { repo: null, files: [] };
    for (const s of d.shots) if (urls.has(s.id)) { URL.revokeObjectURL(urls.get(s.id)); urls.delete(s.id); }
    draft = null; saving = false;
    await newNote();
    const solved = d.result === 'fixed' && repo === project && tickets.list.find(t => t.n === d.ticket);
    if (solved) toast('Saved. Is this problem finished?', 'Mark it done', () => finish(solved)); else toast(`Saved to ${short(repo)}.`, 'View notes', () => { past.mode = 'notes'; show('past'); });
  } catch (e) {
    saving = false; await keep(); console.warn(e);
    toast(`Not saved to GitHub yet. ${e.message} Your note is kept on this device.`, e.status === 401 ? 'Connect again' : 'Try again', e.status === 401 ? showConnect : saveNote);
  } finally { saving = false; $('#note').inert = false; $('#save-hint').textContent = ''; $('#body').focus(); }
}

async function otherDrafts() { return (await drafts.all().catch(() => [])).filter(d => d.id !== draft?.id).sort((a, b) => b.date.localeCompare(a.date)); }
async function drawDraftChip() {
  const n = (await otherDrafts()).length, c = $('#drafts-chip');
  c.hidden = !n; c.textContent = `${n} unfinished`;
}
async function draftsDialog() {
  const list = await otherDrafts();
  if (!list.length) { if ($('#dialog').open) closeDialog(); return drawDraftChip(); }
  openDialog(dialogHead('Unfinished notes'), el('ul.repos', {}, list.map(d => el('li.two', {},
    el('button', { type: 'button', onclick: () => { closeDialog(); openDraft(d); } }, el('span', {}, titleFor(d)), el('small', {}, `${d.project ? short(d.project) + ', ' : ''}${nice(d.date)}`)),
    el('button.quiet', { type: 'button', 'aria-label': `Delete ${titleFor(d)}`, onclick: async () => { await drafts.del(d.id); draftsDialog(); drawDraftChip();
      toast('Deleted.', 'Undo', async () => { await drafts.put(d); drawDraftChip(); }); } }, 'Delete')))));
}

// ---------- tickets ----------
const tickets = { list: [], open: null, fresh: new Map(), error: '', turn: 0 }; // fresh: changes GitHub's list may not show yet
function settle(list) {
  const now = Date.now(); let out = list;
  for (const [n, f] of tickets.fresh) {
    if (now - f.at > 60000) { tickets.fresh.delete(n); continue; }
    out = out.filter(t => t.n !== n);
    if (f.ticket) out = [f.ticket, ...out];
  }
  return out.sort((a, b) => b.n - a.n);
}
function changed(repo, n, ticket) {
  if (repo !== project) return;
  tickets.fresh.set(n, { at: Date.now(), ticket });
  tickets.list = settle(tickets.list);
  local.set('tickets:' + repo, tickets.list);
  drawTickets();
}
async function loadTickets() {
  const repo = project, turn = ++tickets.turn;
  if (!repo || !local.get('token')) return;
  try {
    const list = await G.listTickets(repo);
    if (repo !== project || turn !== tickets.turn) return;
    tickets.error = ''; tickets.list = settle(list);
    local.set('tickets:' + repo, tickets.list);
  } catch (e) {
    if (repo !== project) return;
    tickets.error = e.status === 0 ? 'Offline. These may be out of date.' : e.message;
  }
  drawTickets();
}
let lane = 'next';
const add = el('form', { id: 'add-ticket', onsubmit: async e => {
  e.preventDefault();
  const box = $('#new-ticket'), title = box.value.trim(), repo = project;
  if (!title) return;
  if (!repo) return projectDialog();
  const tags = newTags;
  box.value = ''; newTags = {}; drawNewTags();
  try { const t = await G.addTicket(repo, title, lane, G.tagLabels(tags)); changed(repo, t.n, t); }
  catch (err) { if (!box.value) { box.value = title; newTags = tags; drawNewTags(); } fail(err); }
} }, el('input', { id: 'new-ticket', placeholder: 'New ticket, then Enter', 'aria-label': 'New ticket title', maxLength: 200, autocomplete: 'off', enterKeyHint: 'done' }),
  el('div.lanes', { role: 'radiogroup', 'aria-label': 'Add new tickets to' }, LANES.map(l => el('label', {}, el('input', { type: 'radio', name: 'lane', value: l.id, checked: l.id === lane, onchange: () => { lane = l.id; $('#new-ticket').focus(); } }), el('span', {}, l.one)))),
  el('details', { id: 'new-tags' }, el('summary', {}, 'Add tags'), el('div')));
let newTags = {};
function drawNewTags() {
  const [head, box] = $('#new-tags').children;
  if (box.contains(document.activeElement) && document.activeElement.matches('input')) return;
  head.textContent = Object.values(newTags).flat().join(', ') || 'Add tags';
  box.replaceChildren(...CATS.map(c => chipRow(c, 'new', newTags[c.id] || [], (v, learned) => {
    newTags = { ...newTags, [c.id]: v };
    if (learned) syncOptions(project);
    afterPress(drawNewTags);
  })), pruneButton());
}
const lists = el('div', { id: 'lists' });
const finished = el('details', { id: 'finished', ontoggle: () => { if (finished.open) drawFinished(); } }, el('summary', {}, 'Finished tickets'), el('div'));
$('#tickets').append(add, lists, finished);
async function drawFinished() {
  const repo = project, box = finished.lastChild;
  if (!repo) return;
  if (!box.children.length) box.replaceChildren(el('p.hint', {}, 'Loading…'));
  try {
    const list = (await G.allTickets(repo)).filter(t => t.closed && !gone.has(`${repo}#${t.n}`)).sort((a, b) => b.closed.localeCompare(a.closed));
    if (repo !== project) return;
    box.replaceChildren(list.length ? el('ul', {}, list.map(t => el('li', {}, el('span', {}, t.title, el('small', {}, `Finished ${day(t.closed)}`)), el('div.row', {},
      el('button.quiet', { type: 'button', onclick: async e => { e.currentTarget.disabled = true; try { changed(repo, t.n, await G.patchTicket(t, { state: 'open' })); toast(`Opened again: ${t.title}`); } catch (err) { fail(err); } drawFinished(); } }, 'Open again'),
      el('button.quiet.danger', { type: 'button', onclick: () => deleteTicketDialog(t) }, 'Delete'))))) : el('p.hint', {}, 'None yet.'));
  } catch (e) { box.replaceChildren(el('p.hint', {}, e.message)); }
}

// ---------- deleting ----------
const gone = new Set(); // deleted just now, in case GitHub's list still has them
function ask(title, text, extra, go, verb = 'Delete') {
  const note = el('p.hint', { role: 'status' }), yes = el('button.main.red', { type: 'button', onclick: async () => {
    yes.disabled = true; note.textContent = 'One moment…';
    try { await go(); closeDialog(); } catch (e) { note.textContent = `${verb === 'Delete' ? 'Not deleted' : 'Not removed'}. ${e.message}`; yes.disabled = false; }
  } }, verb);
  openDialog(dialogHead(title), el('p', {}, text), extra || '', note, el('div.row', {}, yes, el('button.quiet', { type: 'button', autofocus: true, onclick: closeDialog }, 'Keep it')));
}
// Takes notes away with their pictures. Returns what is needed to put them back.
async function removeNotes(repo, notes) {
  const paths = new Set(notes.flatMap(n => [n.path, n.originalFile, ...n.shots.map(s => 'screenshots/' + s.file)]).filter(Boolean));
  const files = (await G.listFiles(repo)).filter(f => paths.has(f.path)).map(f => ({ path: f.path, sha: f.sha }));
  if (files.length) await G.saveFiles(repo, files.map(f => ({ path: f.path, sha: null })), notes.length === 1 ? `Delete note: ${notes[0].title}` : `Delete ${notes.length} notes`);
  tree = { repo: null, files: [] };
  return files;
}
function deleteNoteDialog(repo, n) {
  ask('Delete this note?', `“${n.title}”${n.shots.length ? ` and its ${n.shots.length === 1 ? 'picture' : `${n.shots.length} pictures`}` : ''} will be taken out of your notes.`, null, async () => {
    const files = await removeNotes(repo, [n]);
    past.open = null; if (past.repo === repo) { past.notes = past.notes.filter(x => x.path !== n.path); drawPast(); }
    toast('Note deleted.', 'Undo', async () => { try { await G.saveFiles(repo, files, `Put back note: ${n.title}`); toast('Your note is back.'); if (view === 'past') showPast(); } catch (e) { fail(e); } });
  });
}
async function deleteTicketDialog(t) {
  const also = el('input', { type: 'checkbox', id: 'also' }), row = el('div'); let linked = [];
  ask('Delete this ticket?', `“${t.title}” will be gone for good, with its details and subtasks. GitHub can’t bring it back.`, row, async () => {
    const notes = also.checked ? linked : [];
    if (notes.length) await removeNotes(t.repo, notes);
    const really = await G.deleteTicket(t);
    gone.add(`${t.repo}#${t.n}`); edits.delete(`${t.repo}#${t.n}`);
    if (tickets.open === t.n) tickets.open = null;
    changed(t.repo, t.n, null);
    if (past.repo === t.repo) { past.tickets = past.tickets.filter(x => x.n !== t.n); past.notes = past.notes.filter(n => !notes.includes(n) && !notes.some(x => x.path === n.path)); if (view === 'past') drawPast(); }
    if (finished.open) drawFinished();
    if (draft.ticket === t.n) { draft.ticket = null; draft.result = ''; touch(); drawTicketPicker(); }
    if (really) toast('Ticket deleted.');
    else toast('Hidden from the app. GitHub only lets you delete it for good on its own page, at the bottom right.', 'Open it', () => window.open(`https://github.com/${t.repo}/issues/${t.n}`, '_blank', 'noopener'));
  });
  try {
    linked = (await loadNotes(t.repo)).filter(n => n.ticket === t.n);
    if (linked.length && row.isConnected) row.replaceChildren(el('label.also', {}, also, ` Also delete ${linked.length === 1 ? 'the note' : `the ${linked.length} notes`} linked to it`));
  } catch { /* offline: the delete itself will say so */ }
}

async function finish(t) {
  const at = tickets.fresh.get(t.n);
  edits.delete(`${t.repo}#${t.n}`); // a tag change still on its way up mustn't bring it back
  changed(t.repo, t.n, null);
  try {
    await G.patchTicket(t, { state: 'closed' });
    if (finished.open) drawFinished();
    toast(`Done: ${t.title}`, 'Undo', async () => { try { changed(t.repo, t.n, await G.patchTicket(t, { state: 'open' })); if (finished.open) drawFinished(); } catch (e) { fail(e); } });
  } catch (e) { changed(t.repo, t.n, at?.ticket || t); fail(e); }
}
// Edits to one ticket go up in order, and only the last answer is shown.
const edits = new Map();
async function edit(t, body, now) {
  const key = `${t.repo}#${t.n}`, mine = G.patchTicket(t, body);
  edits.set(key, mine);
  changed(t.repo, t.n, { ...(tickets.list.find(x => x.n === t.n) || t), ...now });
  try { const done = await mine; if (edits.get(key) === mine) changed(t.repo, t.n, done); }
  catch (e) { tickets.fresh.delete(t.n); fail(e); loadTickets(); }
}
function editBody(t, change) {
  const cur = tickets.list.find(x => x.n === t.n) || t, b = G.splitBody(cur.body);
  change(b);
  const body = G.joinBody(b);
  if (body !== cur.body) edit(cur, { body }, { body });
}
function subtasks(t) {
  const key = i => `t${t.n}/task/${i}`;
  const again = (i, fn) => { editBody(t, fn); document.querySelector(`[data-key="${key(i)}"]`)?.focus(); };
  return el('div.tasks', {}, el('ul', {}, G.splitBody(t.body).tasks.map((s, i) => el('li', {},
    el('button.task', { type: 'button', role: 'checkbox', 'aria-checked': String(s.done), 'data-key': key(i), onclick: () => again(i, b => { b.tasks[i].done = !s.done; }) }, el('span', {}, s.text)),
    el('button.drop', { type: 'button', 'aria-label': `Remove ${s.text}`, title: 'Remove', onclick: () => editBody(t, b => { b.tasks.splice(i, 1); }) }, '×')))),
    el('input', { 'aria-label': 'New subtask', placeholder: 'Add a subtask, then Enter', maxLength: 200, autocomplete: 'off', enterKeyHint: 'done', 'data-key': key('new'), onkeydown: e => {
      const v = e.target.value.trim();
      if (e.key !== 'Enter' || !v) return;
      e.preventDefault(); e.target.value = ''; e.target.blur();
      again('new', b => { b.tasks.push({ done: false, text: v }); });
    } }));
}
// Your own order within each group. Kept on this device; anything new goes on top.
function sorted(l) {
  const order = local.get('order:' + project, []);
  return tickets.list.filter(t => t.lane === l).sort((a, b) => order.indexOf(a.n) - order.indexOf(b.n) || b.n - a.n);
}
function drop(n, to, before) {
  const t = tickets.list.find(x => x.n === n); if (!t) return;
  const groups = LANES.map(l => {
    const g = sorted(l.id).map(x => x.n).filter(x => x !== n);
    if (l.id === to) g.splice(before ? g.indexOf(before) : g.length, 0, n);
    return g;
  });
  local.set('order:' + project, groups.flat());
  if (t.lane === to) return drawTickets();
  const labels = G.laneLabels(t, to);
  edit(t, { labels }, { labels, lane: to, problem: labels.includes('problem') });
}
// Dragging, by mouse or by holding a finger on a ticket. "Move to" does the same from the keyboard.
let drag = null, justDragged = false;
const line = el('div.drop-line');
function lift() {
  const r = drag.li.getBoundingClientRect();
  Object.assign(drag, { on: true, dx: drag.x - r.left, dy: drag.y - r.top, ghost: el('div.ghost', { 'aria-hidden': true }, drag.li.querySelector('.ticket').cloneNode(true)) });
  drag.ghost.style.width = r.width + 'px';
  document.body.append(drag.ghost); document.body.classList.add('dragging'); drag.li.classList.add('lifted');
  dragTo(drag.x, drag.y);
}
function dragTo(x, y) {
  drag.ghost.style.transform = `translate(${x - drag.dx}px, ${y - drag.dy}px) rotate(1.5deg)`;
  if (y < 70) scrollBy(0, -14); else if (y > innerHeight - 70) scrollBy(0, 14);
  const gap = r => Math.max(r.left - x, x - r.right, 0) + Math.max(r.top - y, y - r.bottom, 0); // just outside a group still counts
  const [group] = [...lists.querySelectorAll('section')].map(g => [g, gap(g.getBoundingClientRect())]).filter(g => g[1] < 110).sort((a, b) => a[1] - b[1])[0] || [];
  drag.to = group?.dataset.lane; drag.before = null;
  if (!group) return line.remove();
  const next = [...group.querySelectorAll('li[data-n]')].find(li => { const r = li.getBoundingClientRect(); return li !== drag.li && y < r.top + r.height / 2; });
  if (next) { drag.before = Number(next.dataset.n); next.before(line); } else (group.querySelector('ul') || group).append(line);
}
function endDrag(keep) {
  const d = drag; drag = null;
  if (!d) return;
  clearTimeout(d.timer);
  if (!d.on) return;
  d.ghost.remove(); line.remove(); d.li.classList.remove('lifted'); document.body.classList.remove('dragging');
  justDragged = true; setTimeout(() => { justDragged = false; });
  if (keep && d.to) drop(d.n, d.to, d.before);
}
lists.addEventListener('pointerdown', e => {
  const li = e.target.closest('.ticket')?.closest('li');
  if (!li || e.button || e.target.closest('.done')) return;
  drag = { li, n: Number(li.dataset.n), x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== 'mouse' };
  if (drag.touch) drag.timer = setTimeout(() => drag && lift(), 350);
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.on) return dragTo(e.clientX, e.clientY);
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
  if (drag.touch) endDrag(false); else { lift(); dragTo(e.clientX, e.clientY); } // a quick swipe is a scroll
});
document.addEventListener('pointerup', () => endDrag(true));
document.addEventListener('pointercancel', () => endDrag(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag?.on) endDrag(false); });
document.addEventListener('touchmove', e => { if (drag?.on) e.preventDefault(); }, { passive: false });
lists.addEventListener('contextmenu', e => { if (drag?.touch) e.preventDefault(); });
lists.addEventListener('click', e => { if (justDragged) { e.stopPropagation(); e.preventDefault(); } }, true);

function drawTickets() {
  if (pressed) return afterPress(drawTickets);
  drawNewTags();
  const typing = lists.contains(document.activeElement) && document.activeElement.matches('textarea, input') && document.activeElement, sub = typing && typing.dataset.key;
  if (typing && !sub) { behind = true; return drawTicketPicker(); } // don't disturb typing, catch up afterwards
  behind = false;
  const half = Object.fromEntries([...lists.querySelectorAll('input[data-key]')].map(i => [i.dataset.key, i.value])); // half-typed subtasks
  lists.replaceChildren(
    tickets.error ? el('p.hint', {}, tickets.error) : '',
    ...LANES.map(l => {
      const list = sorted(l.id);
      return el('section.lane.' + l.id, { 'data-lane': l.id }, el('h2', {}, l.name, el('span', {}, String(list.length))), list.length ? el('ul', {}, list.map(t => {
        const open = tickets.open === t.n;
        return el('li', { 'data-n': t.n }, el('div.ticket', {},
          el('button.done', { type: 'button', 'aria-label': `Mark done: ${t.title}`, title: 'Mark done', onclick: () => finish(t) }),
          el('button.ticket-title', { type: 'button', 'aria-expanded': String(open), onclick: () => { tickets.open = open ? null : t.n; drawTickets(); } }, t.title, el('small', {}, [G.taskCount(t.body), ...Object.values(t.tags || {}).flat()].filter(Boolean).join(', ')))),
          open && el('div.ticket-more', {},
            el('textarea', { rows: 3, placeholder: 'Details', 'aria-label': 'Details', value: G.splitBody(t.body).text, spellcheck: true, onchange: e => { const v = e.target.value; e.target.blur(); editBody(t, b => { b.text = v; }); } }),
            subtasks(t),
            el('details.tags', { open: tickets.tagging, ontoggle: e => { tickets.tagging = e.target.open; } }, el('summary', {}, 'Edit tags'), CATS.map(c => chipRow(c, 't' + t.n, t.tags?.[c.id] || [], (v, learned) => {
              const cur = tickets.list.find(x => x.n === t.n) || t, tags = { ...cur.tags, [c.id]: v }, labels = G.withTags(cur, tags);
              if (learned) syncOptions(t.repo);
              if (labels.join() === cur.labels.join()) return afterPress(drawTickets);
              edit(cur, { labels }, { labels, tags });
            })), pruneButton()),
            el('div.row', {}, LANES.filter(x => x.id !== t.lane).map(x => el('button.quiet', { type: 'button', onclick: () => { const labels = G.laneLabels(tickets.list.find(y => y.n === t.n) || t, x.id); edit(t, { labels }, { labels, lane: x.id, problem: labels.includes('problem') }); } }, `Move to ${x.one}`)),
              t.problem && el('button.quiet', { type: 'button', onclick: () => { Object.assign(past, { mode: 'problems', problem: t.n }); show('past'); } }, 'Timeline'),
              t.problem && t.lane !== 'problem' && el('button.quiet', { type: 'button', onclick: () => { const labels = t.labels.filter(l => l !== 'problem'); edit(t, { labels }, { labels, problem: false }); } }, 'Not a problem'),
              el('a', { href: `https://github.com/${t.repo}/issues/${t.n}`, target: '_blank', rel: 'noopener' }, `#${t.n} on GitHub`),
              el('button.quiet.danger', { type: 'button', onclick: () => deleteTicketDialog(t) }, 'Delete'))));
      })) : el('p.hint', {}, 'None'));
    }));
  for (const [k, v] of Object.entries(half)) { const i = lists.querySelector(`[data-key="${k}"]`); if (i) i.value = v; }
  if (sub) lists.querySelector(`[data-key="${sub}"]`)?.focus();
  drawTicketPicker();
}
let behind = false;
lists.addEventListener('focusout', () => setTimeout(() => { if (behind) drawTickets(); }));

// ---------- past notes ----------
const past = { repo: null, notes: [], open: null, filter: {}, mode: 'notes', problem: null, tickets: [] };
async function loadNotes(repo) {
  const files = await G.listFiles(repo);
  tree = { repo, files };
  return G.pool(files.filter(f => /^notes\/.+\.md$/.test(f.path)), 6, async f => {
    let text = await blobs.get('text:' + f.sha).catch(() => null);
    if (text == null) { text = new TextDecoder().decode(await G.readBlob(repo, f.sha)); blobs.put('text:' + f.sha, text).catch(() => {}); }
    return fromMarkdown(text, f.path);
  });
}
async function showPast() {
  const repo = project, box = $('#past');
  if (past.repo !== repo) Object.assign(past, { repo, notes: [], open: null, filter: {}, problem: past.problem && tickets.list.some(t => t.n === past.problem) ? past.problem : null, tickets: [] });
  if (!repo) return box.replaceChildren(el('p', {}, 'Choose a project to see its notes.'));
  if (!past.notes.length) box.replaceChildren(el('p.hint', {}, 'Loading notes…'));
  try {
    const notes = await loadNotes(repo);
    if (past.repo !== repo) return;
    past.notes = notes.sort((a, b) => b.path.localeCompare(a.path));
    if (past.mode === 'problems') past.tickets = (await G.allTickets(repo)).filter(t => !gone.has(`${repo}#${t.n}`));
    if (past.repo === repo) drawPast();
  } catch (e) {
    if (past.repo !== repo) return;
    if (past.notes.length) drawPast(); else box.replaceChildren(el('p.hint', {}, e.message), el('button.quiet', { type: 'button', onclick: showPast }, 'Try again'));
  }
}
const pictures = (repo, n) => n.shots.map(s => {
  const img = el('img', { alt: s.caption || 'Screenshot' });
  loadPicture(repo, s.file).then(b => { const u = URL.createObjectURL(b); img.onload = () => URL.revokeObjectURL(u); img.src = u; }).catch(() => { img.alt = 'This picture couldn’t be loaded.'; });
  return el('figure', {}, img, (s.caption || s.tool) && el('figcaption', {}, [s.caption, s.tool && `(${s.tool})`].filter(Boolean).join(' ')));
});
function original(repo, n) {
  const text = el('p.text', {}, 'Loading…');
  return el('details', { ontoggle: async e => {
    if (!e.target.open || text.dataset.ready) return;
    try { const f = tree.files.find(x => x.path === n.originalFile); text.textContent = new TextDecoder().decode(await G.readBlob(repo, f.sha)).trim(); text.dataset.ready = 1; } catch { text.textContent = 'Your original couldn’t be loaded.'; }
  } }, el('summary', {}, 'Your original wording'), text);
}

// ---------- problem timelines ----------
const modes = () => el('div.seg', { role: 'group', 'aria-label': 'Show' }, [['notes', 'Notes'], ['problems', 'Problem timelines']].map(([id, name]) =>
  el('button', { type: 'button', 'aria-pressed': String(past.mode === id), onclick: () => { past.mode = id; showPast(); } }, name)));
const day = iso => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
function drawProblems() {
  const box = $('#past'), repo = past.repo, about = n => past.notes.filter(x => x.ticket === n);
  const list = past.tickets.filter(t => t.problem || about(t.n).some(x => x.result)).sort((a, b) => Boolean(a.closed) - Boolean(b.closed) || b.n - a.n);
  if (!list.length) return box.replaceChildren(modes(), el('p', {}, 'No problems yet. Add a ticket as a Problem, then link notes to it as you try things.'));
  box.replaceChildren(modes(), el('ul.notes', {}, list.map(t => {
    const open = past.problem === t.n, tries = about(t.n).filter(x => x.result).length;
    return el('li', {}, el('button.note-title', { type: 'button', 'aria-expanded': String(open), onclick: () => { past.problem = open ? null : t.n; drawProblems(); } },
      el('span', {}, t.title), el('small', {}, [t.closed ? `Solved ${day(t.closed)}` : 'Still open', `${tries} attempt${tries === 1 ? '' : 's'}`].join(', '))), open && timeline(repo, t, about(t.n)));
  })));
}
function timeline(repo, t, notes) {
  const line = el('ol.timeline');
  const fill = events => {
    const first = [t.created, ...notes.map(n => n.date)].sort((a, b) => new Date(a) - new Date(b))[0];
    const about = G.splitBody(t.body).text;
    const steps = [
      ...notes.map(n => ({ at: n.date, kind: n.result || 'note', head: n.result ? resultName(n.result) : 'Note', body: [el('strong', {}, n.title), n.body && el('p.text', {}, n.body), pictures(repo, n),
        n.commit && el('p', {}, el('a', { href: `https://github.com/${repo}/commit/${encodeURIComponent(n.commit.sha)}`, target: '_blank', rel: 'noopener' }, `Commit ${n.commit.sha.slice(0, 7)}`), ` ${n.commit.title}`)] })),
      ...events.map(e => ({ at: e.at, kind: e.what, head: e.what === 'closed' ? 'Marked done' : 'Opened again', body: [] })),
    ].sort((a, b) => new Date(a.at) - new Date(b.at));
    const fix = notes.filter(n => n.result === 'fixed').sort((a, b) => new Date(b.date) - new Date(a.date))[0];
    line.replaceChildren(...[{ at: first, kind: 'found', head: 'First found', body: [about && el('p.text', {}, about)] }, ...steps].map(x =>
      el('li.' + x.kind, {}, el('div.step', {}, el('b', {}, x.head), el('small', {}, nice(x.at))), x.body)),
    el(t.closed ? 'li.outcome.fixed' : 'li.outcome', {}, el('div.step', {}, el('b', {}, t.closed ? 'Solved' : 'Still open'), t.closed && el('small', {}, nice(t.closed))),
      t.closed && fix && el('p', {}, `What fixed it: ${fix.title}`),
      t.closed && el('button.quiet', { type: 'button', onclick: async e => {
        e.currentTarget.disabled = true;
        try { const back = await G.patchTicket(t, { state: 'open' }); changed(repo, t.n, back); await showPast(); toast('Opened again. It’s back under Problems.'); } catch (err) { fail(err); drawProblems(); }
      } }, 'It came back, open it again'),
      el('div.row', {}, el('button.quiet.danger', { type: 'button', onclick: () => deleteTicketDialog(t) }, 'Delete this problem'))));
  };
  fill([]);
  G.ticketEvents(repo, t.n).then(fill).catch(() => {});
  return line;
}

async function exportPdf(btn, notes) {
  const repo = past.repo, f = past.filter, label = btn.textContent;
  const filter = [f.q && `“${f.q}”`, ...CATS.map(c => f[c.id]), f.ticket && `ticket #${f.ticket}`].filter(Boolean).join(', ');
  btn.disabled = true;
  try {
    const { makePdf, save } = await import('./pdf.js');
    const { blob, missing } = await makePdf({ project: short(repo), repo, notes, filter, tickets: (await G.allTickets(repo)).filter(t => !gone.has(`${repo}#${t.n}`)), parts: await getParts(repo), getPicture: file => loadPicture(repo, file), onStep: t => { btn.textContent = t; } });
    save(blob, `${short(repo)} documentation${filter ? ' (filtered)' : ''}.pdf`);
    toast(missing ? `PDF saved, but ${missing} picture${missing > 1 ? 's' : ''} couldn’t be loaded.` : 'PDF saved to your downloads.');
  } catch (e) { fail(e); }
  btn.disabled = false; btn.textContent = label;
}
function drawPast() {
  if (past.mode === 'problems') return drawProblems();
  const f = past.filter, box = $('#past');
  if (!past.notes.length) return box.replaceChildren(modes(), el('p', {}, `No notes in ${short(past.repo)} yet. The first one you save will show up here.`));
  const uses = (n, c) => c.many ? n[c.id] : [n[c.id]].filter(Boolean);
  const results = el('div'), search = el('input', { type: 'search', placeholder: 'Search notes', 'aria-label': 'Search notes', value: f.q || '', oninput: () => { f.q = search.value; list(); } });
  const count = {};
  for (const n of past.notes) for (const t of n.tool) count[t] = (count[t] || 0) + 1;
  const picks = CATS.map(c => el('select', { 'aria-label': c.name, onchange: e => { f[c.id] = e.target.value; list(); } }, el('option', { value: '' }, `Any ${c.name.toLowerCase()}`),
    [...new Set([...options[c.id], ...past.notes.flatMap(n => uses(n, c))])].map(v => el('option', { value: v, selected: f[c.id] === v }, c.id === 'tool' ? `${v} (${count[v] || 0})` : v))));
  const nums = [...new Set(past.notes.map(n => n.ticket).filter(Boolean))].sort((a, b) => b - a);
  if (nums.length) picks.push(el('select', { 'aria-label': 'Ticket', onchange: e => { f.ticket = e.target.value; list(); } }, el('option', { value: '' }, 'Any ticket'),
    nums.map(n => el('option', { value: n, selected: String(f.ticket) === String(n) }, `#${n} ${tickets.list.find(t => t.n === n)?.title || ''}`))));
  function list() {
    const q = (f.q || '').trim().toLowerCase();
    const hits = past.notes.filter(n => CATS.every(c => !f[c.id] || uses(n, c).includes(f[c.id])) && (!f.ticket || n.ticket === Number(f.ticket)) &&
      (!q || [n.title, n.body, n.commit?.title, ...n.shots.map(s => s.caption)].join('\n').toLowerCase().includes(q)));
    results.replaceChildren(el('div.count', {}, el('p.hint', {}, `${hits.length} note${hits.length === 1 ? '' : 's'}`),
      hits.length ? el('button.quiet', { type: 'button', onclick: e => exportPdf(e.currentTarget, hits) }, hits.length === past.notes.length ? 'Make a PDF' : 'Make a PDF of these') : ''), el('ul.notes', {}, hits.map(n => {
      const open = past.open === n.path;
      return el('li', {}, el('button.note-title', { type: 'button', 'aria-expanded': String(open), onclick: () => { past.open = open ? null : n.path; list(); } },
        el('span', {}, n.title), el('small', {}, [nice(n.date), n.type, n.stage, ...n.tool, ...n.part].filter(Boolean).join(', '))), open && full(n));
    })));
  }
  function full(n) {
    const repo = past.repo;
    return el('article', {}, el('p.text', {}, n.body || 'No text.'), pictures(repo, n),
      n.commit && el('p', {}, el('a', { href: `https://github.com/${repo}/commit/${encodeURIComponent(n.commit.sha)}`, target: '_blank', rel: 'noopener' }, `Commit ${n.commit.sha.slice(0, 7)}`), ` ${n.commit.title}`,
        n.commit.files.length ? el('details', {}, el('summary', {}, `${n.commit.files.length} changed file${n.commit.files.length > 1 ? 's' : ''}`), el('ul', {}, n.commit.files.map(x => el('li', {}, x)))) : ''),
      n.ticket && el('p', {}, el('a', { href: `https://github.com/${repo}/issues/${Number(n.ticket)}`, target: '_blank', rel: 'noopener' }, `Ticket #${n.ticket}`), ` ${tickets.list.find(t => t.n === n.ticket)?.title || ''}${n.result ? ` (${resultName(n.result).toLowerCase()})` : ''}`),
      n.originalFile && original(repo, n),
      el('div.row', {}, el('button.quiet', { type: 'button', onclick: async () => { await newNote({ ...structuredClone(n), shots: n.shots.map(s => ({ ...s, tool: s.tool || '', id: uid() })) }, repo); show('write'); $('#body').focus(); } }, 'Edit'),
        el('a', { href: G.webFile(repo, n.path), target: '_blank', rel: 'noopener' }, 'Open on GitHub'),
        el('button.quiet.danger', { type: 'button', onclick: () => deleteNoteDialog(repo, n) }, 'Delete')));
  }
  list();
  box.replaceChildren(modes(), el('div.filters', {}, search, picks), results);
}

// ---------- parts ----------
const parts = partsPage({ project: () => project, ask, fail });
async function offerParts() { // a commit with new CAD files offers to log them
  const d = draft, c = d?.commit;
  if (!c || d.project !== project || !local.get('token')) return;
  const n = (await parts.newIn(c.files)).length, strip = $('#commit');
  if (!n || draft !== d || strip.querySelector('.log-parts')) return;
  strip.append(el('button.log-parts', { type: 'button', onclick: () => show('parts') }, `Log ${n} new part${n > 1 ? 's' : ''} from this commit`));
}

// ---------- getting around ----------
function show(v) {
  view = v; document.body.dataset.view = v;
  $('#write').hidden = v === 'past' || v === 'parts'; $('#past').hidden = v !== 'past'; $('#parts').hidden = v !== 'parts';
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.view === v ? 'page' : 'false'));
  if (v === 'past') showPast();
  if (v === 'parts') { parts.load(); parts.focus(); }
  scrollTo(0, 0);
}
// Links from the laptop: "#new" for a blank note, "#c=…" for a note about a commit.
function readLink() {
  const h = location.hash; if (!h) return null;
  history.replaceState(null, '', location.pathname);
  if (h === '#tickets' || h === '#parts') return { view: h.slice(1) };
  if (!h.startsWith('#c=')) return {};
  try {
    const d = JSON.parse(new TextDecoder().decode(G.unb64(h.slice(3).replace(/-/g, '+').replace(/_/g, '/'))));
    if (!/^[0-9a-f]{7,64}$/.test(d.sha) || !/^[\w.-]+\/[\w.-]+$/.test(d.repo)) return {};
    const repo = projects().find(p => p.toLowerCase() === d.repo.toLowerCase()) || d.repo;
    return { repo, note: { title: String(d.title || '').slice(0, 200), body: String(d.body || '').slice(0, 5000), commit: { sha: d.sha, title: String(d.title || ''), branch: String(d.branch || ''), files: (Array.isArray(d.files) ? d.files : []).map(String) } } };
  } catch { return {}; }
}
async function openLink(l) {
  await newNote(l?.note, l?.repo || project);
  if (l?.repo && l.repo !== project && local.get('token')) useProject(l.repo);
  show(l?.view || 'write'); if (local.get('token') && !l?.view) $('#body').focus();
}

$('#title').addEventListener('input', e => { draft.title = e.target.value; touch(); recheck(); });
$('#title').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $('#body').focus(); } });
$('#body').addEventListener('input', e => { draft.body = e.target.value; grow(); touch(); recheck(); });
$('#ticket').addEventListener('change', e => { draft.ticket = Number(e.target.value) || null; if (!tickets.list.find(t => t.n === draft.ticket)?.problem) draft.result = ''; touch(); drawResult(); });
$('#note').addEventListener('submit', e => { e.preventDefault(); saveNote(); });
$('#file').addEventListener('change', async e => { const f = [...e.target.files]; e.target.value = ''; await addPictures(f); });
$('#project').addEventListener('click', projectDialog);
$('#drafts-chip').addEventListener('click', draftsDialog);
$('#dialog').addEventListener('click', e => { if (e.target === e.currentTarget) closeDialog(); });
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', async () => {
  if (saving) return;
  if (b.dataset.view === 'write' && (view === 'write' || isEdit(draft)) && (!isBlank(draft) || draft.commit)) await newNote(); // what you had becomes an unfinished note
  show(b.dataset.view); if (b.dataset.view === 'write') $('#body').focus();
}));
document.addEventListener('paste', e => {
  if ($('#dialog').open || view !== 'write' || saving || !local.get('token')) return;
  const f = [...e.clipboardData.files].filter(x => x.type.startsWith('image/'));
  if (f.length && !e.clipboardData.types.includes('text/plain')) { e.preventDefault(); addPictures(f); }
});
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); const f = [...e.dataTransfer.files].filter(x => x.type.startsWith('image/')); if (f.length && view === 'write' && !saving) addPictures(f); });
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && view === 'write' && !$('#dialog').open && !$('#tickets').contains(e.target)) { e.preventDefault(); saveNote(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); else loadTickets(); });
addEventListener('pagehide', keep);
addEventListener('online', loadTickets);
addEventListener('hashchange', () => { const l = readLink(); if (l && !saving) openLink(l); });
setInterval(() => { if (!document.hidden) loadTickets(); }, 60000);

await openLink(readLink());
if (local.get('token')) { useProject(draft.project || project); if (view === 'write') $('#body').focus(); if (!projects().length && !draft.commit) projectDialog(); } else showConnect();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
