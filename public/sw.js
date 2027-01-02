const CACHE = "takt-sim-v5";

async function cacheResponse(request, response) {
  if (!response.ok) return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response.clone());
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(["./", "./index.html", "./denah-rusun-3lantai.svg", "./favicon.svg"])),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith("takt-sim-") && key !== CACHE).map((key) => caches.delete(key))),
      ),
    ]),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (new URL(request.url).origin !== self.location.origin) return;
  const url = new URL(request.url);
  const isDocument = request.mode === "navigate" || url.pathname.endsWith("/index.html");
  if (isDocument) {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          try {
            await cacheResponse(request, response);
          } catch (error) {
            console.error("Takt Sim cache write failed:", error);
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match("./index.html"))),
    );
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then(async (response) => {
        try {
          await cacheResponse(request, response);
        } catch (error) {
          console.error("Takt Sim cache write failed:", error);
        }
        return response;
      });
    }),
  );
});
