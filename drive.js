// Google Drive eşitlemesi. Yalnızca drive.file izni: uygulama sadece kendi oluşturduğu dosyaları görür.
// Drive'da "Kitap okuyucu" klasörü: PDF'ler; içindeki "veri" klasörü: kitap başına bir JSON ve kapak.
const ID = window.OKUR_GOOGLE, API = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files';
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* yok */ } } };
const fail = (code, m) => Object.assign(new Error(m || code), { code });

// ---------- Giriş (sayfa yönlendirmesiyle; kurulu iOS uygulamasında da çalışır)
let tok = null;
try { tok = JSON.parse(ls.get('okurTok')); } catch { /* yok */ }
if (window.okurDonus) {
  const q = new URLSearchParams(window.okurDonus), ok = q.get('state') && q.get('state') === ls.get('okurState');
  ls.set('okurState', null);
  if (ok && q.get('access_token') && (q.get('scope') || '').includes('drive.file')) {
    tok = { t: q.get('access_token'), until: Date.now() + (+q.get('expires_in') - 60) * 1000 };
    ls.set('okurTok', JSON.stringify(tok)); ls.set('okurBagli', '1');
  } else if (ok && q.get('access_token')) window.okurHata = 'Drive izni verilmedi. Bağlanırken Drive kutusunu işaretlemen gerekiyor.';
  else if (q.get('error') === 'access_denied') window.okurHata = 'Google Drive bağlantısından vazgeçildi.';
}
export const left = () => tok ? tok.until - Date.now() : 0;
export const status = () => !ID ? 'none' : left() > 0 ? 'ok' : ls.get('okurBagli') ? 'expired' : 'out';
export function login(silent) {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
  ls.set('okurState', state); ls.set('okurDon', location.hash === '#oku' ? '#oku' : '');
  const q = { client_id: ID, redirect_uri: location.origin + location.pathname, response_type: 'token', scope: 'https://www.googleapis.com/auth/drive.file', state };
  if (silent) q.prompt = 'none';
  if (ls.get('okurEposta')) q.login_hint = ls.get('okurEposta');
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(q));
}
export function logout() { // yereldeki kitaplar kalır
  if (tok) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(tok.t), { method: 'POST', mode: 'no-cors' }).catch(() => {});
  tok = null;
  for (const k of ['okurTok', 'okurBagli', 'okurEposta']) ls.set(k, null);
}
// Süre dolunca sessizce yenile: yalnızca gerçekten internet varken ve on dakikada en çok bir kez.
export async function renew(min = 0) {
  if (status() === 'out' || status() === 'none' || left() > min || Date.now() - (+ls.get('okurDeneme') || 0) < 600000 || !navigator.onLine) return;
  try { await fetch('https://www.googleapis.com/discovery/v1/apis/drive/v3/rest', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(4000) }); } catch { return; }
  ls.set('okurDeneme', Date.now());
  login(true);
}

// ---------- Drive çağrıları
async function call(url, o = {}) {
  if (left() <= 0) throw fail('revoked');
  let r;
  try { r = await fetch(url, { ...o, headers: { ...o.headers, Authorization: 'Bearer ' + tok.t } }); } catch { throw fail('unavailable'); }
  if (r.ok) return r;
  if (r.status === 401) { tok = null; ls.set('okurTok', null); throw fail('revoked'); }
  const why = await r.clone().text().catch(() => '');
  if (/storageQuotaExceeded/.test(why)) throw fail('quota_or_state');
  if (r.status === 429 || r.status >= 500 || /[rR]ateLimit/.test(why)) throw fail('unavailable');
  throw fail(r.status === 404 ? 'not_found' : 'upstream_error', 'Drive ' + r.status);
}
const json = (url, o) => call(url, o).then(r => r.json());
const F = 'id,name,createdTime,modifiedTime,appProperties';
async function list() { // drive.file izniyle yalnızca bu uygulamanın dosyaları gelir
  const out = [];
  let t = '';
  do {
    const d = await json(API + '?' + new URLSearchParams({ q: 'trashed = false', pageSize: 1000, orderBy: 'createdTime', fields: `nextPageToken,incompleteSearch,files(${F})`, ...(t && { pageToken: t }) }));
    if (d.incompleteSearch) throw fail('unavailable');
    out.push(...d.files);
    t = d.nextPageToken;
  } while (t);
  return out;
}
const body = (meta, data, type) => {
  const b = 'okur' + Math.random().toString(36).slice(2);
  return { headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${type}\r\n\r\n`, data, `\r\n--${b}--`]) };
};
const mkdir = (name, okur, parent) => json(API + '?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', appProperties: { okur }, ...(parent && { parents: [parent] }) }) }).then(d => d.id);

let main = null, veri = null, files = [];
const metas = new Map(); // kitap -> {fid, mod, data}
let ready = null;
const setup = () => ready ||= (async () => {
  const me = (await json('https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)')).user;
  ls.set('okurEposta', me.emailAddress || null);
  files = await list();
  const dir = k => files.find(f => f.appProperties?.okur === k)?.id;
  main = dir('klasor') || await mkdir('Kitap okuyucu', 'klasor');
  veri = dir('veri') || await mkdir('veri', 'veri', main);
  return me.permissionId + '-' + main;
})().catch(e => { ready = null; throw e; });

const merge = (a, b) => {
  for (const k in b) a[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge({ ...(a[k] || {}) }, b[k]) : b[k];
  return a;
};
const read = fid => json(`${API}/${fid}?alt=media`);

async function pull() {
  files = await list();
  if (!files.some(f => f.id === main)) throw fail('revoked'); // klasör gitmiş: silinmiş kitap sanma, baştan bağlan
  const pdfs = new Set(files.filter(f => f.appProperties?.okur === 'pdf').map(f => f.id)), seen = new Set(), docs = [];
  await Promise.all(files.filter(f => f.appProperties?.okur === 'kitap').map(async f => {
    const id = f.appProperties.kid;
    if (!id || seen.has(id)) return; // iki cihaz aynı anda oluşturduysa en eskisi geçerli
    seen.add(id);
    let m = metas.get(id);
    if (!m || m.fid !== f.id || m.mod !== f.modifiedTime) metas.set(id, m = { fid: f.id, mod: f.modifiedTime, data: await read(f.id) });
    const lost = m.data.asset && !pdfs.has(m.data.asset) && Date.now() - Date.parse(f.modifiedTime) > 120000;
    docs.push({ id, exists: true, data: () => lost ? { ...m.data, lost } : m.data });
  }));
  for (const id of metas.keys()) if (!seen.has(id)) metas.delete(id);
  return docs;
}
async function save(id, d) {
  const m = metas.get(id), f = m
    ? await json(`${UP}/${m.fid}?uploadType=media&fields=${F}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) })
    : await json(`${UP}?uploadType=multipart&fields=${F}`, { method: 'POST', ...body({ name: (d.title || id) + '.json', parents: [veri], appProperties: { okur: 'kitap', kid: id } }, JSON.stringify(d), 'application/json') });
  metas.set(id, { fid: f.id, mod: f.modifiedTime, data: d });
}

let next = null, err = null, timer = null, pulling = null;
async function poll() {
  if (!next || document.hidden) return;
  pulling ||= pull().finally(() => pulling = null);
  try { const docs = await pulling; next?.({ docs, metadata: { fromCache: false } }); }
  catch (e) { if (e.code === 'revoked') { clearInterval(timer); const f = err; next = err = null; ready = null; f?.(e); } }
}
document.addEventListener('visibilitychange', poll);
addEventListener('online', poll);

const col = {
  onSnapshot(n, e) { next = n; err = e; clearInterval(timer); timer = setInterval(poll, 60000); poll(); },
  doc: id => ({
    set: d => save(id, d),
    async update(p) {
      const m = metas.get(id);
      if (!m) throw fail('invalid_argument');
      const cur = await read(m.fid), q = { ...p };
      if ((cur.pos?.at || 0) > (q.pos?.at || 0)) delete q.pos; // başka cihaz daha yeni yer yazmış
      if ((cur.named || 0) > (q.named || 0)) { delete q.title; delete q.author; delete q.named; }
      await save(id, merge(cur, q));
    },
    async delete() { const m = metas.get(id); if (m) { await trash(m.fid); metas.delete(id); } },
  }),
};
const trash = fid => call(`${API}/${fid}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' }).catch(e => { if (e.code !== 'not_found') throw e; });
const assets = {
  async upload(blob, { type, kid, kind, name }) {
    const had = files.find(f => f.appProperties?.okur === kind && f.appProperties.kid === kid);
    if (had) return { id: had.id };
    const r = await call(UP + '?uploadType=resumable&fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type }, body: JSON.stringify({ name, parents: [kind === 'pdf' ? main : veri], appProperties: { okur: kind, kid } }) });
    return json(r.headers.get('Location'), { method: 'PUT', headers: { 'Content-Type': type }, body: blob });
  },
  delete: trash,
};

export default {
  named: true, max: Infinity,
  blob: id => call(`${API}/${encodeURIComponent(id)}?alt=media`),
  use: async n => status() !== 'ok' ? null : ({ db: { collection: () => col }, user: { id: setup }, assets })[n],
};
