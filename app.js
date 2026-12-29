import * as pdfjs from './lib/pdf.js';
import { Extractor, fold } from './extract.js';
import * as S from './store.js';
import notes from './notes.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.js', import.meta.url).href;
const $ = id => document.getElementById(id);
const el = (t, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(t), props);
  e.append(...kids.filter(k => k != null));
  return e;
};
const ico = d => { const s = el('span'); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`; return s.firstChild; };
const lite = matchMedia('(pointer:coarse)').matches; // telefon ve tablet: sayfa çevirirken daha az iş
const wait = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- Ayarlar (bu cihaza özel: telefon ve PC farklı punto ister)
const phone = Math.min(screen.width, innerWidth) < 700;
const cfg = { v: 5, awake: true, mend: true, theme: 'kagit', turn: 'book', warm: 'off', care: 60, light: 100, fs: phone ? 19 : 20, lh: 1.55, pad: 1, font: 'Literata', just: !phone, crop: true, fit: 'auto', pages: 'auto', zoom: 1, mode: phone ? 'text' : 'page', sort: 'read' };
try {
  const old = JSON.parse(localStorage.okur || '{}');
  if ((old.v || 1) < 2) delete old.theme; // eski siyah/krem zeminden kâğıda geç
  if ((old.v || 1) < 4) { if (old.warm !== 'on') delete old.warm; old.v = 4; } // akşam kâğıdı sarartan otomatik ışık artık isteğe bağlı
  if (old.v < 5) { delete old.fit; old.v = 5; }
  delete old.zoom; // yakınlaştırma geçicidir, kitap her açılışta ekrana sığar
  Object.assign(cfg, old);
} catch { /* varsayılan */ }
const saveCfg = () => { try { localStorage.okur = JSON.stringify(cfg); } catch { /* sorun değil */ } };

// ---------- Bildirim ve pencere
let toastT;
function toast(msg, act, fn) {
  const [s, b] = $('toast').children;
  s.textContent = msg;
  b.hidden = !act; b.textContent = act || '';
  b.onclick = () => { $('toast').hidden = true; fn(); };
  $('toast').hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => $('toast').hidden = true, act ? 9000 : 5000);
}
function ask(title, body, buttons) {
  const d = $('dlg'), menu = el('menu');
  for (const [label, val, cls] of buttons) menu.append(el('button', { value: val, textContent: label, className: cls || '', type: val === 'ok' ? 'submit' : 'button', onclick: val === 'ok' ? null : () => d.close(val) }));
  $('df').replaceChildren(el('h2', { textContent: title }), ...body, menu);
  d.returnValue = '';
  d.showModal();
  return new Promise(r => d.addEventListener('close', () => r(d.returnValue), { once: true }));
}

// ---------- Kitaplık
const pctOf = b => b.pos ? clamp(b.pos.f || 0, 0, 1) : 0;
// Kapağın rengi: resimden okunur. İlk sayfa bembeyazsa kitaba kendi renginde bez kapak giydirilir.
const CLOTH = ['#7a2e2e', '#2f4a3c', '#2b3f5e', '#6a4a2a', '#4b3358', '#8a5a1f', '#1f5560', '#5a2338'], tones = new Map();
function tone(b, img) {
  if (tones.has(b.id)) return tones.get(b.id);
  const g = Object.assign(document.createElement('canvas'), { width: 24, height: 36 }).getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 24, 36);
  const d = g.getImageData(0, 0, 24, 36).data;
  let pale = 0, sum = [0, 0, 0], w = 0;
  for (let i = 0; i < d.length; i += 4) {
    const hi = Math.max(d[i], d[i + 1], d[i + 2]), sat = hi - Math.min(d[i], d[i + 1], d[i + 2]);
    if (hi > 205 && sat < 40) pale++;
    const k = 1 + sat * sat / 40;
    w += k; for (let c = 0; c < 3; c++) sum[c] += d[i + c] * k;
  }
  const plain = pale / 864 > .82, rgb = sum.map(v => v / w), f = Math.min(1, 120 / Math.max(...rgb));
  const t = { plain, grey: Math.max(...rgb) - Math.min(...rgb) < 18, c: plain ? cloth(b) : `rgb(${rgb.map(v => Math.round(v * f)).join()})` };
  tones.set(b.id, t);
  return t;
}
const cloth = b => CLOTH[parseInt(b.id.slice(0, 6), 16) % CLOTH.length];
function cover(b, onTone) {
  const c = el('span', { className: 'cv cloth' }, el('span', { textContent: b.title }), b.author ? el('small', { textContent: b.author }) : null);
  c.style.setProperty('--c', cloth(b));
  S.coverUrl(b).then(u => {
    if (!u) return;
    const i = el('img', { src: u, alt: '' });
    i.onload = () => { const t = tone(b, i); c.style.setProperty('--c', t.c); if (!t.plain) { c.classList.remove('cloth'); c.replaceChildren(i); } onTone?.(t.grey ? '#5b3a27' : t.c); };
  });
  return c;
}
function shutBook(b, w) { // masada duran kapalı kitap
  const s = el('span', { className: 'shut' }, el('span', { className: 'bk0' }), el('span', { className: 'p1' }), el('span', { className: 'pp' }));
  s.style.setProperty('--w', w); s.style.setProperty('--th', clamp(b.pages / 14, 9, 34) + 'px'); s.style.setProperty('--c', cloth(b));
  s.append(el('span', { className: 'lin' }), cover(b, c => s.style.setProperty('--c', c)));
  return el('span', { className: 'p3' }, s);
}
const bar = v => { const i = el('i'); i.style.width = v * 100 + '%'; return el('span', { className: 'bar' }, i); };

let libT;
const paintLib = () => { clearTimeout(libT); libT = setTimeout(drawLib, 30); };
function drawLib() {
  if (R.book) return;
  const all = [...S.books.values()];
  const last = all.sort((a, b) => (b.pos?.at || 0) - (a.pos?.at || 0) || b.added - a.added)[0];
  if (!all.length) {
    const b = el('button', { className: 'last', onclick: () => $('add').click() }, shutBook({ id: '000002', title: 'İlk kitabın', pages: 320 }, '100%'), el('span', {},
      el('h2', { textContent: 'İlk kitabını ekle' }), el('p', { textContent: 'İndirdiğin PDF kendi kapağıyla burada durur, dokununca açılır.' }), el('span', { className: 'go', textContent: 'PDF seç' })));
    $('now').replaceChildren(b);
  } else if (last) {
    const b = el('button', { className: 'last', onclick: () => openBook(last.id) }, shutBook(last, '100%'), el('span', {},
      el('h2', { textContent: last.title }), el('p', { textContent: (last.author ? last.author + ', ' : '') + (last.pos ? `sayfa ${last.pos.p + 1} / ${last.pages}` : `${last.pages} sayfa`) }),
      last.pos ? bar(pctOf(last)) : null, el('span', { className: 'go', textContent: last.pos ? 'Kaldığın yerden oku' : 'Okumaya başla' })));
    $('now').replaceChildren(b);
  } else $('now').replaceChildren();
  $('tools').hidden = all.length < 5;
  $('sort').value = cfg.sort;
  const q = fold($('filter').value.trim());
  const by = { read: (a, b) => (b.pos?.at || b.added) - (a.pos?.at || a.added), added: (a, b) => b.added - a.added, title: (a, b) => a.title.localeCompare(b.title, 'tr') }[cfg.sort];
  const list = all.filter(b => !q || $('tools').hidden || fold(b.title + ' ' + (b.author || '')).includes(q)).sort(by);
  $('grid').replaceChildren(...list.map(b => {
    const st = b.status === 'up' ? 'Hesabına yükleniyor…' : b.status === 'full' ? 'Hesap alanı dolu, yalnızca bu cihazda' : b.status === 'err' ? 'Yüklenemedi, yalnızca bu cihazda'
      : S.sync.state === 'on' && S.tooBig(b) ? '32 MB üstü, dosyayı her cihazda seç' : b.pos ? `%${Math.round(pctOf(b) * 100)} okundu` : `${b.pages} sayfa`;
    return el('article', { className: 'bk' },
      el('button', { onclick: () => openBook(b.id) }, cover(b), el('strong', { textContent: b.title }), el('small', { textContent: b.author || '\u00a0' }), el('small', { textContent: st })),
      el('button', { className: 'more', ariaLabel: b.title + ': düzenle veya sil', onclick: () => editBook(b) }, ico('M12 6v.01M12 12v.01M12 18v.01')));
  }));
  shelf();
  if (all.length && !list.length) $('grid').append(el('p', { textContent: 'Eşleşen kitap yok.' }));
  $('sync').textContent = !all.length ? '' : S.sync.state === 'on' ? (window.OKUR_PWA ? 'Kitapların ve kaldığın yer, Google Drive\'ındaki "Kitap okuyucu" klasörüyle eşitleniyor.' : 'Kitapların ve kaldığın yer hesabınla eşitleniyor.') : S.sync.state === 'wait' ? 'Hesabına bağlanılıyor…' : window.OKUR_PWA ? 'Kitapların bu cihazda duruyor, internetsiz de açılır.' + (S.sync.note || '') : 'Eşitleme şu an kapalı. Kitaplar yalnızca bu cihazda duruyor.';
}

// Raf tahtası: kapakların altından geçer, boş yerleri de tamamlar.
function shelf() {
  const g = $('grid'), first = g.querySelector('.bk:not(.no)');
  g.querySelectorAll('.no').forEach(e => e.remove());
  if (!first) return;
  const n = getComputedStyle(g).gridTemplateColumns.split(' ').length;
  while (g.children.length % n) g.append(el('span', { className: 'bk no', ariaHidden: 'true' }));
  g.style.setProperty('--shelf', first.querySelector('.cv').offsetHeight + 'px');
  [...g.children].forEach((e, k) => { e.classList.toggle('pl', k % n === 0); e.classList.toggle('pr', k % n === n - 1); });
}
let shW = 0;
new ResizeObserver(() => { const w = $('grid').clientWidth; if (w && w !== shW) { shW = w; shelf(); } }).observe($('grid'));

async function editBook(b) {
  const t = el('input', { type: 'text', id: 'et', value: b.title, required: true }), a = el('input', { type: 'text', id: 'ea', value: b.author || '' });
  const r = await ask('Kitap bilgileri', [el('label', {}, 'Kitap adı', t), el('label', {}, 'Yazar', a)], [['Kitabı sil', 'del', 'del'], ['Vazgeç', ''], ['Kaydet', 'ok', 'cta']]);
  if (r === 'ok' && t.value.trim()) S.patch(b.id, { title: t.value.trim(), author: a.value.trim(), named: Date.now() });
  if (r === 'del' && await ask(`"${b.title}" silinsin mi?`, [el('p', { textContent: window.OKUR_PWA ? 'Kitap, ayraçlar, notlar ve kaldığın yer bütün cihazlarından silinir. Eşitleniyorsa PDF, Google Drive çöp kutusuna gider.' : 'Kitap, ayraçlar, notlar ve kaldığın yer bütün cihazlarından silinir. Geri alınamaz.' })], [['Vazgeç', ''], ['Sil', 'ok', 'cta']]) === 'ok')
    await S.remove(b.id).catch(() => toast('Silinemedi, çünkü eşitleme şu an kapalı. Bağlanınca yeniden dene.'));
  paintLib();
}

const sha = async f => {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
  return Array.from(h.slice(0, 12), x => x.toString(16).padStart(2, '0')).join('');
};
const nameOf = n => n.replace(/\.pdf$/i, '').replace(/[_+]+/g, ' ').replace(/\s*\(\d+\)$/, '').replace(/\s+/g, ' ').trim() || 'Adsız kitap';

async function openPdf(blob, title) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, isImageDecoderSupported: false, useSystemFonts: true });
  task.onPassword = async (cb, why) => {
    const p = el('input', { type: 'password', autocomplete: 'off' });
    const r = await ask(why === 2 ? 'Parola yanlış' : 'Bu PDF parolalı', [el('label', {}, `${title} için parola`, p)], [['Vazgeç', ''], ['Aç', 'ok', 'cta']]);
    if (r === 'ok') cb(p.value); else task.destroy();
  };
  return task.promise;
}

async function addFiles(files) {
  const pdfs = [...files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
  if (!pdfs.length) return files.length && toast('Yalnızca PDF dosyaları eklenebilir.');
  let ok = 0, one = null;
  for (const f of pdfs) {
    toast(`"${nameOf(f.name)}" ekleniyor…`);
    try {
      const id = await sha(f);
      const had = S.books.get(id);
      const doc = await openPdf(f, nameOf(f.name));
      let b = had, img = null;
      if (!had) {
        const m = (await doc.getMetadata().catch(() => null))?.info || {};
        const mt = String(m.Title || '').trim();
        const junk = mt.length < 3 || /untitled|adsız|microsoft|\.(docx?|pdf|indd|qxd|p65)|^[\d\W_]+$|[\ufffd]/i.test(mt);
        const au = String(m.Author || '').trim();
        b = { id, title: junk ? nameOf(f.name) : mt, author: /^(anonymous|user|admin|pc|casper|asus|hp|windows.*|unknown|.{0,2})$/i.test(au) ? '' : au, pages: doc.numPages, size: f.size, added: Date.now(), marks: {} };
        const page = await doc.getPage(1), v = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 360 / v.width });
        const c = el('canvas', { width: vp.width, height: vp.height });
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        img = await new Promise(r => c.toBlob(r, 'image/jpeg', .8));
      }
      doc.loadingTask.destroy();
      const kept = await S.add(b, new Blob([f], { type: 'application/pdf' }), img);
      if (!kept) toast('Bu cihazda yer kalmadığı için kitap kalıcı saklanamadı.');
      one = id; ok++;
    } catch (e) {
      console.error(e);
      toast(e?.name === 'InvalidPDFException' ? `"${f.name}" bozuk ya da PDF değil.` : `"${nameOf(f.name)}" açılamadı.`);
      if (pdfs.length > 1) await wait(2500);
    }
  }
  paintLib();
  if (ok === 1 && pdfs.length === 1) openBook(one);
  else if (ok) toast(`${ok} kitap eklendi.`);
}

// ---------- Okuyucu
// a = okuma yeri: {p: PDF sayfası, i: sayfadaki paragraf, o: harf}
const R = { book: null, doc: null, ex: null, a: { p: 0, i: 0, o: 0 }, ci: -1, k: 0, n: 1, chunks: [], cache: new Map(), toc: [], hist: null, job: 0 };

let pushed = false; // geri tuşu kitabı kapatsın diye #oku adımını biz mi ekledik
async function openBook(id) {
  const b = S.books.get(id);
  if (!b || R.book) return;
  const job = ++R.job;
  $('toast').hidden = true;
  Object.assign(R, { book: b, doc: null, ex: null, ci: -1, k: 0, n: 1, cache: new Map(), toc: [], hist: null, hit: '' });
  crops.clear(); sheets.clear();
  $('lib').hidden = true; $('rd').hidden = false; $('load').hidden = false; $('side').hidden = true; $('undo').hidden = true;
  $('rd').classList.remove('quiet');
  $('bt').textContent = b.title;
  cfg.zoom = 1;
  look();
  const t0 = performance.now(), sw = shutBook(b, 'min(46vw, 34vh, 270px)');
  $('load').classList.remove('open'); $('shut').replaceChildren(sw);
  $('rd').style.setProperty('--board', cloth(b)); cover(b, c => $('rd').style.setProperty('--board', c));
  const say = (t, v) => { $('load').querySelector('b').textContent = t; const p = $('load').querySelector('progress'); if (v == null) p.removeAttribute('value'); else p.value = v; };
  say('Kitap açılıyor…');
  if (location.hash !== '#oku') { location.hash = 'oku'; pushed = true; }
  try {
    let f = await S.localFile(id);
    if (!f && b.asset) f = await S.download(b, v => { if (job === R.job) say('Kitap bu cihaza indiriliyor…', v); });
    if (job !== R.job) return;
    if (!f) { closeBook(); return needFile(b); }
    const doc = await openPdf(f, b.title);
    if (job !== R.job) return doc.loadingTask.destroy();
    R.doc = doc;
    R.ex = new Extractor(doc);
    R.ex.mend = cfg.mend;
    await R.ex.init();
    await outline();
    if (job !== R.job) return;
    chunkUp();
    $('flow').lang = R.ex.lang;
    $('pos').max = doc.numPages - 1;
    R.a = b.pos ? { p: clamp(b.pos.p, 0, doc.numPages - 1), i: b.pos.i || 0, o: b.pos.o || 0 } : { p: 0, i: 0, o: 0 };
    R.mode = R.ex.scan ? 'page' : cfg.mode;
    await show();
    if (job !== R.job) return;
    await wait(Math.max(0, 900 - (performance.now() - t0))); // kapalı kitap bir an görünsün
    if (job !== R.job) return;
    if (cfg.turn !== 'book') $('load').hidden = true;
    else { $('load').classList.add('open'); await wait(900); if (job !== R.job) return; $('load').hidden = true; }
    $('stage').focus({ preventScroll: true });
    awake.last = Date.now(); keepAwake();
    try { localStorage.okurSon = id; } catch { /* şart değil */ }
    if (R.ex.scan && cfg.mode === 'text') toast('Bu kitap taranmış resimlerden oluşuyor, özgün sayfalarıyla açıldı.');
  } catch (e) {
    if (job !== R.job) return;
    console.error(e);
    closeBook();
    toast(e?.message === 'indirilemedi' || e instanceof TypeError ? 'Kitap indirilemedi. İnternet bağlantını kontrol et.' : 'Kitap açılamadı.');
  }
}

async function needFile(b) {
  const f = el('input', { type: 'file', accept: 'application/pdf,.pdf' });
  const r = await ask('Kitap bu cihazda yok', [el('p', { textContent: 'Dosya hesabına yüklenmemiş. Aynı PDF\'i bu cihazda bir kez seçersen kaldığın yerden açılır.' }), el('label', {}, b.title, f)], [['Vazgeç', ''], ['Aç', 'ok', 'cta']]);
  if (r !== 'ok' || !f.files[0]) return;
  if (await sha(f.files[0]) !== b.id) return toast('Seçtiğin dosya bu kitabın aynısı değil.');
  await S.add(b, new Blob([f.files[0]], { type: 'application/pdf' }));
  openBook(b.id);
}

function closeBook() {
  if (!R.book) return;
  savePos(true);
  N.reset();
  R.job++;
  $('toast').hidden = true;
  R.doc?.loadingTask.destroy();
  Object.assign(R, { book: null, doc: null, ex: null });
  keepAwake();
  flying?.finish();
  R.cache.clear(); sheets.clear();
  $('flow').replaceChildren(); $('spread').replaceChildren();
  $('rd').hidden = true; $('lib').hidden = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (location.hash === '#oku') pushed ? history.back() : history.replaceState(null, '', '#');
  pushed = false;
  drawLib();
  dispatchEvent(new Event('okur-raf'));
}

async function outline() {
  const out = [], walk = async (items, d) => {
    for (const it of items) {
      if (out.length > 600) return;
      try {
        const dest = typeof it.dest === 'string' ? await R.doc.getDestination(it.dest) : it.dest;
        if (dest?.[0] != null) out.push({ t: it.title.trim(), p: typeof dest[0] === 'number' ? dest[0] : await R.doc.getPageIndex(dest[0]), d });
      } catch { /* kırık bağlantı */ }
      if (it.items?.length && d < 3) await walk(it.items, d + 1);
    }
  };
  await walk(await R.doc.getOutline().catch(() => null) || [], 0);
  R.toc = out.filter(t => t.t && !/^(page|sayfa|seite)?[\s_.-]*\d+$/i.test(t.t)); // "Page 4" gibi boş başlıklar işe yaramaz
}
const chapter = p => R.toc.findLast(t => t.p <= p && t.d < 2)?.t || '';

// Metin parça parça dizilir: bölüm başları ya da en çok 14 sayfa.
function chunkUp() {
  const N = R.doc.numPages, cut = new Set([0, ...R.toc.filter(t => t.d === 0).map(t => t.p)]);
  const s = [...cut].sort((a, b) => a - b);
  R.chunks = [];
  s.forEach((a, k) => {
    const end = s[k + 1] ?? N, parts = Math.ceil((end - a) / 14);
    for (let q = 0; q < parts; q++) R.chunks.push([a + Math.round((end - a) * q / parts), a + Math.round((end - a) * (q + 1) / parts)]);
  });
}
const chunkOf = p => Math.max(0, R.chunks.findIndex(c => p < c[1]));
function paras(c) {
  if (!R.cache.has(c)) {
    const ex = R.ex, job = R.job;
    R.cache.set(c, ex.build(...R.chunks[c]).then(async ps => {
      const keep = [];
      for (const q of ps) if (q.k !== 'fig' || (job === R.job && await cropOf(q.p, true))) keep.push(q);
      return keep;
    }));
  }
  return R.cache.get(c);
}

async function show() {
  const text = R.mode === 'text';
  $('tv').hidden = !text; $('pv').hidden = text;
  if (text) { $('fit').hidden = true; R.ci = -1; await goText(R.a); } else await goPage(R.a.p);
}

// --- Kitabın gövdesi: geniş ekranda masadaki kitap, telefonda ekranı kaplayan tek yaprak
let B = null, two = false, coverOn = false; // coverOn: iki sayfa düzeninde yalnız ön kapak görünüyor
function setBook(r, t) {
  B = r; two = t;
  $('rd').classList.toggle('framed', !!r);
  const b = $('book'), home = R.mode === 'page' ? $('pv') : $('stage');
  if (b.parentNode !== home) home.prepend(b); // özgün sayfada kitap içerikle birlikte kayar
  b.hidden = !r;
  if (r) Object.assign(b.style, { left: r.x + (coverOn ? r.w / 2 : 0) + 'px', top: r.y + 'px', width: r.w / (coverOn ? 2 : 1) + 'px', height: r.h + 'px' });
  b.classList.toggle('two', t && !coverOn);
}
function thick() { // okudukça soldaki yapraklar kalınlaşır, sağdakiler incelir
  const [l, , r] = $('book').children, t = innerWidth < 700 ? Math.min(6, 3 + R.doc.numPages / 40) : two ? Math.min(14, 3 + R.doc.numPages / 40) : Math.min(18, 8 + R.doc.numPages / 40);
  const L = coverOn ? 0 : Math.round(t * R.f) + 1, Q = Math.round(t * (1 - R.f)) + 1;
  $('book').style.setProperty('--lw', L + 'px'); $('book').style.setProperty('--rw', Q + 'px');
  l.style.width = L + 'px'; r.style.width = Q + 'px';
}

// --- Sayfa çevirme
// Windows'ta animasyonlar kapalı olsa da sayfa çevrilir; istemeyen "Hızlı"yı seçer.
let flying = null;
function textShot() { // yalnız ekranda görünen paragraflar: bölümün tamamını kopyalamak telefonu dondurur
  const box = $('clip').getBoundingClientRect(), c = $('clip').cloneNode(false), roll = $('roll').getBoundingClientRect(), f = $('flow').cloneNode(false);
  Object.assign(f.style, { columns: 'auto', position: 'static' });
  for (const e of $('flow').children) {
    let done = 0;
    for (const r of e.getClientRects()) {
      if (r.right > box.left && r.left < box.right && r.height) {
        const w = el('div'), k = e.cloneNode(true);
        w.style.cssText = `position:absolute;overflow:hidden;left:${r.left - box.left - 6}px;top:${r.top - box.top}px;width:${r.width + 12}px;height:${r.height}px;padding:0 6px;box-sizing:border-box`;
        k.style.margin = `${-done}px 0 0`;
        if (k.tagName === 'FIGURE') { k.style.height = r.height + 'px'; const a = e.querySelector('canvas'); if (a?.width) k.querySelector('canvas').getContext('2d').drawImage(a, 0, 0); }
        w.append(k); f.append(w);
      }
      done += r.height;
    }
  }
  const at = n => { const k = n.cloneNode(true); k.style.left = roll.left - box.left + 'px'; return k; };
  c.append(at($('under')), f, at($('inkt')));
  const n = el('div', { className: 'shot' }, c);
  Object.assign(n.style, { width: $('stage').clientWidth + 'px', height: $('stage').clientHeight + 'px' });
  return n;
}
const bake = { kagit: .9, sari: .9, beyaz: 1 }; // sayfa rengi kopyaya işlenir, her karede yeniden karıştırılmaz
function copy(from, k) {
  if (!from.width) return;
  const g = k.getContext('2d'), a = bake[cfg.theme];
  if (lite) { const f = Math.min(1, 2 * parseFloat(from.style.width) / from.width); k.width = Math.round(from.width * f); k.height = Math.round(from.height * f); }
  if (lite && a && !k.classList.contains('own')) {
    g.fillStyle = getComputedStyle($('rd')).getPropertyValue('--pg'); g.fillRect(0, 0, k.width, k.height);
    g.globalAlpha = a; g.globalCompositeOperation = 'multiply'; k.classList.add('own');
  }
  g.drawImage(from, 0, 0, k.width, k.height);
}
function shot() { // ekrandaki yaprağın kopyası
  if (R.mode === 'text') return textShot();
  const live = $('spread'), pv = $('pv');
  const c = live.cloneNode(true), n = el('div', { className: 'shot' }, c);
  Object.assign(n.style, { width: $('stage').clientWidth + 'px', height: $('stage').clientHeight + 'px' });
  Object.assign(c.style, { position: 'absolute', left: -pv.scrollLeft + 'px', top: -pv.scrollTop + 'px', width: pv.scrollWidth + 'px', height: pv.scrollHeight + 'px' });
  const from = live.querySelectorAll('canvas');
  c.querySelectorAll('canvas').forEach((k, i) => copy(from[i], k));
  return n;
}
function flipStart() { // sayfa değişmeden önce: eski görüntüyü al
  flying?.finish();
  if (cfg.turn !== 'book') return null;
  return { a: shot(), b: two ? shot() : null, B, two, cover: coverOn };
}
function flipRun(o, d, hold) { // hold: parmakla sürükleniyor, ilerlemeyi seek verir
  if (!o) return null;
  const st = $('stage'), full = { x: 0, y: 0, w: st.clientWidth, h: st.clientHeight }, r = B && o.B ? { x: Math.min(B.x, o.B.x), y: Math.min(B.y, o.B.y) } : full;
  if (B && o.B) { r.w = Math.max(B.x + B.w, o.B.x + o.B.w) - r.x; r.h = Math.max(B.y + B.h, o.B.y + o.B.h) - r.y; }
  const half = (x, w, node, cls = '') => {
    node.style.left = -x + 'px'; node.style.top = -r.y + 'px';
    const g = el('b', { className: 'gut' + (o.two && two ? ' two' : '') });
    if (o.two && two) Object.assign(g.style, { left: r.x - x + 'px', width: r.w + 'px', right: 'auto' });
    const h = el('div', { className: 'half ' + cls }, node, g, el('div', { className: 'dim' }));
    Object.assign(h.style, { left: x + 'px', top: r.y + 'px', width: w + 'px', height: r.h + 'px' });
    return h;
  };
  const inLeaf = h => { Object.assign(h.style, { left: 0, top: 0, width: '100%', height: '100%' }); return h; };
  const leaf = el('div', { className: 'leaf' }), box = $('flip');
  let frames, origin, dims, moves;
  if (o.two && two) {
    const m = r.x + r.w / 2, w = r.w / 2, lx = r.x, turnX = d > 0 ? m : lx, stayX = d > 0 ? lx : m;
    const front = inLeaf(half(turnX, w, o.a)), back = inLeaf(half(stayX, w, shot(), 'back'));
    leaf.append(front, back);
    Object.assign(leaf.style, { left: turnX + 'px', top: r.y + 'px', width: w + 'px', height: r.h + 'px' });
    const stay = half(stayX, w, o.b);
    if (o.cover) stay.style.visibility = 'hidden';
    if (coverOn) back.style.background = 'none';
    box.replaceChildren(stay, leaf);
    origin = d > 0 ? '0 50%' : '100% 50%';
    frames = [{ transform: 'rotateY(0deg)' }, { transform: `rotateY(${d > 0 ? -180 : 180}deg)` }];
    dims = [[front.lastChild, [0, .38, .38]], [back.lastChild, [.38, .38, 0]]];
    leaf.style.transformOrigin = origin;
    moves = [[leaf, frames], ...dims.map(([e, v]) => [e, v.map(opacity => ({ opacity }))])];
  } else {
    // Tek yaprak: sayfa sağdan sola kıvrılarak kalkar; geri giderken aynı yoldan yerine yatar
    // Bütün hareketler yalnız kaydırma: ekran kartı yapar, telefonda sayfa yeniden boyanmaz
    const w = r.w, top = d > 0 ? o.a : shot(), pane = (...k) => el('div', { className: 'pane' }, ...k);
    const rev = pane(), curl = el('div', { className: 'curl' }), cast = el('div', { className: 'cast' }), castL = el('div', { className: 'cast l' });
    if (!lite) { // kâğıdın arkasından hafifçe belli olan yazı
      const back = top.cloneNode(true), q = top.querySelectorAll('canvas');
      back.querySelectorAll('canvas').forEach((k, i) => q[i].width && k.getContext('2d').drawImage(q[i], 0, 0));
      rev.append(el('div', { className: 'rev' }, inLeaf(half(r.x, w, back))));
    } else rev.append(el('div', { className: 'rev' }));
    rev.append(curl);
    const page = pane(inLeaf(half(r.x, w, top))), front = pane(page), flap = pane(rev), fold = el('div', { className: 'fold' }, cast, front, castL, flap);
    Object.assign(fold.style, { left: r.x + 'px', top: r.y + 'px', width: w + 'px', height: r.h + 'px' });
    castL.style.left = '-34px';
    box.replaceChildren(...(d > 0 ? [fold] : [half(r.x, w, o.a), fold]));
    // f: kat yerinin soldan uzaklığı, w -> 0
    const at = (e, g) => [e, (d > 0 ? [w, 0] : [0, w]).map(f => ({ transform: `translateX(${g(f)}px)` }))];
    moves = [at(front, f => f - w), at(page, f => w - f), at(flap, f => f - w), at(rev, f => f), at(curl, f => -f), at(cast, f => f), at(castL, f => 2 * f - w)];
  }
  box.hidden = false;
  const t = { duration: o.two && two ? 760 : lite ? 520 : 620, easing: hold ? 'linear' : 'cubic-bezier(.45,.05,.35,1)', fill: 'both' };
  const an = moves.map(([e, k]) => e.animate(k, t));
  if (hold) an.forEach(a => a.pause());
  let end;
  const h = flying = {
    done: new Promise(r => end = r),
    seek: p => an.forEach(a => a.currentTime = clamp(p, 0, .97) * t.duration),
    play: (back, after) => { h.after = after; an.forEach(a => { a.playbackRate = back ? -1 : 1; a.play(); }); },
    finish: () => { an.forEach(a => { try { a.finish(); } catch { /* bitti */ } }); close(); },
  };
  const close = async () => { if (h.over) return; h.over = true; await h.after?.(); if (flying === h) { flying = null; box.hidden = true; box.replaceChildren(); } end(); };
  an[0].onfinish = close;
  if (!hold) setTimeout(() => h.over || h.finish(), t.duration + 500); // pencere arka plandayken takılı kalmasın
  return h;
}

// --- Metin görünümü
let T = {};
function measure() {
  coverOn = false;
  const vw = $('stage').clientWidth, sh = $('stage').clientHeight, fr = true, sm = vw < 700;
  const px = (sm ? [10, 18, 32] : [30, 46, 64])[cfg.pad], [ty, pt, pb, m] = sm ? [9, 24, 16, 14] : [14, 34, 30, 30], vh = sh - ty - pt - pb - 4, pad = px + m;
  const cols = cfg.pages === 'one' || vw < 700 ? 1 : cfg.pages === 'two' || (vw >= 1000 && vw > sh * 1.15) ? 2 : 1, gap = cols === 2 ? 2 * px : 56, max = cfg.fs * [38, 33, 28][cfg.pad];
  const W = Math.floor(Math.min(vw - 2 * pad, cols * max + (cols - 1) * gap)), lh = cfg.fs * cfg.lh;
  const H = Math.floor(Math.max(3, Math.floor(vh / lh)) * lh);
  T = { W, H, cols, gap, step: W + gap };
  const f = $('flow'), c = $('clip');
  const x = Math.round((vw - W) / 2), y = ty + pt;
  Object.assign(c.style, { width: W + 'px', height: H + 'px', left: x + 'px', top: y + 'px' });
  setBook({ x: x - px, y: ty, w: W + 2 * px, h: H + pt + pb }, cols === 2);
  f.style.columnWidth = Math.floor((W - (cols - 1) * gap) / cols) + 'px';
  f.style.columnCount = cols;
  f.style.columnGap = gap + 'px';
  const st = $('rd').style;
  st.setProperty('--fs', cfg.fs + 'px'); st.setProperty('--lh', cfg.lh); st.setProperty('--ch', H + 'px');
  st.setProperty('--rf', { Literata: 'Literata, Georgia, serif', Atkinson: '"Atkinson Hyperlegible", Verdana, sans-serif', Figtree: 'Figtree, system-ui, sans-serif' }[cfg.font]);
  f.classList.toggle('j', cfg.just);
}
let textJob = 0;
async function fill(c) {
  const job = ++textJob, ps = await paras(c);
  if (job !== textJob || !R.book) return false;
  measure();
  let prev = null;
  $('flow').replaceChildren(...ps.map((q, k) => {
    let e;
    if (q.k === 'fig') { e = el('figure'); drawFig(e, q.p); }
    else e = el(q.k === 'h' ? 'h2' : 'p', { textContent: q.t, className: [q.c && 'c', q.k === 'n' && 'n', q.gap && 'g', (!prev || prev.k !== 'p') && 'f'].filter(Boolean).join(' ') });
    if (q.k !== 'n') prev = q;
    e.q = q;
    return e;
  }));
  if (!ps.length) $('flow').append(el('p', { textContent: '(Bu sayfalar boş)', className: 'c' }));
  R.ci = c;
  await document.fonts?.load?.(`${cfg.fs}px ${cfg.font === 'Atkinson' ? '"Atkinson Hyperlegible"' : cfg.font}`).catch(() => {});
  if (job !== textJob) return false;
  count();
  hilite();
  N.paint();
  if (c + 1 < R.chunks.length) setTimeout(() => R.book && paras(c + 1).catch(() => {}), 400);
  for (const k of R.cache.keys()) if (R.cache.size > 60 && Math.abs(k - c) > 10) R.cache.delete(k);
  return true;
}
const count = () => R.n = Math.max(1, Math.ceil(($('flow').scrollWidth + T.gap - 4) / T.step));
async function drawFig(box, p) {
  const c = await sheet(p, { w: T.W / T.cols, h: T.H }).catch(() => null);
  if (c && box.isConnected) box.append(c);
}
function textAt(e, o) {
  const n = e.firstChild;
  if (n?.nodeType !== 3) return e.getBoundingClientRect();
  const r = document.createRange();
  o = clamp(o, 0, n.length - 1);
  r.setStart(n, o); r.setEnd(n, o + 1);
  return r.getClientRects()[0] || e.getBoundingClientRect();
}
function locate(a) { // yer -> öğe ve harf
  let best = null;
  for (const e of $('flow').children) {
    const q = e.q;
    if (!q) continue;
    if (q.p === a.p && q.i === a.i) return [e, a.o];
    const j = q.joins?.find(j => j.p === a.p && j.i === a.i);
    if (j) return [e, j.o + (a.o || 0)];
    if (!best && (q.p >= a.p || q.joins?.some(j => j.p === a.p))) best = [e, 0];
  }
  return best || [$('flow').lastElementChild, 0];
}
function turn(k, anim) {
  R.k = clamp(k, 0, R.n - 1);
  $('roll').classList.toggle('mv', !!anim);
  $('roll').style.transform = `translateX(${-R.k * T.step}px)`;
}
async function goText(a) {
  const c = chunkOf(a.p);
  if (R.ci !== c && !await fill(c)) return;
  const [e, o] = locate(a);
  const x = textAt(e, o).left - $('flow').getBoundingClientRect().left;
  turn(Math.floor((x + 2) / T.step));
  R.a = { ...a };
  N.paint();
  status();
}
// Ekrandaki ilk harfin yeri. Dönüşüm animasyonundan bağımsız: akış koordinatında arar.
function anchor() {
  const L = $('flow').getBoundingClientRect().left, min = R.k * T.step - 2;
  let prev = null;
  for (const e of $('flow').children) {
    if (!e.q) continue;
    const rs = e.getClientRects(), end = rs[rs.length - 1];
    if (!end || end.left - L < min) { prev = e; continue; }
    let o = 0;
    if (rs[0].left - L < min && e.firstChild?.nodeType === 3) {
      let lo = 0, hi = e.firstChild.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (textAt(e, m).left - L < min) lo = m + 1; else hi = m; }
      o = lo;
    }
    return { p: e.q.p, i: e.q.i, o };
  }
  return prev ? { p: prev.q.p, i: prev.q.i, o: 0 } : { p: R.chunks[R.ci][0], i: 0, o: 0 };
}
function realPage(a) { // paragraf sonraki sayfaya taştıysa asıl sayfa
  if (R.mode !== 'text') return a.p;
  const [e, o] = locate(a);
  return e?.q?.joins?.findLast(j => j.o <= o)?.p ?? e?.q?.p ?? a.p;
}

// --- Sayfa görünümü
const crops = new Map(), sheets = new Map();
let Z = {};
function cropOf(p, exact) { // boş kenarları bul; boş sayfada null
  if (!crops.has(p)) crops.set(p, (async () => {
    const page = await R.doc.getPage(p + 1), v = page.getViewport({ scale: 1 }), s = 220 / Math.max(v.width, v.height);
    const vp = page.getViewport({ scale: s }), c = el('canvas', { width: Math.ceil(vp.width), height: Math.ceil(vp.height) });
    const g = c.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: g, viewport: vp }).promise;
    const { data: d, width: w, height: h } = g.getImageData(0, 0, c.width, c.height);
    const bg = [0, 1, 2].map(k => d[(w * 3 + 3) * 4 + k]);
    let x0 = w, y0 = h, x1 = -1, y1 = -1, pale = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, hi = Math.max(d[i], d[i + 1], d[i + 2]);
      if (hi > 205 && hi - Math.min(d[i], d[i + 1], d[i + 2]) < 40) pale++;
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 60) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    return { W: v.width, H: v.height, art: p === 0 && pale / (w * h) < .82, box: x1 < 0 ? null : [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h] };
  })().catch(() => ({ W: 600, H: 800, box: [0, 0, 1, 1] })));
  return crops.get(p).then(c => exact ? c.box : c);
}
async function boxOf(p) { // komşu sayfalarla ortak kırpma: sayfa çevirince yazı zıplamasın
  const me = await cropOf(p);
  if (!cfg.crop || me.art) return { ...me, b: [0, 0, 1, 1] };
  const b = me.box ? [...me.box] : [.1, .1, .9, .9];
  for (const q of [p - 2, p + 2]) if (q > 0 && q < R.doc.numPages) {
    const o = await cropOf(q);
    if (o.box && Math.abs(o.W - me.W) < 2 && Math.abs(o.H - me.H) < 2) for (let k = 0; k < 4; k++) b[k] = k < 2 ? Math.min(b[k], o.box[k]) : Math.max(b[k], o.box[k]);
  }
  const m = .018;
  return { ...me, b: [Math.max(0, b[0] - m), Math.max(0, b[1] - m), Math.min(1, b[2] + m), Math.min(1, b[3] + m)] };
}
// Sayfayı verilen kutuya sığan tuvale çizer. scale verilirse onu kullanır.
async function sheet(p, { w, h, scale }) {
  const { W, H, b, art } = await boxOf(p);
  const cw = (b[2] - b[0]) * W, ch = (b[3] - b[1]) * H;
  scale ||= Math.min(w / cw, h / ch);
  const key = [p, scale.toFixed(3), cfg.crop].join();
  if (!sheets.has(key)) {
    const run = (async () => {
      const page = await R.doc.getPage(p + 1);
      const dpr = Math.min(devicePixelRatio || 1, lite ? 2.5 : 3, Math.sqrt(14e6 / (cw * ch * scale * scale)));
      const c = el('canvas', { className: art ? 'own' : '', width: Math.round(cw * scale * dpr), height: Math.round(ch * scale * dpr) });
      c.style.width = cw * scale + 'px'; c.style.height = ch * scale + 'px';
      c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Sayfa ${p + 1}`);
      const vp = page.getViewport({ scale: scale * dpr, offsetX: -b[0] * W * scale * dpr, offsetY: -b[1] * H * scale * dpr });
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      c.geo = { p, W, H, b, art };
      return c;
    })();
    sheets.set(key, run);
    run.catch(() => sheets.delete(key));
    while (sheets.size > 8) sheets.delete(sheets.keys().next().value);
  }
  return sheets.get(key);
}
const pg = c => { // sayfa ve üstündeki çizim katmanı
  const g = c.geo, s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), e = el('div', { className: 'pg' }, c, s);
  s.setAttribute('viewBox', [g.b[0] * g.W, g.b[1] * g.H, (g.b[2] - g.b[0]) * g.W, (g.b[3] - g.b[1]) * g.H].join(' ')); s.setAttribute('preserveAspectRatio', 'none');
  e.style.width = c.style.width; e.style.height = c.style.height; e.geo = g;
  return e;
};
function plan(p) {
  const vw = $('pv').clientWidth, vh = $('pv').clientHeight;
  const wide = cfg.fit === 'wide' || (cfg.fit === 'auto' && lite && vh < 430), LEAF = vw < 700 ? 10 : 26; // LEAF: yaprağın kenar payı
  const two = cfg.pages === 'two' || (cfg.pages === 'auto' && !wide && vw > vh * 1.2 && vw > 900);
  const s = two ? (p === 0 ? [0] : [p - (p + 1) % 2, p + 1 - (p + 1) % 2]) : [p];
  const side = matchMedia('(hover:hover) and (min-width:760px)').matches ? 120 : vw < 700 ? 26 : 52;
  return { vw: vw - side - (two ? 4 : 2) * LEAF, vh: vh - 20 - 2 * LEAF, wide, two, LEAF, pages: s.filter(q => q < R.doc.numPages) };
}
async function layPage(z) {
  const w = z.two ? z.vw / 2 : z.vw;
  if (cfg.zoom === 1) return Promise.all(z.pages.map(q => sheet(q, { w, h: z.wide ? 1e6 : z.vh })));
  const { W, H, b } = await boxOf(z.pages[0]);
  const fit = Math.min(w / ((b[2] - b[0]) * W), z.wide ? 1e6 : z.vh / ((b[3] - b[1]) * H));
  return Promise.all(z.pages.map(q => sheet(q, { scale: fit * cfg.zoom })));
}
let pageJob = 0;
async function goPage(p, bottom, keep) {
  const job = ++pageJob, z = plan(clamp(p, 0, R.doc.numPages - 1));
  const cs = await layPage(z);
  if (job !== pageJob || !R.book || R.mode !== 'page') return;
  const pv = $('pv'), fx = keep && (pv.scrollLeft + pv.clientWidth / 2) / pv.scrollWidth, fy = keep && (pv.scrollTop + pv.clientHeight / 2) / pv.scrollHeight;
  Z = z;
  const L = cs[0].geo.art ? 0 : z.LEAF, w = Math.max(...cs.map(c => parseFloat(c.style.width))) + 2 * L, h = Math.max(...cs.map(c => parseFloat(c.style.height))) + 2 * L;
  const leaves = cs.map(c => { const l = el('div', { className: 'leafp' }, pg(c)); l.style.width = w + 'px'; l.style.height = h + 'px'; return l; });
  if (z.two && leaves.length < 2) { const e = el('div', { className: 'leafp' }); e.style.width = w + 'px'; e.style.height = h + 'px'; z.pages[0] === 0 ? leaves.unshift(e) : leaves.push(e); }
  const W = w * leaves.length;
  coverOn = z.two && z.pages[0] === 0;
  // Ekrandan büyük kitap (yakınlaştırma, genişliğe sığdırma) çerçevesiyle birlikte kaydırılır
  z.bigx = W > pv.clientWidth - 20; z.big = z.bigx || h > pv.clientHeight - 14;
  $('rd').classList.toggle('big', z.big); $('rd').classList.toggle('bigx', z.bigx);
  $('spread').replaceChildren(...leaves);
  const place = { x: leaves[0].offsetLeft, y: leaves[0].offsetTop, w: W, h };
  setBook(place, z.two);
  N.paint();
  if (keep) { pv.scrollLeft = fx * pv.scrollWidth - pv.clientWidth / 2; pv.scrollTop = fy * pv.scrollHeight - pv.clientHeight / 2; }
  else { pv.scrollTop = bottom ? pv.scrollHeight : 0; pv.scrollLeft = (pv.scrollWidth - pv.clientWidth) / 2; }
  B = { ...place, x: place.x - pv.scrollLeft, y: place.y - pv.scrollTop }; Z.at = place;
  if (!z.pages.includes(R.a.p)) R.a = { p: z.pages[0], i: 0, o: 0 };
  status();
  $('fit').hidden = cfg.zoom === 1 && cfg.fit !== 'wide';
  const nx = z.pages.at(-1) + 1;
  if (nx < R.doc.numPages) setTimeout(() => job === pageJob && R.doc && layPage(plan(nx)).catch(() => {}), cfg.turn === 'book' ? 700 : 150);
}

$('pv').addEventListener('scroll', () => {
  if (!Z.at || !B || R.mode !== 'page') return;
  B = { ...Z.at, x: Z.at.x - $('pv').scrollLeft, y: Z.at.y - $('pv').scrollTop };
  ribbon();
}, { passive: true });

// --- Gezinme
let moving = false;
async function step(d, hold) {
  if (moving || !R.doc) return;
  moving = true;
  let h = null;
  const was = { a: R.a, ci: R.ci, k: R.k };
  try {
    $('rd').classList.add('quiet'); N.close();
    if (R.mode === 'text') {
      if (R.k + d >= 0 && R.k + d < R.n) { const o = flipStart(); turn(R.k + d, cfg.turn === 'slide'); R.a = anchor(); h = flipRun(o, d, hold); }
      else {
        const c = R.ci + d;
        if (c < 0) return;
        if (c >= R.chunks.length) return toast('Kitabın sonuna geldin.');
        const o = flipStart();
        if (!await fill(c)) return;
        turn(d > 0 ? 0 : R.n - 1);
        R.a = anchor();
        h = flipRun(o, d, hold);
      }
      status(); if (!hold) later();
    } else {
      const pv = $('pv'), room = Z.big ? pv.scrollHeight - pv.clientHeight : 0;
      if (d > 0 ? pv.scrollTop < room - 6 : pv.scrollTop > 6) return pv.scrollBy({ top: d * pv.clientHeight * .88, behavior: 'smooth' });
      const p = d > 0 ? Z.pages.at(-1) + 1 : Z.pages[0] - 1;
      if (p < 0) return;
      if (p >= R.doc.numPages) return toast('Kitabın sonuna geldin.');
      const o = flipStart();
      R.a = { p, i: 0, o: 0 };
      await goPage(p, d < 0);
      h = flipRun(o, d, hold);
      if (!hold) later();
    }
    if (h && hold) h.undo = async () => { R.a = was.a; if (R.mode === 'page') await goPage(was.a.p); else if (R.ci === was.ci) { turn(was.k); status(); } else await goText(was.a); };
    return h;
  } finally { moving = false; }
}
async function jump(a, remember = true) {
  if (remember) { R.hist = { ...R.a }; $('undo').hidden = false; }
  R.a = { p: a.p, i: a.i || 0, o: a.o || 0 };
  if (R.mode === 'text') await goText(R.a); else await goPage(a.p);
  later();
}
function status() {
  const N = R.doc.numPages, p = realPage(R.a);
  const end = R.mode === 'text' ? R.ci === R.chunks.length - 1 && R.k === R.n - 1 : Z.pages?.at(-1) === N - 1;
  R.f = end ? 1 : p / N;
  const pages = R.mode === 'page' && Z.pages?.length === 2 ? `${Z.pages[0] + 1}-${Z.pages[1] + 1}` : p + 1;
  $('where').textContent = chapter(p) || R.book.title;
  $('pct').textContent = `${pages} / ${N}  ·  %${Math.round(R.f * 100)}`;
  $('pos').value = p;
  thick();
  $('posl').textContent = `Sayfa ${pages} / ${N}`;
  ribbon();
}
function ribbon() { // ayraç: işaretli sayfanın üstünden sarkan kurdele
  const on = !!markHere(), r = $('ribbon');
  $('mark').setAttribute('aria-pressed', on);
  r.hidden = !on;
  r.style.left = (B ? B.x + B.w - (innerWidth < 700 ? 14 : 28) : innerWidth - 24) + 'px'; r.style.top = (B ? B.y : 0) + 'px';
}
let saveT;
const later = () => { clearTimeout(saveT); saveT = setTimeout(savePos, 1500); };
function savePos() {
  clearTimeout(saveT);
  const b = R.book;
  if (!b || !R.doc || !$('load').hidden) return;
  const o = b.pos;
  if (o && o.p === R.a.p && o.i === R.a.i && o.o === R.a.o && o.f === R.f) return;
  S.patch(b.id, { pos: { ...R.a, f: R.f, at: Date.now() } });
}
function onMoved(b) { // başka cihazdan daha yeni yer geldi
  if (R.book?.id !== b.id || !R.doc) return;
  if (Math.abs(b.pos.p - realPage(R.a)) < 1) return;
  toast(`Diğer cihazında ${b.pos.p + 1}. sayfadasın.`, 'Oraya git', () => R.book?.id === b.id && jump(b.pos));
}

// --- Yer imleri
const liveMarks = () => Object.entries(R.book.marks || {}).filter(([, m]) => m).sort((a, b) => a[1].p - b[1].p || a[1].i - b[1].i || a[1].o - b[1].o);
function markHere() {
  if (R.mode === 'page') return liveMarks().find(([, m]) => Z.pages?.includes(m.p));
  const L = $('flow').getBoundingClientRect().left;
  return liveMarks().find(([, m]) => {
    if (chunkOf(m.p) !== R.ci) return false;
    const [e, o] = locate(m);
    return Math.floor((textAt(e, o).left - L + 2) / T.step) === R.k;
  });
}
async function toggleMark() {
  const m = markHere();
  if (m) S.patch(R.book.id, { marks: { [m[0]]: null } });
  else {
    let t = '';
    if (R.mode === 'text') { const [e, o] = locate(R.a); t = (e.q?.t || '').slice(o, o + 90); }
    else t = (await R.ex.clean(R.a.p)).paras.find(q => q.k === 'p')?.t.slice(0, 90) || '';
    S.patch(R.book.id, { marks: { ['m' + Date.now().toString(36)]: { ...R.a, t, at: Date.now() } } });
  }
  status();
}

// ---------- Kalemler ve notlar
const N = notes({ R, $, el, S, cfg, saveCfg, textAt, paras, chunkOf, toast, ask, step: d => step(d), T: () => T,
  openMark: async m => {
    if (m.k === 'ink' && m.m !== R.mode && !(m.m === 'text' && R.ex.scan)) { R.mode = m.m; R.a = { p: m.p, i: m.i, o: m.o }; await show(); if (innerWidth < 900) closeSide(); return later(); }
    pick(R.mode === 'page' ? { p: m.s?.[0]?.p ?? m.p } : m);
  } });
$('pen').onclick = () => N.toggle();

// ---------- Yan panel
function side(title, low) {
  $('side').hidden = false; $('side').classList.toggle('low', !!low);
  $('st').textContent = title; $('sb').replaceChildren(); $('sb').scrollTop = 0;
  return $('sb');
}
const closeSide = () => { $('side').hidden = true; findJob++; };
const pick = a => { if (innerWidth < 900) { closeSide(); $('rd').classList.add('quiet'); } jump(a); };

async function panelToc() {
  const sb = side('İçindekiler ve notlar');
  const marks = el('div'), toc = el('div'), notesBox = el('div'), drawNotes = () => notesBox.replaceChildren(...N.list(drawNotes));
  drawNotes();
  const drawMarks = () => marks.replaceChildren(...(liveMarks().length ? liveMarks().map(([k, m]) => el('div', { className: 'mk' },
    el('button', { className: 'row', onclick: () => pick(m) }, el('span', { textContent: m.t || 'Ayraç' }), el('small', { textContent: m.p + 1 })),
    el('button', { className: 'ic', ariaLabel: 'Ayracı sil', onclick: () => { S.patch(R.book.id, { marks: { [k]: null } }); drawMarks(); status(); } }, ico('M6 6l12 12M18 6L6 18'))))
    : [el('p', { className: 'hint', textContent: 'Üstteki ayraç düğmesine dokununca bulunduğun yer buraya eklenir.' })]));
  drawMarks();
  sb.append(el('h3', { textContent: 'Ayraçlar' }), marks, el('h3', { textContent: 'Çizdiklerin ve notların' }), notesBox, el('h3', { textContent: 'İçindekiler' }), toc);
  let list = R.toc;
  if (!list.length && !R.ex.scan) {
    const h = el('p', { className: 'hint', textContent: 'Bölüm başlıkları aranıyor…' }), job = R.job;
    toc.append(h);
    list = [];
    for (let c = 0; c < R.chunks.length && list.length < 200; c++) {
      const ps = await paras(c);
      if (job !== R.job || !h.isConnected) return;
      for (const q of ps) if (q.k === 'h' && q.t.length < 90 && /\p{L}|\d/u.test(q.t)) list.push({ t: q.t, p: q.p, i: q.i, d: 0 });
      h.textContent = `Bölüm başlıkları aranıyor… %${Math.round((c + 1) / R.chunks.length * 100)}`;
    }
  }
  const p = realPage(R.a), cur = list.findLast(t => t.p <= p);
  toc.replaceChildren(...(list.length ? list.map(t => {
    const s = el('span', { textContent: t.t }); s.style.paddingLeft = t.d * 16 + 'px';
    const b = el('button', { className: 'row', onclick: () => pick(t) }, s, el('small', { textContent: t.p + 1 }));
    if (t === cur) b.setAttribute('aria-current', 'true');
    return b;
  }) : [el('p', { className: 'hint', textContent: 'Bu PDF\'in içindekiler listesi yok.' })]));
}

let findJob = 0;
function panelFind() {
  const sb = side('Kitapta ara');
  if (R.ex.scan) return sb.append(el('p', { className: 'hint', textContent: 'Bu kitap taranmış resimlerden oluşuyor, içinde yazı aranamıyor.' }));
  const q = el('input', { type: 'search', id: 'q', placeholder: 'Kelime veya cümle', value: R.hit || '' });
  q.style.width = '100%';
  const info = el('p', { className: 'hint' }), res = el('div');
  sb.append(q, info, res);
  let t;
  q.oninput = () => { clearTimeout(t); t = setTimeout(run, 350); };
  async function run() {
    const job = ++findJob, s = fold(q.value.trim()), raw = q.value.trim();
    res.replaceChildren(); info.textContent = '';
    R.hit = raw; hilite();
    if (s.length < 2) return;
    let n = 0;
    for (let c = 0; c < R.chunks.length && n < 300; c++) {
      const ps = await paras(c).catch(() => []);
      if (job !== findJob || !R.book) return;
      for (const x of ps) {
        const f = fold(x.t);
        for (let o = f.indexOf(s); o >= 0 && n < 300; o = f.indexOf(s, o + s.length)) {
          n++;
          const j = x.joins.findLast(j => j.o <= o), a0 = Math.max(0, o - 40);
          res.append(el('button', { className: 'row', onclick: () => pick(R.mode === 'text' ? { p: x.p, i: x.i, o } : { p: j?.p ?? x.p }) },
            el('span', {}, (a0 ? '…' : '') + x.t.slice(a0, o), el('mark', { textContent: x.t.slice(o, o + s.length) }), x.t.slice(o + s.length, o + s.length + 60) + '…'),
            el('small', { textContent: (j?.p ?? x.p) + 1 })));
        }
      }
      info.textContent = `${n} sonuç, kitabın %${Math.round((c + 1) / R.chunks.length * 100)}'i tarandı`;
    }
    info.textContent = n >= 300 ? 'İlk 300 sonuç gösteriliyor.' : n ? `${n} sonuç` : 'Sonuç bulunamadı.';
  }
  q.focus();
  if (R.hit) run();
}
function hilite() {
  if (!window.Highlight || !CSS.highlights) return;
  CSS.highlights.delete('ara');
  const s = fold(R.hit || '');
  if (s.length < 2) return;
  const rs = [];
  for (const e of $('flow').children) {
    const n = e.firstChild;
    if (n?.nodeType !== 3) continue;
    const f = fold(n.data);
    for (let o = f.indexOf(s); o >= 0; o = f.indexOf(s, o + s.length)) { const r = document.createRange(); r.setStart(n, o); r.setEnd(n, Math.min(n.length, o + s.length)); rs.push(r); }
  }
  if (rs.length) CSS.highlights.set('ara', new Highlight(...rs));
}

function look() {
  $('rd').dataset.t = cfg.theme;
  // Göz koruma: mavi ve biraz yeşil ışığı kısar. Otomatikte gündüz hafif, 17.30'dan sonra yavaş yavaş güçlenir, sabah azalır.
  const n = new Date(), h = n.getHours() + n.getMinutes() / 60, eve = h < 6 ? 1 : h < 7.5 ? (7.5 - h) / 1.5 : clamp((h - 17.5) / 3, 0, 1);
  const k = cfg.care / 100 * (cfg.warm === 'on' ? 1 : cfg.warm === 'auto' ? .12 + .88 * eve : 0), l = cfg.light / 100;
  $('warm').hidden = k === 0 && l === 1;
  $('warm').style.background = `rgb(${[255, 255 - 62 * k, 255 - 190 * k].map(v => Math.round(v * l)).join()})`;
}
setInterval(look, 120000);
look();
async function relay() { // görünüm değişti: aynı yerde kal
  if (!R.doc) return;
  if (R.mode === 'text') {
    measure(); count(); await goText(R.a);
    if ($('flow').querySelector('figure')) for (const f of $('flow').querySelectorAll('figure')) { f.replaceChildren(); drawFig(f, f.q.p); }
  } else await goPage(R.a.p);
}
function panelLook() {
  const sb = side('Görünüm', true);
  const seg = (name, opts, val, fn, off) => {
    const box = el('div', { className: 'seg', role: 'group', ariaLabel: name });
    for (const [v, l] of opts) {
      const b = el('button', { textContent: l, disabled: !!off?.includes(v), onclick: () => { [...box.children].forEach(x => x.setAttribute('aria-pressed', x === b)); fn(v); } });
      b.setAttribute('aria-pressed', v === val);
      box.append(b);
    }
    return el('div', { className: 'set' }, el('b', { textContent: name }), box);
  };
  const set = k => v => { cfg[k] = v; saveCfg(); look(); relay(); };
  const range = (name, k, min, max, st, fmt, now) => {
    const out = el('span', { textContent: fmt(cfg[k]) }), i = el('input', { type: 'range', id: 's' + k, min, max, step: st, value: cfg[k] });
    let t;
    i.oninput = () => { cfg[k] = +i.value; out.textContent = fmt(cfg[k]); now?.(); clearTimeout(t); t = setTimeout(() => { saveCfg(); if (!now) relay(); }, 90); };
    return el('div', { className: 'set' }, el('label', { htmlFor: 's' + k }, name, out), i);
  };
  sb.append(seg('Okuma biçimi', [['text', 'Ekrana uygun metin'], ['page', 'Özgün sayfa']], R.mode, async v => {
    if (R.mode === 'text') R.a.p === realPage(R.a) || (R.a = { p: realPage(R.a), i: 0, o: 0 });
    R.mode = cfg.mode = v; saveCfg(); await show(); later(); panelLook();
  }, R.ex.scan ? ['text'] : []));
  if (R.ex.scan) sb.append(el('p', { className: 'hint', textContent: 'Taranmış kitaplarda yazı yeniden dizilemiyor.' }));
  sb.append(seg('Zemin', [['kagit', 'Kâğıt'], ['sari', 'Sarı'], ['beyaz', 'Beyaz'], ['gri', 'Gri'], ['gece', 'Gece']], cfg.theme, v => { cfg.theme = v; saveCfg(); look(); }),
    range('Parlaklık', 'light', 40, 100, 5, v => '%' + v, look),
    seg('Mavi ışığı azalt', [['off', 'Kapalı'], ['auto', 'Saate göre'], ['on', 'Hep açık']], cfg.warm, v => { cfg.warm = v; saveCfg(); look(); }),
    range('Azaltma gücü', 'care', 10, 100, 5, v => '%' + v, look),
    seg('Sayfa çevirme', [['book', 'Kitap gibi'], ['slide', 'Hızlı']], cfg.turn, v => { cfg.turn = v; saveCfg(); }));
  if (R.ex.ocr && R.mode === 'text') sb.append(seg('Tarama hataları', [[true, 'Düzelt'], [false, 'Olduğu gibi']], cfg.mend, v => { cfg.mend = R.ex.mend = v; saveCfg(); R.cache.clear(); show(); }));
  if (navigator.wakeLock) sb.append(seg('Okurken ekran', [[true, 'Açık kalsın'], [false, 'Kendi kapansın']], cfg.awake, v => { cfg.awake = v; saveCfg(); keepAwake(); }));
  sb.append(seg('Sayfa düzeni', [['auto', 'Otomatik'], ['one', 'Tek sayfa'], ['two', 'İki sayfa']], cfg.pages, v => { Object.assign(cfg, { pages: v, zoom: 1, fit: 'auto' }); saveCfg(); relay(); panelLook(); }));
  if (R.mode === 'text') sb.append(
    range('Yazı boyutu', 'fs', 14, 38, 1, v => v),
    range('Satır aralığı', 'lh', 1.25, 2.1, .05, v => v.toLocaleString('tr')),
    seg('Yazı tipi', [['Literata', 'Kitap'], ['Figtree', 'Düz'], ['Atkinson', 'Kolay seçilen']], cfg.font, set('font')),
    seg('Kenar boşluğu', [[0, 'Dar'], [1, 'Orta'], [2, 'Geniş']], cfg.pad, set('pad')),
    seg('Satır sonları', [[true, 'İki yana yaslı'], [false, 'Sola yaslı']], cfg.just, set('just')));
  else sb.append(
    seg('Sığdırma', [['auto', 'Otomatik'], ['wide', 'Genişlik'], ['page', 'Tüm sayfa']], cfg.fit, set('fit')),
    range('Yakınlaştırma', 'zoom', 1, 4, .1, v => '%' + Math.round(v * 100)),
    seg('Boş kenarlar', [[true, 'Kırp'], [false, 'Göster']], cfg.crop, set('crop')));
}

// ---------- Olaylar
const bars = () => { if (!$('side').hidden) return closeSide(); $('rd').classList.toggle('quiet'); };
let touch = null, swiped = 0, pinch = null;
$('stage').addEventListener('click', e => {
  if (Date.now() - swiped < 400 || !R.doc) return;
  if (getSelection()?.toString()) return;
  if (N.on) return;
  if (!$('side').hidden) return closeSide();
  if (N.tap(e.clientX, e.clientY)) return;
  if (!$('pop').hidden) return N.close();
  const x = e.clientX / innerWidth;
  if (x < .28) step(-1); else if (x > .72) step(1); else bars();
});
let drag = null; // parmakla çevrilen yaprak
$('stage').addEventListener('touchstart', e => {
  if (N.on) return;
  if (e.touches.length === 2 && R.mode === 'page') {
    const [a, b] = e.touches;
    pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: cfg.zoom, s: 1 };
    touch = null;
  } else if (e.touches.length === 1) touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), l: $('pv').scrollLeft };
}, { passive: true });
$('stage').addEventListener('touchmove', e => {
  if (N.on) return;
  if (!pinch && touch && e.touches.length === 1) {
    const t = e.touches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    if (!drag && Math.abs(dx) > 10 && Math.abs(dx) > 1.5 * Math.abs(dy) && Date.now() - touch.t < 600 && cfg.turn === 'book' && (R.mode === 'text' || !Z.bigx) && !getSelection()?.toString()) {
      const g = drag = { d: dx < 0 ? 1 : -1, x: touch.x, p: 0 };
      flying?.finish();
      g.job = step(g.d, true).then(h => { g.h = h; h?.seek(g.p); return h; });
    }
    if (drag) { if (e.cancelable) e.preventDefault(); drag.p = clamp(-dx * drag.d / (innerWidth * (two ? .8 : .85)), 0, 1); drag.v = [drag.last, Date.now(), dx]; drag.last = [Date.now(), dx]; drag.h?.seek(drag.p); }
    return;
  }
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  const [a, b] = e.touches;
  pinch.s = clamp(Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d, 1 / pinch.z, 4 / pinch.z);
  $('spread').style.transform = `scale(${pinch.s})`;
}, { passive: false });
$('stage').addEventListener('touchend', e => {
  if (pinch) {
    if (e.touches.length) return;
    cfg.zoom = clamp(pinch.z * pinch.s, 1, 4); if (cfg.zoom < 1.08) cfg.zoom = 1;
    pinch = null; swiped = Date.now(); saveCfg();
    $('spread').style.transform = '';
    return goPage(R.a.p, false, true);
  }
  if (drag) {
    const g = drag, quick = Date.now() - touch.t < 350;
    drag = touch = null; swiped = Date.now();
    g.job.then(h => { if (!h) return later(); if (g.p > .32 || (quick && g.p > .04)) { h.play(false); later(); } else h.play(true, h.undo); });
    return;
  }
  if (!touch) return;
  const t = e.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y, quick = Date.now() - touch.t < 700;
  const panned = R.mode === 'page' && Math.abs($('pv').scrollLeft - touch.l) > 4;
  touch = null;
  if (Math.abs(dx) > 45 && Math.abs(dx) > 1.6 * Math.abs(dy) && quick && !panned && !getSelection()?.toString()) {
    swiped = Date.now();
    if (R.mode === 'page') { const pv = $('pv'); pv.scrollTop = dx < 0 ? pv.scrollHeight : 0; }
    step(dx < 0 ? 1 : -1);
  }
});
$('stage').addEventListener('touchcancel', () => { drag?.job.then(h => h?.play(true, h.undo)); drag = touch = pinch = null; $('spread').style.transform = ''; });
$('clip').addEventListener('scroll', () => { $('clip').scrollLeft = 0; $('clip').scrollTop = 0; });
let wheelT = 0;
$('stage').addEventListener('wheel', e => {
  if (e.ctrlKey && R.mode === 'page') {
    e.preventDefault();
    cfg.zoom = clamp(Math.round(cfg.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12) * 100) / 100, 1, 4);
    saveCfg(); goPage(R.a.p, false, true); return;
  }
  const pv = $('pv'), fits = R.mode === 'text' || !Z.big;
  const quiet = Date.now() - wheelT > 260;
  wheelT = Date.now();
  const edge = e.deltaY > 0 ? pv.scrollTop + pv.clientHeight >= pv.scrollHeight - 2 : pv.scrollTop <= 1; // sayfa sonunda tekerlek sayfayı çevirir
  if ((fits || edge) && quiet && Math.abs(e.deltaY) > 8) step(e.deltaY > 0 ? 1 : -1);
}, { passive: false });
addEventListener('keydown', e => {
  if (!R.doc || $('dlg').open) return;
  if (e.key === 'Escape' && (N.on || !$('pop').hidden)) return N.on ? N.toggle(false) : N.close();
  if (e.key === 'Escape') return $('side').hidden ? bars() : closeSide();
  if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); return panelFind(); }
  if (e.target.matches('input,select,textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' && e.target.matches('button')) return;
  const d = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1, ' ': e.shiftKey ? -1 : 1 }[e.key];
  if (d) { e.preventDefault(); return step(d); }
  if (R.mode === 'text' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) return step(e.key === 'ArrowDown' ? 1 : -1);
  if (R.mode === 'page' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) return $('pv').scrollBy({ top: e.key === 'ArrowDown' ? 80 : -80 });
  if (e.key === 'Home') jump({ p: 0 }); else if (e.key === 'End') jump({ p: R.doc.numPages - 1 });
  else if (e.key === 'b') toggleMark(); else if (e.key === 'k') N.toggle(); else if (e.key === 'f') full();
});
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1);
$('back').onclick = $('lx').onclick = closeBook;
$('mark').onclick = toggleMark;
$('toc').onclick = panelToc; $('find').onclick = panelFind; $('look').onclick = panelLook; $('sx').onclick = closeSide;
$('undo').onclick = () => { const h = R.hist; R.hist = null; $('undo').hidden = true; if (h) jump(h, false); };
$('pos').oninput = () => $('posl').textContent = `Sayfa ${+$('pos').value + 1}${chapter(+$('pos').value) ? ', ' + chapter(+$('pos').value) : ''}`;
$('pos').onchange = () => jump({ p: +$('pos').value });
const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => toast('Tarayıcı tam ekrana izin vermedi.'));
$('full').hidden = !document.fullscreenEnabled; $('full').onclick = full;

$('fit').onclick = () => { cfg.zoom = 1; cfg.fit = 'auto'; saveCfg(); $('fit').hidden = true; relay(); };
$('add').onclick = () => $('file').click();
$('file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
$('filter').oninput = paintLib;
$('sort').onchange = e => { cfg.sort = e.target.value; saveCfg(); paintLib(); };
addEventListener('dragover', e => { e.preventDefault(); if (!R.book) $('drop').hidden = false; });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true; });
addEventListener('drop', e => { e.preventDefault(); $('drop').hidden = true; if (!R.book) addFiles(e.dataTransfer.files); });
addEventListener('hashchange', () => { if (location.hash !== '#oku' && R.book) { pushed = false; closeBook(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) savePos(); });
addEventListener('okur-ciz', paintLib);
addEventListener('pagehide', () => savePos());
let rsT;
new ResizeObserver(() => { clearTimeout(rsT); rsT = setTimeout(relay, 120); }).observe($('stage'));

// Kitap açıkken ekran kapanmaz. 20 dakika hiç dokunulmazsa (uyuyakalma) bırakılır, ilk dokunuşta geri gelir.
const awake = { lock: null, busy: false, last: Date.now() };
async function keepAwake() {
  const want = cfg.awake && !!R.book && !document.hidden && Date.now() - awake.last < 20 * 6e4;
  if (!want) { const l = awake.lock; awake.lock = null; l?.release().catch(() => {}); return; }
  if (awake.lock || awake.busy || !navigator.wakeLock) return;
  awake.busy = true;
  try {
    const l = awake.lock = await navigator.wakeLock.request('screen');
    l.addEventListener('release', () => { if (awake.lock === l) awake.lock = null; });
  } catch { /* pil tasarrufu ya da tarayıcı izin vermedi */ }
  awake.busy = false;
  if (awake.lock && (!cfg.awake || !R.book)) keepAwake();
}
for (const t of ['pointerdown', 'keydown', 'wheel']) addEventListener(t, () => { awake.last = Date.now(); keepAwake(); }, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { awake.last = Date.now(); keepAwake(); });
setInterval(keepAwake, 3e4);

// Kâğıt dokusu bir kez resme çevrilir; yoksa tarayıcı onu her katmanda yeniden hesaplar.
(async () => {
  const u = getComputedStyle($('rd')).getPropertyValue('--tex').match(/url\("(.+)"\)/s)?.[1];
  if (!u || !CSS.supports('background-image', 'image-set(url("a") 2x)')) return;
  const i = new Image(); i.src = u.replace(/\\"/g, '"'); await i.decode();
  const c = el('canvas', { width: 440, height: 440 }); c.getContext('2d').drawImage(i, 0, 0, 440, 440);
  const u2 = URL.createObjectURL(await new Promise(ok => c.toBlob(ok))); // kısa adres: uzun veri adresi her stil hesabını yavaşlatır
  const t = new Image(); t.src = u2; await t.decode(); // adres engellenirse eski doku kalır
  document.head.append(el('style', { textContent: `#rd{--tex:image-set(url("${u2}") 2x)}` }));
})().catch(() => {});

// ---------- Başlat
async function start(d) {
  await S.init(paintLib, onMoved);
  let id = d?.open;
  if (!id && location.hash === '#oku') try { id = localStorage.okurSon; } catch { /* yok */ }
  if (id && S.books.has(id)) openBook(id); else if (location.hash === '#oku') history.replaceState(null, '', '#');
  drawLib();
  if (window.OKUR_PWA) (await import('./kur.js')).default({ addFiles, toast, sync: S.sync, reconnect: S.reconnect });
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => { savePos(); return { open: R.book?.id || null }; });
hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
