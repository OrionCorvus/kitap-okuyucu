// Bağımsız uygulamaya özel: kurulum düğmesi, "Birlikte aç" ve paylaş menüsünden PDF alma.
import * as D from './drive.js';

function drive({ toast, sync, reconnect }) {
  const box = document.getElementById('drv'), b = box.firstElementChild, off = box.lastElementChild;
  const draw = () => {
    const s = D.status();
    sync.note = { out: ' Cihazların arasında eşitlemek için Google Drive\'ını bağla.', expired: ' Google Drive bağlantısının süresi doldu.', none: '', ok: ' Google Drive\'a şu an ulaşılamıyor.' }[s];
    box.hidden = s === 'none';
    b.hidden = s === 'ok'; off.hidden = s === 'out';
    b.textContent = s === 'expired' ? 'Yeniden bağlan' : 'Google Drive\'a bağlan';
    dispatchEvent(new Event('okur-ciz'));
  };
  b.onclick = () => D.login();
  off.onclick = () => { D.logout(); location.reload(); };
  addEventListener('okur-kapandi', draw);
  const back = () => { if (sync.state !== 'on' && D.status() === 'ok') reconnect(); };
  addEventListener('online', back);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { back(); D.renew(900000); } });
  addEventListener('okur-raf', () => D.renew());
  setTimeout(() => { if (!busy) D.renew(); }, 800);
  draw();
  if (window.okurHata) toast(window.okurHata);
}
let busy = false; // dosya açılırken giriş için sayfadan ayrılma

export default async function ({ addFiles: add, toast, sync, reconnect }) {
  const addFiles = f => { busy = true; return add(f); };
  navigator.serviceWorker?.register('sw.js').catch(() => {});
  window.launchQueue?.setConsumer(async p => { const f = await Promise.all((p.files || []).map(h => h.getFile())); if (f.length) addFiles(f); });
  if (new URLSearchParams(location.search).has('gelen')) {
    history.replaceState(null, '', './');
    const c = await caches.open('gelen'), files = [];
    for (const k of await c.keys()) {
      const r = await c.match(k);
      files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('x-ad') || 'kitap.pdf'), { type: 'application/pdf' }));
      await c.delete(k);
    }
    if (files.length) addFiles(files);
  }
  drive({ toast, sync, reconnect });
  const installed = matchMedia('(display-mode:standalone)').matches || navigator.standalone;
  if (installed) return;
  const b = document.getElementById('kur');
  const ios = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) { b.hidden = false; b.onclick = () => toast('Safari\'de Paylaş düğmesine dokun, sonra "Ana Ekrana Ekle"yi seç.'); }
  const ready = () => { const e = window.kurOlay; if (!e) return; b.hidden = false; b.onclick = async () => { e.prompt(); await e.userChoice; b.hidden = true; }; };
  ready(); addEventListener('kurhazir', ready);
}
