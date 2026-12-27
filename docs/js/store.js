// Small on-device storage. localStorage for settings, IndexedDB for drafts and pictures.
export const local = {
  get(k, d = null) { try { const v = localStorage.getItem('pl:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pl:' + k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
  del(k) { try { localStorage.removeItem('pl:' + k); } catch { /* blocked */ } },
};

let opening;
function open() {
  return opening ||= new Promise((ok, no) => {
    const r = indexedDB.open('project-log', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('drafts', { keyPath: 'id' }); r.result.createObjectStore('blobs'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function run(store, mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(store, mode);
    const q = fn(t.objectStore(store));
    t.oncomplete = () => ok(q.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
export const drafts = {
  all: () => run('drafts', 'readonly', s => s.getAll()),
  put: d => run('drafts', 'readwrite', s => s.put(d)),
  del: id => run('drafts', 'readwrite', s => s.delete(id)),
};
export const blobs = { // file contents by GitHub hash, so they never go stale
  get: k => run('blobs', 'readonly', s => s.get(k)),
  put: (k, v) => run('blobs', 'readwrite', s => s.put(v, k)),
};
export async function wipe() {
  Object.keys(localStorage).filter(k => k.startsWith('pl:')).forEach(k => localStorage.removeItem(k));
  await run('drafts', 'readwrite', s => s.clear());
  await run('blobs', 'readwrite', s => s.clear());
}
