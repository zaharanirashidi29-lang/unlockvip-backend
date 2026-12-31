const CACHE = "paribet-app-v42";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const scope = self.registration.scope;
    const assets = [
      "styles.css?v=34",
      "app.js?v=68",
      "manifest.webmanifest",
      "icons/icon-192.png",
      "icons/icon-512.png"
    ];
    await Promise.all(assets.map((path) => cache.add(new URL(path, scope)).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(req, tries) {
  let lastErr = null;
  const max = tries || 2;
  for (let i = 0; i < max; i++) {
    try {
      return await fetch(req);
    } catch (err) {
      lastErr = err;
      if (i < max - 1) await wait(200 * (i + 1));
    }
  }
  throw lastErr || new Error("network");
}

function isStatic(url) {
  return (
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".webmanifest")
  );
}

async function fallbackResponse(req) {
  const cached = await caches.match(req);
  if (cached) return cached;
  const accept = req.headers.get("accept") || "";
  if (req.mode === "navigate" || accept.includes("text/html")) {
    const home = await caches.match(new URL("/", self.registration.scope));
    if (home) return home;
    return new Response(
      "<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Paribet</title></head><body style='font-family:sans-serif;background:#091a0d;color:#fff;padding:24px'><h1>Paribet</h1><p>The connection dropped. Refresh the page.</p><p><a href='/' style='color:#b6ff4a'>Open Paribet</a></p></body></html>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
    );
  }
  return new Response("", { status: 504, statusText: "Network error" });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes("/api/catalog")) {
    event.respondWith((async () => {
      try {
        const res = await fetchWithRetry(req, 2);
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      } catch (_) {
        const cached = await caches.match(req);
        if (cached) return cached;
        const home = await caches.match(new URL("/api/catalog?home=1", self.registration.scope));
        if (home) return home;
        return new Response(JSON.stringify({ ok: false, error: "Could not load matches" }), {
          status: 503,
          headers: { "Content-Type": "application/json" }
        });
      }
    })());
    return;
  }
  if (url.pathname.includes("/api/")) return;

  if (isStatic(url)) {
    event.respondWith((async () => {
      const cached = await caches.match(req);
      const fresh = fetchWithRetry(req, 2).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => null);
      if (cached) {
        event.waitUntil(fresh);
        return cached;
      }
      const res = await fresh;
      return res || fallbackResponse(req);
    })());
    return;
  }

  event.respondWith((async () => {
    try {
      const res = await fetchWithRetry(req, 2);
      if (res && res.ok && (url.pathname === "/" || url.pathname === "/download" || req.mode === "navigate")) {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (_) {
      return fallbackResponse(req);
    }
  })());
});
