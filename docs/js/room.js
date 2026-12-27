// The room screen. It only ever reads, so its token can be read-only.
import { local } from './store.js';
import { gh, listRepos, listTickets, pool, readTags, splitBody, LANES } from './gh.js';
import { el, $ } from './ui.js';

const KEY = 'room-token'; // kept apart from the main app's token
let list = local.get('room-tickets'), open = null, good = local.get('room-time', 0), ready = false;

const tags = t => Object.values(readTags(t.labels)).flat().join(', ');
function draw() {
  const many = new Set((list || []).map(t => t.repo)).size > 1;
  $('#board').replaceChildren(...LANES.map(l => {
    const ts = (list || []).filter(t => t.lane === l.id);
    return el('section.' + l.id, {}, el('h2', {}, l.name, el('span', {}, String(ts.length))), el('ul', {}, ts.map(t => {
      const id = `${t.repo}#${t.n}`, is = open === id;
      return el('li', {}, el('button', { type: 'button', 'aria-expanded': String(is), onclick: () => { open = is ? null : id; draw(); } },
        el('span.title', {}, t.title), many && el('span.repo', {}, t.repo.split('/')[1]),
        is && el('span.body', {}, splitBody(t.body).text || (splitBody(t.body).tasks.length ? '' : 'No details.')),
        is && splitBody(t.body).tasks.map(s => el(s.done ? 'span.task.ticked' : 'span.task', {}, s.text)),
        is && tags(t) && el('span.repo', {}, tags(t)),
        is && el('span.repo', {}, `#${t.n}, opened ${new Date(t.created).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`)));
    })));
  }));
}
function status(text) { $('#status').hidden = !text; $('#status').textContent = text || ''; }

async function refresh() {
  const opts = { token: local.get(KEY), revalidate: true };
  try {
    const repos = (await listRepos(opts)).filter(r => r.open_issues_count > 0 && !r.archived);
    const all = await pool(repos, 4, r => listTickets(r.full_name, opts));
    // A repo counts as a project once it has a ticket made in the app.
    const next = all.filter(ts => ts.some(t => t.labels.some(x => LANES.some(l => l.id === x)))).flat();
    good = Date.now(); local.set('room-time', good);
    if (!ready || JSON.stringify(next) !== JSON.stringify(list)) { list = next; local.set('room-tickets', list); draw(); }
    ready = true; status('');
  } catch (e) {
    if (e.status === 401) { setup('GitHub no longer accepts this screen’s token. Make a new one and enter it here.'); return false; }
    status(good ? `${e.message} Last updated ${new Date(good).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : `${e.message} Trying again shortly.`);
  }
  return true;
}
async function loop() { if (await refresh()) setTimeout(loop, 30000); }

function setup(why) {
  status('');
  const token = el('input', { type: 'password', id: 'token', autocomplete: 'off', placeholder: 'github_pat_…', required: true }), note = el('p', { role: 'status' }, why || '');
  $('#board').replaceChildren(el('form', { onsubmit: async e => {
    e.preventDefault(); note.textContent = 'Connecting…';
    try { await gh('/user', { token: token.value.trim() }); local.set(KEY, token.value.trim()); $('#board').replaceChildren(); start(); }
    catch (err) { note.textContent = err.status === 401 ? 'GitHub didn’t accept that token.' : err.message; }
  } }, el('h1', {}, 'Set up the room screen'),
    el('p', {}, 'Create a second token for this screen, with All repositories and only Issues: Read-only. It can’t change anything.'),
    el('label', { htmlFor: 'token' }, 'Token'), token, note, el('button.main', { type: 'submit' }, 'Show my tickets')));
  token.focus();
}
function start() { if (list) draw(); else status('Loading tickets…'); loop(); }

if (local.get(KEY)) start(); else setup();
// Picks up app updates once a day, but only when GitHub was reachable a moment ago.
setInterval(() => { if (Date.now() - good < 120000 && local.get(KEY)) location.reload(); }, 24 * 3600e3);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
