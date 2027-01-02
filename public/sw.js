// RomaCrece sin conexión: guarda la app (HTML, JS, CSS, iconos) para poder abrirla sin internet.
// Los datos de la usuaria no pasan por aquí: Supabase es otro origen y no se toca.
const PREFIX = "romacrece-shell-";
const CACHE = `${PREFIX}v1`;
const fromCache = (request) => caches.open(CACHE).then((cache) => cache.match(request));

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      // Solo las cachés viejas de RomaCrece: el dominio se comparte con otras webs.
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Páginas: primero la red (así una versión nueva llega al abrir) y, sin red, la última guardada.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Solo se guarda una página buena de la app: nunca un 404, un 500 ni una redirección
          // (portal de wifi), que después se abrirían «sin conexión» en lugar de RomaCrece.
          if (response.ok && !response.redirected) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put("./", copy));
          }
          return response;
        })
        .catch(() => fromCache("./").then((cached) => cached ?? Response.error())),
    );
    return;
  }

  // Archivos de la app (llevan hash en el nombre): primero lo guardado, y se refresca en segundo plano.
  event.respondWith(
    fromCache(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached ?? Response.error());
      return cached ?? network;
    }),
  );
});
