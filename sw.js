// Nihonify (漢字学習) Service Worker — v9.5
// Strategy:
//   - index.html / Page Navigation: Network-First (8s timeout for ~4 MB index.html)
//     + Background Cache Refresh (even on slow-network fallback, the fresh download finishes saving to cache!)
//   - Static Assets (strokes-data.js, manifest.json, fonts, CDN libs): Cache-First + Background Refresh.

const CACHE_NAME = "nihonify-v9.5";
const RUNTIME_CACHE = "nihonify-runtime-v9.5";
const NAV_NETWORK_TIMEOUT_MS = 8000;

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./strokes-data.js"
];

// Never intercept live Firebase Auth / Firestore / Google Sign-In API traffic
const BYPASS_HOSTS = [
  "firestore.googleapis.com",
  "identitytoolkit.googleapis.com",
  "securetoken.googleapis.com",
  "accounts.google.com",
  "firebaseinstallations.googleapis.com",
  "fcmregistrations.googleapis.com"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        CORE_ASSETS.map((url) =>
          fetch(url, { cache: "no-store" })
            .then((res) => (res && res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Only handle http/https requests
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // Never cache or block live Firebase/Google Auth API calls
  if (BYPASS_HOSTS.some((h) => url.hostname.includes(h))) return;

  const isSameOrigin = url.origin === self.location.origin;
  const isHtmlNav =
    req.mode === "navigate" ||
    (isSameOrigin && (url.pathname.endsWith("/") || url.pathname.endsWith("/index.html")));

  // 1. HTML / index.html -> Network-First (8s timeout) + Guaranteed Background Cache Refresh
  if (isHtmlNav) {
    const networkAndCache = fetch(req, { cache: "no-store" }).then((networkRes) => {
      if (networkRes && networkRes.ok) {
        const copy1 = networkRes.clone();
        const copy2 = networkRes.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put("./index.html", copy1).catch(() => {});
          cache.put(req, copy2).catch(() => {});
        });
      }
      return networkRes;
    });

    // Ensure background update finishes even if we fell back to cache on a slow network
    event.waitUntil(networkAndCache.catch(() => {}));

    const timeoutFallback = new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error("nav-timeout")), NAV_NETWORK_TIMEOUT_MS);
    });

    event.respondWith(
      Promise.race([networkAndCache, timeoutFallback]).catch(() =>
        caches.match(req).then((hit) => hit || caches.match("./index.html"))
      )
    );
    return;
  }

  // 2. Static assets (strokes-data.js, manifest.json, fonts, icons, CDN libs) -> Cache-First + Background Refresh
  event.respondWith(
    caches.match(req).then((cached) => {
      const targetCache = isSameOrigin ? CACHE_NAME : RUNTIME_CACHE;
      const networkFetch = fetch(req)
        .then((networkRes) => {
          if (networkRes && (networkRes.ok || networkRes.type === "opaque")) {
            const copy = networkRes.clone();
            caches.open(targetCache).then((cache) => cache.put(req, copy).catch(() => {}));
          }
          return networkRes;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});