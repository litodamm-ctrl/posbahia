// Service worker del POS: guarda la app en el equipo para que abra sin internet.
// Solo maneja archivos de la propia app (no Supabase ni las funciones de Netlify).
// - Páginas: primero la red (para tener siempre la última versión); sin red, la guardada.
// - /assets/* (con huella en el nombre, no cambian): primero lo guardado.
const CACHE = 'bahia-pos-app-v1';
const BASICOS = ['./', './manifest.webmanifest', './favicon.png', './icono-192.png', './apple-touch-icon.png'];
const MAX_ASSETS = 80;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(BASICOS).catch(() => {});
    // Los archivos que pide la página de inicio de esta versión
    try {
      const html = await (await fetch('./', { cache: 'no-store' })).text();
      await c.put('./', new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
      const urls = [...html.matchAll(/(?:src|href)="(\.?\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await c.addAll(urls);
    } catch { /* sin red: se guarda al usarla */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// La página avisa qué archivos ya cargó (módulos que se piden al vuelo) para guardarlos también.
self.addEventListener('message', (e) => {
  if (e.data?.tipo !== 'guardar' || !Array.isArray(e.data.urls)) return;
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    for (const u of e.data.urls.slice(0, 200)) {
      const url = new URL(u, self.location.origin);
      if (url.origin !== self.location.origin || !url.pathname.startsWith('/assets/')) continue;
      if (!(await c.match(url.href, { ignoreVary: true }))) await c.add(url.href).catch(() => {});
    }
  })());
});

async function podar(c) {
  const claves = (await c.keys()).filter((r) => new URL(r.url).pathname.startsWith('/assets/'));
  for (const r of claves.slice(0, Math.max(0, claves.length - MAX_ASSETS))) await c.delete(r);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/.netlify/')) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 6000);
        const r = await fetch(req, { signal: ctrl.signal });
        clearTimeout(t);
        if (r.ok) await c.put('./', r.clone());
        return r;
      } catch {
        return (await c.match('./', { ignoreVary: true })) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const guardado = await c.match(req.url, { ignoreVary: true });
      if (guardado) return guardado;
      const r = await fetch(req);
      if (r.ok) { await c.put(req, r.clone()); podar(c); }
      return r;
    })());
    return;
  }

  // Íconos, manifiesto, plantilla: la red y, sin red, lo guardado.
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(req);
      if (r.ok && BASICOS.some((b) => url.pathname === new URL(b, self.location.origin).pathname)) await c.put(req, r.clone());
      return r;
    } catch {
      return (await c.match(req.url, { ignoreVary: true })) || Response.error();
    }
  })());
});
