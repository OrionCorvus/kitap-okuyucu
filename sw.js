const V = 'okur-f83b56e06e', FILES = ["./", "app.css", "app.js", "config.js", "drive.js", "extract.js", "gizlilik.html", "icon-192.png", "icon-512.png", "icon-mask.png", "kur.js", "lib/pdf.js", "lib/pdf.worker.js", "manifest.webmanifest", "notes.js", "store.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('okur-') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.pathname.endsWith('/gelen')) return e.respondWith((async () => { // Android paylaş menüsü
    const c = await caches.open('gelen');
    let i = 0;
    for (const f of (await e.request.formData()).getAll('pdf')) await c.put('gelen-' + Date.now() + '-' + i++, new Response(f, { headers: { 'x-ad': encodeURIComponent(f.name) } }));
    return Response.redirect('./?gelen=1', 303);
  })());
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) e.respondWith(caches.open(V).then(c => c.match(e.request.mode === 'navigate' && !u.pathname.endsWith('/gizlilik.html') ? './' : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
  else if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) e.respondWith(caches.open('yazi').then(async c => await c.match(e.request) || fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; })));
});
