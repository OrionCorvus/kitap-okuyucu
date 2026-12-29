// PDF sayfalarını akışkan metne çevirir: satır -> paragraf, üstbilgi/altbilgi temizliği, tire birleştirme.
import { Util } from './lib/pdf.js';
import { SUS, loadLex, correct } from './duzelt.js';

const END = /[.!?…:;"”»’')\]]$/;
const LOW = /^[a-zçğıöşüâîû]/;
const ROMAN = /^[ivxlcdm]+$/i;
const HY = /\p{L}[-‐\u00ad]$/u; // satır sonunda bölünmüş kelime
const NOTE = /^\d{1,3}(\s?[,–-]\s?\d{1,3})*\s?[.)]\s/; // numarayla başlayan ayet, madde ya da dipnot
const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;
const mode = (a, step) => {
  const m = new Map();
  let best = 0, n = 0;
  for (const [v, w] of a) {
    const k = Math.round(v / step), c = (m.get(k) || 0) + w;
    m.set(k, c);
    if (c > n) { n = c; best = k; }
  }
  return best * step;
};
// Taranmış kitaplarda satır sonu tiresi çoğu kez kaybolur: "ol / dum". Yazısı iki yana yaslı sayfada
// tirenin yeri boş kalır, yani satır komşularından tam bir tire boyu kısa biter. g = eksik kalan boy (harf boyuna göre).
function gaps(lines) {
  lines.forEach((l, i) => {
    let r = l.x1;
    for (let j = Math.max(0, i - 8); j <= i + 8 && j < lines.length; j++) {
      const q = lines[j];
      if (Math.abs(q.h - l.h) < 1 && q.x1 - l.x1 < l.h && Math.abs(q.x0 - l.x0) < 6 * l.h) r = Math.max(r, q.x1);
    }
    l.g = (r - l.x1) / l.h;
  });
}
const cutAt = (l, n) => /\p{L}$/u.test(l.t) && !!n && LOW.test(n.t);
const ALONE = new Set('bu ve gibi sonra çok hiç özel için ama veya daha bir her olan olarak kadar fazla'.split(' '));
const words = t => t.toLocaleLowerCase('tr').match(/\p{L}+/gu) || [];
// Aramada büyük/küçük harf ve Türkçe harf farkını yok sayar; uzunluğu korur.
const MAP = { ı: 'i', İ: 'i', I: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c', â: 'a', Â: 'a', î: 'i', Î: 'i', û: 'u', Û: 'u', '’': "'", '‘': "'" };
export const fold = s => Array.from(s, c => MAP[c] || (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');

export class Extractor {
  constructor(doc) {
    this.doc = doc;
    this.n = doc.numPages;
    this.raws = new Map();
    this.cleans = new Map();
    this.fix = false;
    this.lang = 'tr';
    this.ocr = false; // yazısı taramadan okunmuş, harf hataları var
    this.mend = true;
  }

  async init() {
    const idx = [...new Set(Array.from({ length: 14 }, (_, k) => Math.floor((k + .5) * this.n / 14)))];
    const pages = await Promise.all(idx.map(p => this.raw(p)));
    const sizes = [];
    let chars = 0, good = 0, bad = 0, all = 0, cut = 0, odd = 0, sus = 0;
    for (const r of pages) r.lines.forEach((l, i) => {
      if (cutAt(l, r.lines[i + 1])) { all++; if (l.g > .2 && l.g < .5) cut++; else if (l.g >= .5) odd++; }
      sizes.push([l.h, l.t.length]);
      chars += l.t.length;
      sus += (l.t.match(SUS) || []).length;
      good += (l.t.match(/[ğışİŞĞ]/g) || []).length;
      bad += (l.t.match(/[ðþýÐÞÝ]/g) || []).length;
    });
    this.lost = cut > 5 && cut > all * .08 && cut > odd * 3; // satır sonu tireleri kayıp
    this.scan = chars / idx.length < 60;
    this.body = mode(sizes, .5) || 11;
    // Eski Türkçe PDF'lerde ğ ş ı harfleri ð þ ý olarak çıkar.
    this.fix = bad > 5 && good < bad / 10;
    this.lang = good + bad > chars / 400 ? 'tr' : 'en';
    this.ocr = this.lang === 'tr' && sus > (this.lost ? 0 : 2);
    if (this.ocr) loadLex();
    this.raws.clear();
  }

  tr(t) { return this.fix ? t.replace(/[ðþýÐÞÝ]/g, c => ({ ð: 'ğ', þ: 'ş', ý: 'ı', Ð: 'Ğ', Þ: 'Ş', Ý: 'İ' })[c]) : t; }

  raw(p) {
    if (!this.raws.has(p)) this.raws.set(p, this.#raw(p).catch(() => ({ w: 1, h: 1, lines: [] })));
    return this.raws.get(p);
  }

  async #raw(p) {
    const page = await this.doc.getPage(p + 1);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const lines = [];
    let cur = null, last = '';
    for (const it of tc.items) {
      if (!it.str) continue;
      const m = Util.transform(vp.transform, it.transform);
      const h = Math.hypot(m[2], m[3]);
      if (!h || Math.abs(m[1]) > .2 * h) continue;
      const x = m[4], y = m[5], x1 = x + it.width;
      const blank = !it.str.trim();
      const key = it.str + '|' + Math.round(x) + '|' + Math.round(y);
      if (!blank && key === last) continue; // sahte kalın: aynı yazı üst üste
      if (!blank) last = key;
      const same = cur && Math.abs(y - cur.y) < .5 * Math.max(h, cur.h) && x > cur.x1 - h && x - cur.x1 < 6 * cur.h;
      if (same) {
        if (blank) { if (!cur.t.endsWith(' ')) cur.t += ' '; continue; }
        if (x - cur.x1 > .18 * h && !cur.t.endsWith(' ') && !it.str.startsWith(' ')) cur.t += ' ';
        cur.t += it.str;
        cur.x1 = Math.max(cur.x1, x1);
        if (it.str.trim().length > 2 && h > cur.h) { cur.h = h; cur.y = y; }
      } else if (!blank) {
        cur = { x0: x, x1, y, h, t: it.str };
        lines.push(cur);
      }
    }
    let out = lines;
    const wide = lines.filter(l => l.x1 - l.x0 > vp.width * .5).length;
    if (wide > lines.length * .4 || lines.length < 6) { // tek sütun: yukarıdan aşağıya sırala
      out = [];
      for (const l of [...lines].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
        const q = out.at(-1);
        if (q && Math.abs(q.y - l.y) < .25 * Math.min(q.h, l.h) && l.x0 >= q.x1 - 1) {
          q.t += ' ' + l.t; q.x1 = l.x1;
        } else out.push({ ...l });
      }
    }
    for (const l of out) {
      let t = l.t.replace(/[\u0002\u001f\ufffe¬]\s*$/, '\u00ad').replace(/\u00ad(?!\s*$)/g, '').replace(/[\u0000-\u001f\ufffe\uffff]/g, '').replace(/\s+/g, ' ').trim();
      t = this.tr(t);
      l.t = t.normalize('NFC');
    }
    out = out.filter(l => l.t);
    gaps(out);
    return { w: vp.width, h: vp.height, lines: out };
  }

  static edges(r) {
    const s = [...r.lines].sort((a, b) => a.y - b.y);
    return [...new Set([...s.slice(0, 2), ...s.slice(-2)])];
  }

  clean(p) {
    if (!this.cleans.has(p)) this.cleans.set(p, this.#clean(p));
    return this.cleans.get(p);
  }

  async #clean(p) {
    const r = await this.raw(p);
    const near = [];
    for (let q = Math.max(0, p - 5); q <= Math.min(this.n - 1, p + 5); q++) if (q !== p) near.push(this.raw(q));
    // Sayfa numarası bazen başlıkla aynı satırda çıkar; rakamları ve uçtaki işaretleri saymadan karşılaştır
    const norm = l => fold(l.t).replace(/\d+/g, ' ').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').replace(/\s+/g, ' ') || fold(l.t).replace(/\d+/g, '#');
    // Bölüm adı her birkaç sayfada değişse de "5 / MÂİDE SÛRESİ" kalıbı aynı kalır
    const shape = l => /\d/.test(l.t) && /\p{Lu}{2}/u.test(l.t) && !/\p{Ll}/u.test(l.t) ? l.t.replace(/\p{L}[\p{L}’'‘.\s-]*/gu, 'A').replace(/[\d\s]+/g, '') : '';
    const around = await Promise.all(near);
    const other = around.map(q => Extractor.edges(q).map(l => ({ k: norm(l), s: shape(l), y: l.y / q.h })));
    const drop = new Set();
    for (const l of Extractor.edges(r)) {
      const k = norm(l), y = l.y / r.h, bare = l.t.replace(/[\s\-–—.|•*\[\]]/g, '');
      const margin = y < .14 || y > .86;
      if (margin && (/^\d{1,4}$/.test(bare) || (ROMAN.test(bare) && bare.length < 7 && y > .86))) drop.add(l);
      else if (margin && shape(l) && other.filter(o => o.some(e => e.s === shape(l) && Math.abs(e.y - y) < .012)).length >= 3) drop.add(l);
      else if (other.filter(o => o.some(e => e.k === k && Math.abs(e.y - y) < .025)).length >= 2) drop.add(l);
    }
    const lines = r.lines.filter(l => !drop.has(l));
    if (lines.reduce((s, l) => s + l.t.length, 0) < 12) return { paras: [{ k: 'fig', t: '', p, i: 0 }], fig: true };
    if (this.lost) {
      const v = new Set([r, ...around].flatMap(q => q.lines.flatMap(l => words(l.t).slice(1, -1))));
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i], n = lines[i + 1];
        if (!/\p{L}$/u.test(l.t) || (n && !LOW.test(n.t))) continue;
        const a = words(l.t).at(-1), b = n && words(n.t)[0];
        // Satır rastgele de bir tire boyu kısa kalabilir: ikisi de başlı başına kelimeyse ayrı bırak
        const whole = !!b && !v.has(a + b) && (ALONE.has(b) || (b.length > 4 && v.has(a) && v.has(b)));
        l.cut = (l.g > .2 && l.g < .55 && !whole) || (!!b && v.has(a + b) && !(v.has(a) && v.has(b)));
      }
    }
    return { paras: this.#paras(lines, r, p) };
  }

  #paras(lines, r, p) {
    const B = this.body;
    const body = lines.filter(l => Math.abs(l.h - B) < .12 * B);
    const base = body.length > 2 ? body : lines;
    let left = mode(base.map(l => [l.x0, 1]), 3);
    // Numaralar dışarıda, metin içeride duruyorsa sol kenar metnin kenarıdır
    const at = base.filter(l => Math.abs(l.x0 - left) < 3), inn = base.filter(l => l.x0 - left > B * .7 && l.x0 - left < r.w * .15 && !NOTE.test(l.t));
    if (at.length > 1 && at.filter(l => NOTE.test(l.t)).length > at.length * .7 && inn.length > 1) left = mode(inn.map(l => [l.x0, 1]), 3);
    const right = Math.max(...base.map(l => l.x1));
    const width = Math.max(right - left, r.w * .3);
    const dys = [];
    for (let i = 1; i < base.length; i++) { const d = base[i].y - base[i - 1].y; if (d > 0 && d < B * 3) dys.push(d); }
    const lead = median(dys) || B * 1.35;
    const out = [];
    let cur = null, prev = null;
    for (const l of lines) {
      const dy = prev ? l.y - prev.y : 0;
      const small = l.h < B * .87 || (l.h < B * .93 && (cur?.k === 'n' ? Math.abs(l.h - prev.h) < .3 : NOTE.test(l.t) && dy > lead * 1.2));
      const size = l.h > B * 1.17 ? 'h' : small && l.y > r.h * .5 ? 'n' : 'p';
      const mid = (l.x0 + l.x1) / 2 - (left + right) / 2;
      const centre = Math.abs(mid) < width * .04 && l.x0 - left > width * .09;
      const indent = l.x0 - left > B * .7 && l.x0 - left < width * .3;
      // Süslü ilk harf (drop cap)
      if (cur?.cap) { cur.t += l.t; cur.k = 'p'; cur.cap = false; cur.last = l; prev = l; continue; }
      const cap = size === 'h' && l.t.length === 1 && /\p{Lu}/u.test(l.t) && l.h > B * 1.8;
      let brk = !cur || cur.k !== size || cap;
      if (!brk && size === 'h') brk = dy > l.h * 2 || dy < 0 || Math.abs(l.h - prev.h) > 1.5;
      else if (!brk) {
        const short = right - prev.x1;
        brk = centre || cur.c || dy > lead * 1.45 || short > width * .25 || (END.test(prev.t) && short > width * .06) ||
          (indent && !(prev.x0 - left > B * .7)) || (indent && END.test(prev.t)) || (END.test(prev.t) && /^[—–•]/.test(l.t));
        if (dy < 0) brk = END.test(prev.t) || indent;
        if (NOTE.test(l.t) && (prev.x0 - l.x0 > B * .7 || (Math.abs(prev.x0 - l.x0) < 3 && END.test(prev.t) && NOTE.test(prev.t)))) brk = true;
        else if ((HY.test(prev.t) || prev.cut) && LOW.test(l.t)) brk = false; // kelimenin devamı
      }
      if (brk) {
        cur = { k: size, t: l.t, p, i: out.length, c: size !== 'n' && centre, ind: indent || centre, cap, gap: dy > lead * 1.9, first: l };
        out.push(cur);
      } else cur.t = Extractor.join(cur.t, l.t, prev.cut);
      cur.last = l;
      prev = l;
    }
    for (const q of out) {
      q.cut = !!q.last.cut;
      q.full = right - q.last.x1 < width * .1;
      delete q.first; delete q.last; delete q.cap;
    }
    return out;
  }

  static join(a, b, cut) {
    if (cut && LOW.test(b)) return a + b;
    if (/\u00ad$/.test(a)) return a.slice(0, -1) + b;
    if (HY.test(a)) {
      if (/^[ıiuüîû](\s|$)/.test(b) || (/^\p{Lu}/u.test(b) && /(^|[^\p{L}])\p{L}{2}-$/u.test(a))) return a + b; // Kur’an-ı, el-Furkân
      if (LOW.test(b)) return a.slice(0, -1) + b;
    }
    return a + ' ' + b;
  }

  static continues(a, b) {
    if (!a || !b || a.k !== 'p' || b.k !== 'p' || a.c || b.c) return false;
    if (HY.test(a.t)) return true;
    if (LOW.test(b.t) && !/[.!?…]$/.test(a.t)) return true;
    return !b.ind && a.full && !/^[—–•]/.test(b.t);
  }

  // Dipnotun sonraki sayfaya taşan kısmı
  static noteOn(a, b) {
    return !!a && !!b && !NOTE.test(b.t) && !/^[*†]/.test(b.t) && (HY.test(a.t) || a.cut ? LOW.test(b.t) : !/[.!?…]["”»’')\]]?\d*$/.test(a.t) && a.full);
  }

  // [a, b) sayfa aralığının paragrafları. Sayfa sınırını aşan paragraf başladığı sayfaya yazılır.
  async build(a, b) {
    const lastText = ps => ps.findLast(q => q.k !== 'n');
    const firstText = ps => ps.find(q => q.k !== 'n');
    const lastNote = ps => ps.at(-1)?.k === 'n' ? ps.at(-1) : null;
    let note = null, nskip = false;
    const out = [];
    let tail = null, skip = false;
    if (a > 0) { const ps = (await this.clean(a - 1)).paras; tail = lastText(ps); note = lastNote(ps); skip = nskip = true; }
    const all = await Promise.all(Array.from({ length: Math.min(b + 1, this.n) - a }, (_, k) => this.clean(a + k)));
    for (let k = 0; k < all.length; k++) {
      const p = a + k, ps = all[k].paras.map(q => ({ ...q, joins: [] }));
      const f = firstText(ps);
      const cont = Extractor.continues(tail, f);
      const fn = ps.find(q => q.k === 'n'), nc = Extractor.noteOn(note, fn);
      if (p >= b) {
        if (cont && !skip) this.#glue(tail, f);
        if (nc && !nskip) this.#glue(note, fn);
        break;
      }
      const ln = lastNote(ps);
      if (nc) {
        if (!nskip) this.#glue(note, fn);
        ps.splice(ps.indexOf(fn), 1);
        if (ln === fn) note.full = fn.full; else { note = ln; nskip = false; }
      } else { note = ln; nskip = false; }
      if (cont) {
        if (!skip) this.#glue(tail, f);
        ps.splice(ps.indexOf(f), 1);
      }
      out.push(...ps);
      const l = lastText(ps);
      if (l) { tail = l; skip = false; } else if (cont) tail.full = f.full; else if (ps.length) { tail = null; skip = false; }
    }
    if (this.ocr && this.mend) { // sözlük inemezse (internetsiz ilk açılış) metin olduğu gibi kalır
      await Promise.race([loadLex(), new Promise(r => setTimeout(r, 8000))]);
      out.forEach(correct);
    }
    // Uzak sayfaların ham verisini bellekte tutma
    if (this.raws.size > 80) for (const q of this.raws.keys()) if (q < a - 20 || q > b + 20) this.raws.delete(q);
    return out;
  }

  #glue(a, f) {
    const t = Extractor.join(a.t, f.t, a.cut);
    a.cut = f.cut;
    a.joins.push({ p: f.p, i: f.i, o: t.length - f.t.length });
    a.t = t;
    a.full = f.full;
  }
}
