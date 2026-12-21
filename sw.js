/* Caché sencilla: siempre intenta la red (datos al día) y, sin conexión, usa la última copia guardada */
const CACHE = "angry-buffett-v4";
self.addEventListener("install", e => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const propio = url.origin === location.origin;
  const cdn = /cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com/.test(url.host);
  if (!propio && !cdn) return;
  const clave = propio ? url.origin + url.pathname : req.url;   // ignora el ?v= de los datos
  e.respondWith(
    fetch(req, propio ? { cache: "no-cache" } : undefined).then(res => {
      if (res.ok || res.type === "opaque") { const copia = res.clone(); caches.open(CACHE).then(c => c.put(clave, copia)); }
      return res;
    }).catch(() => caches.match(clave).then(r => r || caches.match(url.origin + url.pathname.replace(/[^/]*$/, "") )))
  );
});
