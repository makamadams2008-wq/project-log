// Everything that talks to GitHub.
import { local } from './store.js';

export const BRANCH = 'project-log';
export const LANES = [
  { id: 'problem', name: 'Problems', one: 'Problem', color: 'c8321e' },
  { id: 'now', name: 'Now', one: 'Now', color: '2348c7' },
  { id: 'next', name: 'Next', one: 'Next', color: '7a879c' },
];

export class GhError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function gh(path, { method = 'GET', body, token = local.get('token'), revalidate = false } = {}) {
  let r;
  try {
    r = await fetch('https://api.github.com' + path, {
      method,
      cache: revalidate ? 'no-cache' : 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: 'Bearer ' + token,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body && JSON.stringify(body),
    });
  } catch { throw new GhError('No connection to GitHub.', 0); }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => null);
  if (r.ok) return data;
  const limited = (r.status === 403 || r.status === 429) && (r.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(data?.message || ''));
  const msg = r.status === 401 ? 'GitHub no longer accepts this token. It has probably expired.'
    : limited ? 'GitHub’s hourly limit was reached. Try again in a while.'
    : r.status === 403 ? 'The token isn’t allowed to do that. Check its repositories and permissions.'
    : data?.message || 'GitHub error ' + r.status;
  throw new GhError(msg, limited ? 429 : r.status);
}

// Ticket categories are saved as labels such as "tool: Fusion", so GitHub's board shows them too.
const TAGS = { stage: '6f5bd0', tool: 'f5cb46', type: '1d8a6b', part: 'd98ac0' };
const isTag = l => Object.keys(TAGS).some(k => l.startsWith(k + ': '));
export const readTags = labels => Object.fromEntries(Object.keys(TAGS).map(k => [k, labels.filter(l => l.startsWith(k + ': ')).map(l => l.slice(k.length + 2))]));
export const tagLabels = tags => Object.keys(TAGS).flatMap(k => (tags[k] || []).map(v => `${k}: ${v}`));
export const withTags = (t, tags) => [...t.labels.filter(l => !isTag(l)), ...tagLabels(tags)];
async function colorTags(repo, labels) {
  const made = local.get('made:' + repo, []);
  for (const name of labels) {
    if ((name !== 'done' && !isTag(name)) || made.includes(name)) continue;
    try { await gh(`/repos/${repo}/labels`, { method: 'POST', body: { name, color: TAGS[name.split(':')[0]] || '8250df' } }); }
    catch (e) { if (e.status !== 422) throw e; } // already there
    made.push(name); local.set('made:' + repo, made);
  }
}

// Subtasks are a tick list at the end of the ticket's details, the way GitHub writes them.
export function splitBody(body) {
  const text = [], tasks = [];
  for (const line of (body || '').split(/\r?\n/)) {
    const m = /^\s*[-*] \[([ xX])\]\s+(.+)$/.exec(line);
    if (m) tasks.push({ done: m[1] !== ' ', text: m[2].trim() }); else text.push(line);
  }
  return { text: text.join('\n').trim(), tasks };
}
export const joinBody = ({ text, tasks }) => [text.trim(), tasks.map(t => `- [${t.done ? 'x' : ' '}] ${t.text}`).join('\n')].filter(Boolean).join('\n\n');
export const taskCount = body => { const { tasks } = splitBody(body); return tasks.length ? `${tasks.filter(t => t.done).length} of ${tasks.length} subtasks done` : ''; };

const enc = s => s.split('/').map(encodeURIComponent).join('/');

export async function pages(path, max = 10, opts) {
  const out = [];
  for (let p = 1; p <= max; p++) {
    const part = await gh(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${p}`, opts);
    out.push(...part);
    if (part.length < 100) break;
  }
  return out;
}

export async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

export const listRepos = opts => pages('/user/repos?affiliation=owner,collaborator&sort=pushed', 5, opts);

// ---- tickets (GitHub Issues) ----
export function toTicket(i, repo) {
  const labels = i.labels.map(l => typeof l === 'string' ? l : l.name);
  return { n: i.number, id: i.node_id, title: i.title, body: i.body || '', labels, tags: readTags(labels), repo, created: i.created_at,
    lane: ['now', 'next', 'problem'].find(l => labels.includes(l)) || 'next', problem: labels.includes('problem') }; // a problem you're working on is still a problem
}
export async function listTickets(repo, opts) {
  return (await pages(`/repos/${repo}/issues?state=open`, 5, opts)).filter(i => !i.pull_request).map(i => toTicket(i, repo));
}
export async function allTickets(repo) { // finished ones too
  return (await pages(`/repos/${repo}/issues?state=all`)).filter(i => !i.pull_request).map(i => ({ ...toTicket(i, repo), closed: i.closed_at })).filter(t => !t.labels.includes('deleted'));
}
export const addTicket = async (repo, title, lane, tags = []) => {
  await colorTags(repo, tags);
  return toTicket(await gh(`/repos/${repo}/issues`, { method: 'POST', body: { title, labels: [lane, ...tags], assignees: [local.get('login')].filter(Boolean) } }), repo);
};
const turns = new Map(); // changes to one ticket go up in order
export const patchTicket = (t, body) => { const k = `${t.repo}#${t.n}`, p = (turns.get(k) || Promise.resolve()).catch(() => {}).then(() => sendPatch(t, body)); turns.set(k, p); return p; };
// Finishing swaps "now" or "next" for "done". "problem" stays, so past problems can still be found. Undo puts the old labels back.
const doneLabels = t => [...t.labels.filter(l => !['now', 'next', 'done'].includes(l)), 'done'];
const sendPatch = async (t, body) => {
  if (body.state) body = { ...body, labels: body.state === 'closed' ? doneLabels(t) : t.labels.filter(l => l !== 'done') };
  if (body.labels) await colorTags(t.repo, body.labels);
  return toTicket(await gh(`/repos/${t.repo}/issues/${t.n}`, { method: 'PATCH', body }), t.repo);
};
// Deletes a ticket for good. If GitHub won't let this token do that, it is finished and labelled "deleted" so the app leaves it out.
export async function deleteTicket(t) {
  await turns.get(`${t.repo}#${t.n}`)?.catch(() => {});
  const id = t.id || (await gh(`/repos/${t.repo}/issues/${t.n}`)).node_id;
  try {
    const r = await gh('/graphql', { method: 'POST', body: { query: 'mutation($id: ID!) { deleteIssue(input: { issueId: $id }) { clientMutationId } }', variables: { id } } });
    if (!r?.errors?.length) return true;
    console.warn(r.errors);
  } catch (e) { if (![403, 404].includes(e.status)) throw e; }
  await gh(`/repos/${t.repo}/issues/${t.n}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'not_planned', labels: ['deleted'] } });
  return false;
}
export const laneLabels = (t, lane) => [...t.labels.filter(l => !['done', 'now', 'next', lane].includes(l)), lane];

// ---- files on the project-log branch ----
export function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const unb64 = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));
export const readBlob = async (repo, sha) => unb64((await gh(`/repos/${repo}/git/blobs/${sha}`)).content);

export async function listFiles(repo) {
  try { return (await gh(`/repos/${repo}/git/trees/${BRANCH}?recursive=1`)).tree.filter(f => f.type === 'blob'); }
  catch (e) { if (e.status === 404 || e.status === 409) return []; throw e; }
}

export async function ticketEvents(repo, n) { // when it was finished or opened again
  return (await pages(`/repos/${repo}/issues/${n}/events`, 3)).filter(e => e.event === 'closed' || e.event === 'reopened').map(e => ({ at: e.created_at, what: e.event }));
}
export const projectFiles = async repo => (await gh(`/repos/${repo}/git/trees/HEAD?recursive=1`)).tree.filter(f => f.type === 'blob').map(f => f.path);
export async function dropLabel(repo, name) { // takes it off every ticket too
  local.set('made:' + repo, local.get('made:' + repo, []).filter(x => x !== name));
  try { await gh(`/repos/${repo}/labels/${encodeURIComponent(name)}`, { method: 'DELETE' }); } catch (e) { if (e.status !== 404) throw e; }
}
export const readOptions = repo => readJson(repo, 'options.json');
export async function readJson(repo, file) {
  try {
    const f = await gh(`/repos/${repo}/contents/${file}?ref=${BRANCH}`);
    return JSON.parse(new TextDecoder().decode(unb64(f.content)));
  } catch (e) { if (e.status === 404) return null; throw e; }
}

// Saves several files as one commit. The branch has its own history, so main is never touched.
export async function saveFiles(repo, files, message) {
  const tree = [];
  for (const f of files) {
    if (f.sha !== undefined) tree.push({ path: f.path, mode: '100644', type: 'blob', sha: f.sha }); // null takes the file away
    else if (f.bytes) {
      const b = await gh(`/repos/${repo}/git/blobs`, { method: 'POST', body: { content: b64(f.bytes), encoding: 'base64' } });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: b.sha });
    } else tree.push({ path: f.path, mode: '100644', type: 'blob', content: f.text });
  }
  for (let attempt = 0; ; attempt++) {
    let head = null;
    try { head = (await gh(`/repos/${repo}/git/ref/heads/${BRANCH}`)).object.sha; }
    catch (e) {
      if (e.status === 409) throw new GhError('This repo is empty. Push a first commit, then save again.', 409);
      if (e.status !== 404) throw e;
    }
    const base = head && (await gh(`/repos/${repo}/git/commits/${head}`)).tree.sha;
    const t = await gh(`/repos/${repo}/git/trees`, { method: 'POST', body: base ? { base_tree: base, tree } : { tree } });
    const c = await gh(`/repos/${repo}/git/commits`, { method: 'POST', body: { message, tree: t.sha, parents: head ? [head] : [] } });
    try {
      if (head) await gh(`/repos/${repo}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: c.sha, force: false } });
      else await gh(`/repos/${repo}/git/refs`, { method: 'POST', body: { ref: 'refs/heads/' + BRANCH, sha: c.sha } });
      return;
    } catch (e) { if (e.status !== 422 || attempt >= 3) throw e; } // another device saved first, so redo on top of it
  }
}

export async function makeLabels(repo) {
  for (const l of LANES) {
    try { await gh(`/repos/${repo}/labels`, { method: 'POST', body: { name: l.id, color: l.color } }); }
    catch (e) { if (e.status !== 422) throw e; } // already there
  }
}
export const webFile = (repo, path) => `https://github.com/${repo}/blob/${BRANCH}/${enc(path)}`;
