// Kitaplık deposu: önce bu cihaz (IndexedDB), arkada hesapla eşitleme (db + assets).
let MAXUP = 32 * 1024 * 1024, back = null; // back: eşitleme arkası (Claude ya da bağımsız sürümde Google Drive)
const mem = { files: new Map(), meta: new Map(), covers: new Map() };
let idb = null;

const openIdb = () => new Promise(res => {
  try {
    const q = indexedDB.open('okur', 1);
    q.onupgradeneeded = () => ['files', 'meta', 'covers'].forEach(s => q.result.createObjectStore(s));
    q.onsuccess = () => res(q.result);
    q.onerror = q.onblocked = () => res(null);
  } catch { res(null); }
});
const tx = (s, m, f) => new Promise((res, rej) => {
  const t = idb.transaction(s, m), r = f(t.objectStore(s));
  t.oncomplete = () => res(r.result);
  t.onerror = t.onabort = () => rej(t.error);
});
const get = (s, k) => idb ? tx(s, 'readonly', o => o.get(k)).catch(() => mem[s].get(k)) : mem[s].get(k);
const put = async (s, k, v) => {
  if (idb) try { await tx(s, 'readwrite', o => o.put(v, k)); return true; } catch { /* yer yok: bellekte tut */ }
  mem[s].set(k, v);
  return false;
};
const del = async (s, k) => { mem[s].delete(k); if (idb) await tx(s, 'readwrite', o => o.delete(k)).catch(() => {}); };

export const books = new Map();
export const sync = { state: 'wait' }; // wait | on | off
let col = null, assets = null, changed = () => {}, moved = () => {};
const remote = new Set(), pend = new Map(), busy = new Set(), uploading = new Set();

const merge = (a, b) => {
  for (const k in b) a[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge({ ...(a[k] || {}) }, b[k]) : b[k];
  return a;
};
const wire = b => { const { dirty, synced, status, ...r } = b; return JSON.parse(JSON.stringify(r)); };
const saveLocal = b => { const { status, ...r } = b; return put('meta', b.id, r); };

export async function init(onChange, onMoved) {
  changed = onChange; moved = onMoved;
  idb = await openIdb();
  if (idb) for (const b of await tx('meta', 'readonly', o => o.getAll()).catch(() => [])) books.set(b.id, b);
  try { navigator.storage?.persist?.().catch(() => {}); } catch { /* izin yok */ }
  changed();
  connect().catch(() => { sync.state = 'off'; changed(); });
}

export const reconnect = () => connect().catch(() => { sync.state = 'off'; changed(); });
async function connect() {
  if (col) return;
  const c = back = window.OKUR_PWA ? (await import('./drive.js')).default : window.claude;
  if (!c?.use) { sync.state = 'off'; return changed(); }
  if (c.max) MAXUP = c.max;
  const [db, user, as] = await Promise.all([c.use('db'), c.use('user'), c.use('assets')]);
  const uid = await user?.id?.();
  if (!db || !uid) { sync.state = 'off'; return changed(); }
  // Başka bir hesaba geçildiyse kitaplar silinmiş sayılmasın: yeni hesaba baştan yüklensin
  let was = null;
  try { was = localStorage.okurHesap; localStorage.okurHesap = uid; } catch { /* yok */ }
  if (was && was !== uid) for (const b of books.values()) { b.synced = false; b.asset = b.cover = ''; await saveLocal(b); }
  assets = as; remote.clear();
  col = db.collection('data/users/' + uid);
  col.onSnapshot(snap => {
    const fresh = !snap.metadata.fromCache;
    const seen = new Set();
    for (const d of snap.docs) {
      seen.add(d.id);
      remote.add(d.id);
      take(d.id, d.data());
    }
    if (fresh) {
      sync.state = 'on';
      for (const b of [...books.values()]) {
        if (!seen.has(b.id)) {
          remote.delete(b.id);
          if (b.synced && !busy.has(b.id)) { books.delete(b.id); ['files', 'meta', 'covers'].forEach(s => del(s, b.id)); continue; }
          if (!busy.has(b.id)) push(b.id, {});
        } else if (b.dirty && !busy.has(b.id)) push(b.id, wire(b));
        upload(b);
      }
    }
    changed();
  }, () => { sync.state = 'off'; col = null; dispatchEvent(new Event('okur-kapandi')); changed(); });
}

function take(id, d) {
  if (!d?.title) return;
  const b = books.get(id);
  if (!b) { const { lost, ...r } = structuredClone(d), n = { ...r, id, synced: true };
    if (lost) n.asset = ''; books.set(id, n); saveLocal(n); return; }
  if ((d.pos?.at || 0) > (b.pos?.at || 0)) { b.pos = { ...d.pos }; moved(b); }
  if ((d.named || 0) > (b.named || 0)) { b.title = d.title; b.author = d.author; b.named = d.named; }
  for (const f of ['marks', 'ann']) { // yer imleri ve çizgiler: silinen silinmiş kalır, aynı kayıtta yeni olan kazanır
    const out = { ...(d[f] || {}) };
    for (const k in b[f] || {}) if (!(k in out) || b[f][k] === null || (out[k] && b[f][k].at > out[k].at)) out[k] = b[f][k];
    b[f] = out;
  }
  b.asset = d.lost ? '' : d.asset || b.asset; b.cover = d.cover || b.cover;
  b.synced = true;
  saveLocal(b);
}

// Değişikliği uygula, yerelde sakla, sıraya koyup gönder (belge başına tek yazma).
export function patch(id, p) {
  const b = books.get(id);
  if (!b) return;
  merge(b, p);
  b.dirty = true;
  saveLocal(b);
  if (sync.state === 'on') push(id, p);
}

async function push(id, p) {
  pend.set(id, merge(pend.get(id) || {}, p));
  if (busy.has(id) || !col) return;
  busy.add(id);
  let tries = 0;
  try {
    while (pend.has(id) && books.has(id)) {
      const b = books.get(id), q = pend.get(id);
      pend.delete(id);
      try {
        if (remote.has(id)) await col.doc(id).update(q);
        else { await col.doc(id).set(wire(b)); remote.add(id); }
        b.synced = true;
        if (!pend.has(id)) { b.dirty = false; saveLocal(b); }
      } catch (e) {
        if (e?.code !== 'unavailable' || tries++) break; // dirty kalır, sonraki açılışta gider
        pend.set(id, merge(q, pend.get(id) || {}));
        await new Promise(r => setTimeout(r, 1500 + Math.random() * 1500));
      }
    }
  } finally { busy.delete(id); }
}

async function upload(b) {
  if (!assets || uploading.has(b.id) || b.asset || b.size > MAXUP) return;
  uploading.add(b.id);
  try {
    const f = await get('files', b.id);
    if (!f) return;
    b.status = 'up'; changed();
    const r = await assets.upload(new Blob([f], { type: 'application/pdf' }), { type: 'application/pdf', ...(back.named && { kid: b.id, kind: 'pdf', name: b.title + '.pdf' }) });
    const p = { asset: r.id };
    const c = await get('covers', b.id);
    if (c && !b.cover) try { p.cover = (await assets.upload(c, { type: 'image/jpeg', ...(back.named && { kid: b.id, kind: 'kapak', name: b.title + '.jpg' }) })).id; } catch { /* kapak şart değil */ }
    if (!books.has(b.id)) { for (const a of Object.values(p)) assets.delete(a).catch(() => {}); return; }
    b.status = '';
    patch(b.id, p);
  } catch (e) {
    b.status = e?.code === 'quota_or_state' ? 'full' : 'err';
  } finally {
    if (b.status === 'up') b.status = '';
    if (b.status !== 'err') uploading.delete(b.id);
    changed();
  }
}

export async function add(b, blob, cover) {
  const kept = await put('files', b.id, blob);
  if (cover) await put('covers', b.id, cover);
  if (!books.has(b.id)) { b.dirty = true; books.set(b.id, b); await saveLocal(b); if (sync.state === 'on') push(b.id, {}); }
  changed();
  upload(books.get(b.id));
  return kept;
}

export async function remove(id) {
  const b = books.get(id);
  if (!b) return;
  if (b.synced && !col) throw new Error('offline');
  if (col && (remote.has(id) || b.synced)) await col.doc(id).delete();
  books.delete(id); remote.delete(id); pend.delete(id);
  await Promise.all(['files', 'meta', 'covers'].map(s => del(s, id)));
  for (const a of [b.asset, b.cover]) if (a && assets) assets.delete(a).catch(() => {});
  changed();
}

export const localFile = id => get('files', id);
export const tooBig = b => b.size > MAXUP;
const urls = new Map();
export async function coverUrl(b) {
  if (urls.has(b.id)) return urls.get(b.id);
  const c = await get('covers', b.id);
  if (!c && back?.blob) {
    if (!b.cover) return null;
    const f = await back.blob(b.cover).then(r => r.ok ? r.blob() : null).catch(() => null);
    if (f) await put('covers', b.id, f);
    return f ? (urls.set(b.id, URL.createObjectURL(f)), urls.get(b.id)) : null;
  }
  const u = c ? URL.createObjectURL(c) : b.cover && /^[\w-]+$/.test(b.cover) ? '/_blob/' + b.cover : null;
  if (u) urls.set(b.id, u);
  return u;
}

export async function download(b, onProgress) {
  const r = await (back?.blob ? back.blob(b.asset) : fetch('/_blob/' + encodeURIComponent(b.asset)));
  if (!r.ok) throw new Error('indirilemedi');
  const parts = [], rd = r.body.getReader();
  for (let got = 0; ;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / b.size));
  }
  const f = new Blob(parts, { type: 'application/pdf' });
  await put('files', b.id, f);
  return f;
}
