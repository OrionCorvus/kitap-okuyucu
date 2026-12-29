// Kalemler, altını çizme, fosforlu, notlar. Yazıya bağlı işaretler hem metin hem özgün sayfa görünümünde çıkar.
export const TOOLS = [['h', 'Fosforlu'], ['u', 'Altını çiz'], ['ink', 'Kalem'], ['n', 'Not'], ['x', 'Silgi']];
const COL = {
  h: [['#ffd23f', 'Sarı'], ['#9bdc6c', 'Yeşil'], ['#7cc4ff', 'Mavi'], ['#ff9dc2', 'Pembe'], ['#ffac5e', 'Turuncu']],
  u: [['#c8321f', 'Kırmızı'], ['#1f5fb8', 'Mavi'], ['#2f7d3a', 'Yeşil'], ['#7b3fa0', 'Mor'], ['#3b3532', 'Kurşun kalem']],
};
COL.ink = [COL.u[4], ...COL.u.slice(0, 4)]; COL.n = COL.h;
const NS = 'http://www.w3.org/2000/svg';
const strip = s => { const t = [], at = []; [...s].reduce((i, c) => { if (!/[\s\-‐\u00ad]/.test(c)) { t.push(c); at.push(i); } return i + c.length; }, 0); return { t: t.join(''), at }; };
const svg = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };

export default function (X) {
  const { R, $, el, S, cfg, textAt, paras, chunkOf, toast, ask } = X;
  const N = { on: false, tool: 'h' };
  const col = { h: COL.h[0][0], u: COL.u[0][0], ink: COL.ink[0][0], n: COL.n[0][0], ...cfg.pens };
  let undo = [], chars = new Map(), owner = null, cur = null;
  const all = () => Object.entries(R.book?.ann || {}).filter(([, m]) => m);
  const nums = s => s.split(',').map(Number);

  // ---------- Kaydet, sil, geri al
  function put(id, m, log = true) {
    if (m && !R.book.ann?.[id] && window.claude && !window.OKUR_PWA && JSON.stringify(R.book.ann || {}).length > 200000) return toast('Bu kitapta çizim alanı doldu. Bazılarını silersen yer açılır.');
    if (log) undo.push([id, R.book.ann?.[id] || null]);
    S.patch(R.book.id, { ann: { [id]: m && { ...m, at: Date.now() } } });
    N.paint(); bar();
  }
  const add = m => { const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); put(id, m); return id; };

  // ---------- Metin görünümü: nokta -> harf, harf -> dikdörtgen
  const els = () => [...$('flow').children].filter(e => e.q && e.firstChild?.nodeType === 3);
  const key = q => q.p + ',' + q.i;
  function charAt(x, y) {
    const t = X.T(), L = $('flow').getBoundingClientRect().left, w = t.step / t.cols, c = Math.floor((x - L) / w), inCol = r => Math.floor((r.left - L + 2) / w) === c;
    let best = null, bd = 1e9;
    for (const e of els()) for (const r of e.getClientRects()) if (inCol(r)) { const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0; if (d < bd) { bd = d; best = e; } }
    if (!best) return null;
    const lh = parseFloat(getComputedStyle(best).lineHeight) / 2; // satır aralığına düşen nokta da satıra ait
    const before = m => { const r = textAt(best, m), k = Math.floor((r.left - L + 2) / w); if (k !== c) return k < c; const mid = (r.top + r.bottom) / 2; return mid + lh <= y || (mid - lh <= y && r.left <= x); };
    let lo = 0, hi = best.firstChild.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (before(m)) lo = m; else hi = m - 1; }
    return { e: best, o: lo };
  }
  const W = /[\p{L}\p{N}’'\-]/u;
  function spans(a, b) { // iki harf arası, sözcüklere tamamlanmış aralıklar
    const E = els();
    let i = E.indexOf(a.e), j = E.indexOf(b.e), s = a.o, t = b.o;
    if (i > j || (i === j && s > t)) [i, j, s, t] = [j, i, t, s];
    const A = E[i].firstChild.data, B = E[j].firstChild.data;
    while (s > 0 && W.test(A[s - 1]) && W.test(A[s])) s--;
    while (t < B.length - 1 && W.test(B[t + 1]) && W.test(B[t])) t++;
    while (/\s/.test(A[s] || '') && (i < j ? s < A.length - 1 : s < t)) s++;
    while (/\s/.test(B[t] || '') && (i < j ? t > 0 : t > s)) t--;
    return E.slice(i, j + 1).map((e, k) => ({ q: e.q, o: k ? 0 : s, e: k === j - i ? t + 1 : e.q.t.length }));
  }
  const rectsOf = (e, o, end) => { const r = document.createRange(), n = e.firstChild; r.setStart(n, Math.min(o, n.length)); r.setEnd(n, Math.min(end, n.length)); return [...r.getClientRects()].filter(q => q.width > 1); };

  // Aralıkları kaydedilecek biçime çevirir: r = paragraf aralıkları, s = PDF sayfası başına metin (özgün sayfada bulmak için)
  function fromSpans(sp) {
    const r = [], s = [];
    for (const { q, o, e } of sp) {
      r.push([q.p, q.i, o, e].join());
      const cut = [{ p: q.p, o: 0 }, ...(q.joins || [])];
      cut.forEach((c, k) => {
        const end = cut[k + 1]?.o ?? q.t.length, a = Math.max(o, c.o), b = Math.min(e, end);
        if (a < b) s.push({ p: c.p, t: q.t.slice(a, b), b: q.t.slice(Math.max(c.o, a - 24), a) });
      });
    }
    return { r, s, p: sp[0].q.p, i: sp[0].q.i, o: sp[0].o, t: sp.map(x => x.q.t.slice(x.o, x.e)).join(' ').slice(0, 160) };
  }

  // ---------- Özgün sayfa: harflerin yeri
  function pageChars(p) {
    if (owner !== R.doc) { owner = R.doc; chars = new Map(); }
    if (!chars.has(p)) chars.set(p, (async () => {
      const pg = await R.doc.getPage(p + 1), vp = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent(), out = [];
      for (const it of tc.items) {
        const [a, b, c, d, e, f] = vp.transform, m = it.transform, x = a * m[4] + c * m[5] + e, y = b * m[4] + d * m[5] + f, h = Math.hypot(m[2], m[3]);
        const s = R.ex.tr(it.str).normalize('NFC'), u = strip(s);
        [...u.t].forEach((ch, k) => out.push({ c: ch, x: x + it.width * u.at[k] / s.length, w: it.width / s.length, y: y - h * .8, h: h * 1.05 }));
      }
      return { c: out, s: out.map(o => o.c[0]).join('') };
    })().catch(() => ({ c: [], s: '' })));
    return chars.get(p);
  }
  const lineRects = cs => { const out = []; for (const c of cs) { const l = out.at(-1); if (l && Math.abs(l.y - c.y) < c.h * .4 && c.x >= l.x - 1) { l.w = Math.max(l.w, c.x + c.w - l.x); l.h = Math.max(l.h, c.h); } else out.push({ x: c.x, y: c.y, w: c.w, h: c.h }); } return out; };
  // Yaklaşık arama: metin görünümünde düzeltilen harfler sayfadaki yazıyla birebir tutmaz. En yakın yeri [baş, son) verir.
  function close(hay, w, most = .2) {
    const n = w.length, D = Array.from({ length: n + 1 }, (_, i) => i), S = new Array(n + 1).fill(0);
    let best = null;
    for (let j = 1; j <= hay.length; j++) {
      let d = D[0], s = S[0];
      S[0] = j; D[0] = 0;
      for (let i = 1; i <= n; i++) {
        const u = D[i], us = S[i], sub = d + (w[i - 1] === hay[j - 1] ? 0 : 1);
        if (sub <= u + 1 && sub <= D[i - 1] + 1) { D[i] = sub; S[i] = s; } else if (u < D[i - 1]) D[i] = u + 1; else { D[i] = D[i - 1] + 1; S[i] = S[i - 1]; }
        d = u; s = us;
      }
      if (D[n] <= n * most && (!best || D[n] < best.d)) best = { d: D[n], a: S[n], b: j };
    }
    return best;
  }
  async function findOn(p, s) {
    const pc = await pageChars(p), t = strip(s.t).t, b = strip(s.b || '').t;
    let k = pc.s.indexOf(b + t);
    k = k < 0 ? pc.s.indexOf(t) : k + b.length;
    if (k < 0 && t && R.ex.ocr) {
      const A = close(pc.s, b + t.slice(0, 60)), E = close(pc.s, (b + t).slice(-80));
      if (!A || !E) return [];
      const pre = b ? close(pc.s.slice(A.a, A.b), b, .4) : null, from = A.a + (pre ? pre.b : 0);
      return E.b > from ? lineRects(pc.c.slice(from, E.b)) : [];
    }
    return k < 0 || !t ? [] : lineRects(pc.c.slice(k, k + t.length));
  }
  function nearChar(pc, x, y) {
    let best = -1, bd = 1e9;
    pc.c.forEach((c, k) => { const dy = y < c.y ? c.y - y : y > c.y + c.h ? y - c.y - c.h : 0, dx = x < c.x ? c.x - x : x > c.x + c.w ? x - c.x - c.w : 0, d = dy * 6 + dx; if (d < bd) { bd = d; best = k; } });
    return { k: best, d: bd };
  }
  const word = (pc, i, d) => { // aynı satırda bitişik harfler
    for (;;) { const a = pc.c[i], b = pc.c[i + d]; if (!b || Math.abs(a.y - b.y) > a.h * .4 || !/[\p{L}\p{N}’']/u.test(b.c) || !/[\p{L}\p{N}’']/u.test(a.c)) return i; const g = d > 0 ? b.x - a.x - a.w : a.x - b.x - b.w; if (g > a.h * .16) return i; i += d; }
  };
  async function toText(p, pc, a, b) { // sayfadaki harf aralığı -> paragraf aralıkları
    const c = chunkOf(p), ps = (await Promise.all([c - 1, c, c + 1].filter(k => k >= 0 && k < R.chunks.length).map(paras))).flat().filter(q => q.t && (Math.abs(q.p - p) < 2 || q.joins?.some(j => j.p === p)));
    const st = ps.map(q => strip(q.t));
    const loc = i => {
      for (const [n, m] of [[90, 30], [40, 30], [14, 20], [0, 26], [22, 1], [0, 12], [9, 1]]) {
        const pre = pc.s.slice(Math.max(0, i - n), i), w = pre + pc.s.slice(i, i + m);
        for (let k = 0; k < ps.length; k++) for (let f = st[k].t.indexOf(w); f >= 0; f = st[k].t.indexOf(w, f + 1)) {
          const o = st[k].at[f + pre.length], q = ps[k];
          if ((q.joins?.findLast(j => j.o <= o)?.p ?? q.p) === p) return [k, o]; // aynı cümle komşu sayfada da geçebilir
        }
      }
      if (!R.ex.ocr) return;
      const pre = pc.s.slice(Math.max(0, i - 40), i), w = pre.length > 11 ? pre : pc.s.slice(i, i + 40);
      let best = null;
      for (let k = 0; k < ps.length; k++) { const h = w && close(st[k].t, w); if (h && (!best || h.d < best.d)) best = { ...h, k }; }
      if (best) return [best.k, st[best.k].at[Math.min(w === pre ? best.b : best.a, st[best.k].at.length - 1)]];
    };
    const A = loc(a);
    if (!A) return null;
    let k = A[0], left = b - a + st[k].at.indexOf(A[1]); // son harf: baştan aynı sayıda harf ilerle
    while (left >= st[k].at.length) { left -= st[k].at.length; if (++k >= ps.length) return null; }
    const B = (R.ex.ocr && loc(b)) || [k, st[k].at[left]];
    if (B[0] < A[0] || (B[0] === A[0] && B[1] < A[1])) return null;
    const f = ps[A[0]].t, g = ps[B[0]].t; // satır sonunda tireyle bölünmüş sözcüğü tamamla
    while (A[1] > 0 && W.test(f[A[1] - 1]) && W.test(f[A[1]])) A[1]--;
    while (B[1] < g.length - 1 && W.test(g[B[1] + 1]) && W.test(g[B[1]])) B[1]++;
    return ps.slice(A[0], B[0] + 1).map((q, k, l) => ({ q, o: k ? 0 : A[1], e: k === l.length - 1 ? B[1] + 1 : q.t.length }));
  }

  // ---------- Çizim
  const path = (d, f = 1) => { const p = d.split(' ').map(s => s.split(',').map(v => v * f)); if (p.length < 2) return `M${p[0]}l.1 0`; let s = `M${p[0]}`; for (let i = 1; i < p.length - 1; i++) s += `Q${p[i]} ${(p[i][0] + p[i + 1][0]) / 2},${(p[i][1] + p[i + 1][1]) / 2}`; return s + `L${p.at(-1)}`; };
  let job = 0;
  N.paint = () => {
    if (!R.doc) return;
    if (R.mode === 'text') paintText(); else paintPage();
  };
  // İşaretin paragraf yeri: metin yeniden ayrıştırılınca kaymışsa kayıtlı yazıdan bulunur
  function where(m, map) {
    if (!m.r?.length || !m.s?.length) return m.r || [];
    const r0 = nums(m.r[0]), e0 = map.get(r0[0] + ',' + r0[1]), want = strip(m.t || '').t.slice(0, 40);
    if (!want || (e0 && strip(e0.q.t.slice(r0[2], r0[3])).t.slice(0, want.length) === want)) return m.r;
    const near = [...map.values()].filter(e => Math.abs(e.q.p - r0[0]) < 3), out = [];
    for (const s of m.s) {
      const t = strip(s.t).t, b = strip(s.b || '').t;
      for (const [w, skip] of [[b + t, b.length], [t, 0]]) {
        let hit = null;
        for (const e of t ? near : []) { const q = strip(e.q.t), k = q.t.indexOf(w); if (k >= 0) { hit = [e.q.p, e.q.i, q.at[k + skip], q.at[k + w.length - 1] + 1]; break; } }
        if (hit) { out.push(hit.join()); break; }
        if (!skip && R.ex.ocr && t.length > 5) { // yazım düzeltilmiş ya da düzeltme kapatılmış
          for (const e of near) { const q = strip(e.q.t), h = close(q.t, t); if (h && h.b > h.a && (!hit || h.d < hit.d)) hit = { d: h.d, s: [e.q.p, e.q.i, q.at[h.a], q.at[h.b - 1] + 1].join() }; }
          if (hit) out.push(hit.s);
        }
      }
    }
    return out.length ? out : e0 ? [] : m.r;
  }
  function paintText() {
    const roll = $('roll').getBoundingClientRect(), map = new Map(els().map(e => [key(e.q), e])), under = [], top = $('inkt');
    const paths = [];
    for (const [id, m] of all()) {
      if (m.k === 'ink') {
        if (m.m !== 'text') continue;
        const e = map.get(m.p + ',' + m.i);
        if (!e) continue;
        const r = textAt(e, m.o), f = cfg.fs / 100, g = svg('path', { d: path(m.d, f), stroke: m.c, 'stroke-width': cfg.fs * .1, transform: `translate(${r.left - roll.left} ${r.top - roll.top})` });
        g.dataset.id = id; paths.push(g);
        continue;
      }
      let end = null;
      for (const s of where(m, map)) { const [p, i, o, e] = nums(s), t = map.get(p + ',' + i); if (t) for (const r of rectsOf(t, o, e)) { under.push(box(id, m, r.left - roll.left, r.top - roll.top, r.width, r.height)); end = r; } }
      if (end && m.note) under.push(pin(id, end.right - roll.left, end.top - roll.top));
    }
    $('under').replaceChildren(...under); top.replaceChildren(...paths);
  }
  const box = (id, m, x, y, w, h) => { const d = el('i', { className: 'mk-' + m.k }); d.dataset.id = id; d.style.cssText = `left:${x - 1}px;top:${y}px;width:${w + 2}px;height:${h}px;--k:${m.c}`; return d; };
  const pin = (id, x, y) => { const d = el('i', { className: 'pin' }); d.dataset.id = id; d.style.left = x - 3 + 'px'; d.style.top = y - 7 + 'px'; return d; };
  async function paintPage() {
    const j = ++job;
    await Promise.all([...document.querySelectorAll('#pv #spread .pg')].map(async pg => {
      const { p, W: w } = pg.geo, mu = svg('g', { class: 'mu' }), ink = svg('g', {});
      for (const [id, m] of all()) {
        if (m.k === 'ink') {
          if (m.m !== 'page' || m.p !== p) continue;
          const g = svg('path', { d: path(m.d, w / 10000), stroke: m.c, 'stroke-width': w * (m.hl ? .026 : .0036), ...(m.hl && { 'stroke-opacity': .5 }) });
          g.dataset.id = id; (m.hl ? mu : ink).append(g);
          continue;
        }
        let end = null;
        for (const s of m.s || []) if (s.p === p) for (const r of await findOn(p, s)) {
          const g = svg('rect', m.k === 'u' ? { x: r.x, y: r.y + r.h * .98, width: r.w, height: r.h * .1, rx: r.h * .05, fill: m.c } : { x: r.x - 1, y: r.y - r.h * .06, width: r.w + 2, height: r.h * 1.1, rx: r.h * .16, fill: m.c, 'fill-opacity': m.k === 'n' ? .35 : .6 });
          g.dataset.id = id; mu.append(g); end = r;
        }
        if (end && m.note) { const g = svg('circle', { cx: end.x + end.w + end.h * .25, cy: end.y, r: end.h * .32, fill: '#ff6b4a', stroke: '#fff', 'stroke-width': end.h * .08 }); g.dataset.id = id; ink.append(g); }
      }
      if (j === job) pg.querySelector('svg').replaceChildren(mu, ink);
    }));
  }

  // ---------- Kalemle çalışma
  const pgAt = (x, y) => { let b = null, bd = 1e9; for (const g of document.querySelectorAll('#pv #spread .pg')) { const r = g.getBoundingClientRect(), d = Math.max(r.left - x, x - r.right, 0) + Math.max(r.top - y, y - r.bottom, 0); if (d < bd) { bd = d; b = g; } } return b; };
  const toPg = (g, x, y) => { const r = g.getBoundingClientRect(), { b, W: w, H: h } = g.geo; return [b[0] * w + (x - r.left) / r.width * (b[2] - b[0]) * w, b[1] * h + (y - r.top) / r.height * (b[3] - b[1]) * h]; };
  function hit(x, y, pad = 4) {
    const sel = R.mode === 'text' ? '#under [data-id]' : '#pv #spread rect[data-id],#pv #spread circle[data-id]';
    let found = null, area = 1e12;
    for (const e of document.querySelectorAll(sel)) { const r = e.getBoundingClientRect(); if (x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad * 2 && r.width * r.height < area) { found = e.dataset.id; area = r.width * r.height; } }
    if (found) return found;
    for (const e of document.querySelectorAll(R.mode === 'text' ? '#inkt path' : '#pv #spread path[data-id]')) {
      const m = e.getScreenCTM(), n = e.getTotalLength(), s = Math.max(4, n / 60);
      for (let q = 0; q <= n; q += s) { const a = e.getPointAtLength(q).matrixTransform(m); if (Math.hypot(a.x - x, a.y - y) < 12) return e.dataset.id; }
    }
    return null;
  }
  function live(rs) { // sürerken önizleme
    const L = $('live'), b = $('stage').getBoundingClientRect(), k = N.tool;
    L.replaceChildren(...rs.map(r => { const m = { k, c: col[k] }; return box('', m, r.left - b.left, r.top - b.top, r.width, r.height); }));
  }
  const st = $('stage');
  st.addEventListener('pointerdown', async e => {
    if (!N.on || !R.doc || !e.isPrimary || e.button) return;
    e.preventDefault();
    try { st.setPointerCapture(e.pointerId); } catch { /* sorun değil */ }
    const me = cur = { x: e.clientX, y: e.clientY, pts: [[e.clientX, e.clientY]], tool: N.tool };
    if (N.tool === 'x') return erase(e);
    if (R.mode === 'text') { if (N.tool !== 'ink') { me.a = me.b = charAt(e.clientX, e.clientY); show(); } }
    else {
      me.pg = pgAt(e.clientX, e.clientY);
      if (N.tool !== 'ink' && me.pg) { const pc = await pageChars(me.pg.geo.p), at = toPg(me.pg, me.x, me.y), n = nearChar(pc, ...at); if (pc.c.length > 20 && n.d < me.pg.geo.W * .12) { me.pc = pc; me.a = n.k; me.b ??= n.k; me.b = nearChar(pc, ...toPg(me.pg, ...me.pts.at(-1))).k; if (cur === me) show(); me.up?.(); } else { me.free = true; me.up?.(); } }
    }
  });
  const erase = e => { const id = hit(e.clientX, e.clientY); if (id && R.book.ann[id]) put(id, null); };
  function show() {
    const c = cur;
    if (!c) return;
    if (c.tool === 'ink' || c.free) {
      const b = st.getBoundingClientRect();
      let s = $('live').querySelector('svg');
      if (!s) { s = svg('svg', {}); $('live').replaceChildren(s); s.append(svg('path', { stroke: col[c.tool], 'stroke-width': c.free ? 14 : 2.4, 'stroke-opacity': c.free ? .5 : 1 })); }
      s.firstChild.setAttribute('d', path(c.pts.map(p => [p[0] - b.left, p[1] - b.top].join()).join(' ')));
    } else if (R.mode === 'text') { if (c.a && c.b) live(spans(c.a, c.b).flatMap(s => rectsOf(els().find(e => e.q === s.q), s.o, s.e))); }
    else if (c.pc) {
      const [a, b] = range(c), r = c.pg.getBoundingClientRect(), g = c.pg.geo, f = r.width / ((g.b[2] - g.b[0]) * g.W);
      live(lineRects(c.pc.c.slice(a, b + 1)).map(q => ({ left: r.left + (q.x - g.b[0] * g.W) * f, top: r.top + (q.y - g.b[1] * g.H) * f, width: q.w * f, height: q.h * f })));
    }
  }
  const range = c => { const a = Math.min(c.a, c.b), b = Math.max(c.a, c.b); return [word(c.pc, a, -1), word(c.pc, b, 1)]; };
  st.addEventListener('pointermove', e => {
    if (!cur || !e.isPrimary) return;
    if (cur.tool === 'x') return erase(e);
    const l = cur.pts.at(-1);
    if (Math.hypot(e.clientX - l[0], e.clientY - l[1]) < 1.8) return;
    cur.pts.push([e.clientX, e.clientY]);
    if (cur.tool !== 'ink') {
      if (R.mode === 'text') cur.b = charAt(e.clientX, e.clientY) || cur.b;
      else if (cur.pc) cur.b = nearChar(cur.pc, ...toPg(cur.pg, e.clientX, e.clientY)).k;
    }
    show();
  });
  st.addEventListener('pointercancel', () => { cur = null; $('live').replaceChildren(); });
  st.addEventListener('pointerup', async e => {
    const c = cur;
    if (!c || !e.isPrimary) return;
    if (c.tool === 'x') { cur = null; return; }
    if (R.mode === 'page' && c.tool !== 'ink' && c.pg && !c.pc && !c.free) await Promise.race([new Promise(r => c.up = r), new Promise(r => setTimeout(r, 1500))]);
    if (cur === c) cur = null;
    const m = await build(c);
    $('live').replaceChildren();
    if (!m) return;
    if (c.tool === 'n') return N.write(null, m);
    add(m);
  });
  async function build(c) {
    const color = col[c.tool];
    if (c.tool === 'ink' || c.free) {
      if (c.tool === 'n') { toast('Not için bir sözcüğe dokun.'); return null; }
      if (R.mode === 'text') {
        const a = charAt(...c.pts[0]);
        if (!a) return null;
        const r = textAt(a.e, a.o), f = 100 / cfg.fs;
        return { k: 'ink', m: 'text', c: color, p: a.e.q.p, i: a.e.q.i, o: a.o, d: c.pts.map(p => Math.round((p[0] - r.left) * f) + ',' + Math.round((p[1] - r.top) * f)).join(' ') };
      }
      if (!c.pg) return null;
      const g = c.pg.geo, q = c.pts.map(p => toPg(c.pg, ...p).map(v => Math.round(v / g.W * 10000)));
      if (c.free && Math.max(...q.map(v => v[1])) - Math.min(...q.map(v => v[1])) < 250) { const y = Math.round(q.reduce((s, v) => s + v[1], 0) / q.length); q.splice(0, q.length, [q[0][0], y], [q.at(-1)[0], y]); }
      return { k: 'ink', m: 'page', c: color, p: g.p, i: 0, o: 0, ...(c.free && { hl: 1 }), d: q.map(v => v.join()).join(' ') };
    }
    if (R.mode === 'text') return c.a && c.b ? { k: c.tool, c: color, ...fromSpans(spans(c.a, c.b)) } : null;
    if (!c.pc) return null;
    const [a, b] = range(c), p = c.pg.geo.p, sp = await toText(p, c.pc, a, b).catch(() => null);
    if (sp) return { k: c.tool, c: color, ...fromSpans(sp) };
    const t = c.pc.s.slice(a, b + 1);
    return { k: c.tool, c: color, r: [], s: [{ p, t, b: c.pc.s.slice(Math.max(0, a - 24), a) }], p, i: 0, o: 0, t: t.slice(0, 160) };
  }

  // ---------- Not yazma ve işarete dokunma
  N.write = async (id, m) => {
    const t = el('textarea', { id: 'nt', value: m.note || '', rows: 5, placeholder: 'Notunu yaz' });
    const r = await ask('Not', [el('blockquote', { textContent: m.t || '' }), t], [['Vazgeç', ''], ['Kaydet', 'ok', 'cta']]);
    if (r !== 'ok') return;
    const note = t.value.trim();
    if (!note && m.k === 'n') return id && put(id, null);
    id ? put(id, { ...m, note }) : add({ ...m, note });
  };
  function pop(kids, note) {
    const p = $('pop');
    p.replaceChildren(...(note ? [el('p', { textContent: note })] : []), el('div', {}, ...kids));
    p.hidden = false;
  }
  N.close = () => { $('pop').hidden = true; };
  const btn = (t, f, c) => el('button', { textContent: t, onclick: f, className: c || '' });
  const dots = (k, sel, f) => COL[k].map(([c, n]) => { const b = el('button', { className: 'dot', ariaLabel: n, title: n, onclick: () => f(c) }); b.style.setProperty('--k', c); b.setAttribute('aria-pressed', c === sel); return b; });
  N.tap = (x, y) => { // işarete dokunuldu mu
    const id = hit(x, y);
    if (!id) return false;
    const m = R.book.ann[id];
    pop([...dots(m.k, m.c, c => { put(id, { ...R.book.ann[id], c }); N.tap(x, y); }), ...(m.k === 'ink' ? [] : [btn(m.note ? 'Notu düzenle' : 'Not ekle', () => { N.close(); N.write(id, R.book.ann[id]); })]), btn('Sil', () => { N.close(); put(id, null); }), btn('Kapat', N.close)], m.note);
    return true;
  };
  let selT;
  document.addEventListener('selectionchange', () => { // yazı seçilince aynı araçlar
    clearTimeout(selT);
    selT = setTimeout(() => {
      const s = getSelection();
      if (!R.doc || N.on || R.mode !== 'text' || !s.rangeCount || s.isCollapsed) { if ($('pop').dataset.sel) { delete $('pop').dataset.sel; N.close(); } return; }
      const r = s.getRangeAt(0), E = els(), a = E.find(e => e.contains(r.startContainer)), b = E.find(e => e.contains(r.endContainer));
      if (!a) return;
      const A = { e: a, o: r.startOffset }, B = b ? (r.endOffset > 0 ? { e: b, o: r.endOffset - 1 } : { e: E[Math.max(0, E.indexOf(b) - 1)], o: 1e9 }) : { e: a, o: a.firstChild.length - 1 };
      B.o = Math.min(B.o, B.e.firstChild.length - 1);
      const m = fromSpans(spans(A, B)), done = f => () => { s.removeAllRanges(); f(); N.close(); };
      pop([...dots('h', null, c => done(() => add({ k: 'h', c, ...m }))()), btn('Altını çiz', done(() => add({ k: 'u', c: col.u, ...m }))), btn('Not ekle', done(() => N.write(null, { k: 'n', c: col.n, ...m })))]);
      $('pop').dataset.sel = 1;
    }, 350);
  });

  // ---------- Kalem kutusu
  function bar() {
    $('undoP') && ($('undoP').disabled = !undo.length);
  }
  function box2() {
    const k = N.tool, p = $('pens');
    const tools = el('div', { className: 'tl' }, ...TOOLS.map(([t, n]) => { const b = btn(n, () => { N.tool = t; box2(); }); b.setAttribute('aria-pressed', t === k); return b; }));
    const row = el('div', { className: 'cl' }, el('button', { className: 'ic', ariaLabel: 'Önceki sayfa', textContent: '‹', onclick: () => X.step(-1) }),
      ...(COL[k] ? dots(k, col[k], c => { col[k] = c; cfg.pens = { ...col }; X.saveCfg(); box2(); }) : [el('span', { textContent: 'Silmek için çizginin üstünden geç' })]),
      el('button', { id: 'undoP', textContent: 'Geri al', disabled: !undo.length, onclick: () => { const u = undo.pop(); if (u) put(u[0], u[1], false); } }),
      btn('Bitti', () => N.toggle(false), 'cta'), el('button', { className: 'ic', ariaLabel: 'Sonraki sayfa', textContent: '›', onclick: () => X.step(1) }));
    tools.append(el('button', { className: 'ic', ariaLabel: 'Kalem kutusunu üste veya alta taşı', title: 'Üste veya alta taşı', textContent: '↕', onclick: () => p.classList.toggle('up') }));
    p.replaceChildren(tools, row);
  }
  N.toggle = v => {
    N.on = v ?? !N.on;
    $('pens').hidden = !N.on; $('rd').classList.toggle('pen', N.on);
    $('pen').setAttribute('aria-pressed', N.on);
    getSelection()?.removeAllRanges(); N.close();
    if (N.on) { $('rd').classList.add('quiet'); box2(); }
  };
  N.reset = () => { undo = []; if (N.on) N.toggle(false); N.close(); $('live').replaceChildren(); };

  // ---------- Panel listesi
  N.list = redraw => {
    const L = all().sort((a, b) => a[1].p - b[1].p || a[1].i - b[1].i || a[1].o - b[1].o);
    if (!L.length) return [el('p', { className: 'hint', textContent: 'Üstteki kalemle altını çizdiğin yerler ve notların burada toplanır.' })];
    return L.map(([id, m]) => {
      const d = el('i', { className: 'sw' }); d.style.background = m.c;
      return el('div', { className: 'mk' }, el('button', { className: 'row', onclick: () => X.openMark(m) }, d, el('span', {}, m.k === 'ink' ? 'Kalem çizimi' : m.t, m.note ? el('em', { textContent: m.note }) : null), el('small', { textContent: (m.s?.[0]?.p ?? m.p) + 1 })),
        el('button', { className: 'ic', ariaLabel: 'Sil', textContent: '×', onclick: () => { put(id, null); redraw(); } }));
    });
  };
  return N;
}
