// Taranmış kitaplarda yanlış okunmuş harfleri düzeltir: "amaçlan" -> "amaçları", "içirı" -> "için".
// Yalnız harf biçimi karışabilen değişiklikler denenir; sonuç, Türkçe sıklık listesinde özgün yazımdan kat kat yaygınsa kabul edilir.
const RULES = `n rı 1|n ri 1.2|nn rın .8|nn rm 1.1|ann arın .6|enn erin .7|rn m 1|nı m 1.7|m ın 2.2|m ni 2.5|m rı 3|rı n 2|ri n 2.2|ırı n 3
ı i 1.2|i ı 1.2|ı l 1.5|l ı 1.5|l i 1.5|i l 1.8|l t 3|t l 3|t f 2.2|f t 2.4|1 ı .5|1 l .6|1 i .7|0 o .5|g ğ 1.5|ğ g 1.8|o ö 1.2|ö o 1.8|u ü 1.2|ü u 1.8
s ş 1.2|ş s 2.3|c ç 1.6|ç c 1.8|ii ü .8|il ü 2|ti ü 2.5|c e 1.6|e c 2|dd cid 1|d cı 1.6|d ci 1.6|a acı 2.2|o a 3.4|a o 3.4|w vv .6|ıı n 1|ıı u 1.6|u n 2.5
v y 2.2|y v 2.4|h b 2.6|b h 2.6|j f 2|q g 1|q a 1|r t 2.8|cr a 1.2|ğı ği 1.2|'f)' ay .3|(f) ay .3|f)' ay .3|'f) ay .3|/ l .3|{ ı .4|{ i .4|{ l .5|n' ri .8|n" ri .8|n· ri .8|ı' i .4|i' i .5|( i .5|} l .5|| ı .6`
  .split(/\n|\|(?!\s)/).filter(Boolean).map(r => { const [a, b, c] = r.split(' '); return [a, b, +c]; });
const BY = {};
for (const r of RULES) (BY[r[0][0]] ||= []).push(r);
const ENG = /(^|\s)(the|of|and|to|for|with|from|by|on|that|is|are|this|in|an|at)(?=\s)/gi;
const PLACE = /^(italya|ingiltere|ingiliz|istanbul|israil|iran|irlanda|isveç|isviçre|ispanya|islam)/;
const BLOCK = /^(linda$|sik|göt[ üeı]|am[ıc]|orosp|yarra[kğ]|piç)/; // yanlışlıkla küfre çevirme
export const SUS = /lann|lenn|[^aeıioöuü\s]irı(?!\p{L})|\p{Ll}irı\p{Ll}|\p{Ll}cry[aeı]|\p{Ll}[{}§|]\p{L}|\p{Ll}1\p{Ll}|kuwe|\p{Ll}\/(an|en)(?!\p{L})/gu;
const low = s => s.toLocaleLowerCase('tr');

let lex = null, job = null;
export function loadLex() {
  return job ||= (async () => {
    const r = await fetch(new URL('./lib/sozluk.txt', import.meta.url));
    if (!r.ok) throw Error('sözlük');
    lex = readLex(await r.text());
  })().catch(() => { job = null; });
}
export function readLex(s) {
  const m = new Map(), re = /([A-Z])([a-z])([^A-Z]*)/g;
  re.lastIndex = s.indexOf('\n') + 1;
  let prev = '';
  for (let x; (x = re.exec(s));) { prev = prev.slice(0, x[2].charCodeAt(0) - 97) + x[3]; m.set(prev, (x[1].charCodeAt(0) - 64.5) / 1.8); }
  return m;
}
export const useLex = m => { lex = m; job = Promise.resolve(); };

function options(w) {
  const out = new Map([[w, 0]]);
  let line = [[w, 0, 0]];
  for (let d = 0; d < 3 && line.length < 4000; d++) {
    const next = [];
    for (const [u, c, st] of line) for (let i = st; i < u.length; i++) for (const [a, b, k] of BY[u[i]] || []) {
      if (c + k > 4 || (d === 2 && k > .7) || !u.startsWith(a, i)) continue;
      const v = u.slice(0, i) + b + u.slice(i + a.length);
      if (c + k < (out.get(v) ?? 9)) { out.set(v, c + k); next.push([v, c + k, i + b.length]); }
    }
    line = next;
  }
  out.delete(w);
  return out;
}

const memo = new Map();
function word(w, start, name) {
  const key = w + (start ? '1' : '0') + (name ? '1' : '0');
  if (!memo.has(key)) { if (memo.size > 20000) memo.clear(); memo.set(key, guess(w, start, name)); }
  return memo.get(key);
}
function guess(w, start, name) {
  const l = low(w), odd = /[^\p{L}]/u.test(w), f0 = lex.get(l) ?? 0, cap = /^\p{Lu}/u.test(w);
  if (start && l === 'tık') return 'İlk'; // cümle başında küçük harfle
  if (l.length < 4 || f0 > 5.7 || (w.length > 1 && w === w.toLocaleUpperCase('tr'))) return w;
  if (l.includes('/') && l.split('/').every(p => p.length > 2 && (lex.get(p) ?? 0) > 5)) return w; // ve/veya
  let best = null, s1 = -9, s2 = -9;
  for (const [v, c] of options(l)) {
    const f = lex.get(v);
    if (f === undefined || BLOCK.test(v)) continue;
    const s = f - c * 2.3;
    if (s > s1) { s2 = s1; s1 = s; best = [v, f, c]; } else if (s > s2) s2 = s;
  }
  if (!best || s1 - s2 < 1) return w;
  const [v, f, c] = best, gap = s1 - (f0 || -.7);
  if (gap < (odd ? 1.5 : l.length < 5 ? 4.5 : 3)) return w;
  if (cap && !start && c > 1.3 && f < 8) return w; // özel ad olabilir
  if (cap && !start && name && f < 8) return w;
  if (l[0] === 'ı' && v === 'i' + l.slice(1) && f < 8.5) return w; // Irwin, Igor
  const up = start || (cap && !(l[0] === 'j' && v[0] === 'f')) || (l[0] === 'l' && v[0] === 'i' && (name || PLACE.test(v)));
  return up ? v[0].toLocaleUpperCase('tr') + v.slice(1) : v;
}

// Paragrafı yerinde düzeltir; sayfa geçişlerinin (joins) yerini korur.
export function correct(q) {
  if (!lex || !q.t) return 0;
  const n = q.t.split(' ').length;
  if ((q.t.match(ENG) || []).length > Math.max(1, n * .06)) return 0; // İngilizce kaynakça
  let done = 0;
  const shift = [];
  const t = q.t.replace(/(?:[\p{L}\d{}()/'’|·]|(?<=\p{L})"(?=\p{L}))*\p{L}(?:[\p{L}\d{}()/'’|·]|(?<=\p{L})"(?=\p{L}))*/gu, (m, at, all) => {
    let a = 0, b = m.length;
    while (a < b && !/\p{L}/u.test(m[a]) && !/^'f\)/.test(m.slice(a))) a++;
    while (b > a && !/\p{L}/u.test(m[b - 1]) && !/f\)'?$/.test(m.slice(a, b))) b--;
    let w = m.slice(a, b), tail = '';
    if (/[@.]\p{L}*$/u.test(all.slice(Math.max(0, at - 12), at)) || /^[@]/.test(all[at + m.length] || '')) return m;
    const start = /(^|[.!?…:]["”'’)]*\s+|["“(]\s*)$/.test(all.slice(Math.max(0, at - 6), at) + m.slice(0, a));
    const go = (u, name) => word(u, start && (/^\p{Lu}/u.test(u) || low(u) === 'tık' || (u[0] === 'l' && !lex.has(low(u)))), name);
    // Harfin parçası kesme işareti gibi okunmuş olabilir: "müşten'nin" -> "müşterinin"
    const k = /f\)/.test(w) ? -1 : w.search(/['’"]/);
    let r = k > 0 && /^\p{Lu}/u.test(w) && !start ? w : go(w, false);
    if (r === w && k > 0) { tail = w.slice(k); w = w.slice(0, k); r = go(w, true); }
    if (r === w) return m;
    done++;
    const out = m.slice(0, a) + r + tail + m.slice(b).replace(/^·/, '');
    if (out.length !== m.length) shift.push([at, out.length - m.length]);
    return out;
  });
  if (done) {
    q.t = t;
    for (const j of q.joins || []) j.o += shift.reduce((s, [at, d]) => s + (at < j.o ? d : 0), 0);
  }
  return done;
}
