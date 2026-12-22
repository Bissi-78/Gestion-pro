/* Gestio237 : service worker.
   - Fichiers de l’application : réseau d’abord (avec délai de 4 s), puis copie en mémoire.
   - Bibliothèque Supabase (CDN) : gardée en mémoire pour que l’application s’ouvre sans réseau.
   - Les appels à Supabase ne sont jamais interceptés. */
const C = "gestio237-v4";
const CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
const A = ["./", "index.html", "modules.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(C).then(async c => {
    await Promise.allSettled(A.map(u => c.add(u)));
    try { await c.put(CDN, await fetch(new Request(CDN, { mode: "no-cors" }))); } catch (err) {}
  }));
  self.skipWaiting();
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))));
  self.clients.claim();
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  if (req.url === CDN) {
    e.respondWith(caches.match(CDN).then(r => r || fetch(new Request(CDN, { mode: "no-cors" })).then(res => {
      const cp = res.clone(); caches.open(C).then(x => x.put(CDN, cp)); return res;
    })));
    return;
  }
  if (new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: true });
    try {
      const net = fetch(req);
      const res = cached
        ? await Promise.race([net, new Promise((_, no) => setTimeout(() => no(new Error("lent")), 4000))])
        : await net;
      if (res && res.ok) { const cp = res.clone(); caches.open(C).then(x => x.put(req, cp)); }
      return res;
    } catch (err) {
      if (cached) return cached;
      if (req.mode === "navigate") { const home = await caches.match("index.html"); if (home) return home; }
      throw err;
    }
  })());
});
