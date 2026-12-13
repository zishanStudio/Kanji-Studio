// Nihonify (漢字学習) Service Worker — v9.4
// Strategy:
//   - index.html / Page Navigation: Network-First (3.5s fast timeout) + Offline Cache Fallback
//     -> Online users always get the latest update on first open (no mid-session reload!).
//     -> Offline or slow-network users open instantly from Cache.
//   - Static Assets (strokes-data.js, manifest.json, fonts, CDN libs): Cache-First + Background Refresh.

const CACHE_NAME = "nihonify-v9.4";
const RUNTIME_CACHE = "nihonify-runtime-v9.4";
const NAV_NETWORK_TIMEOUT_MS = 3500;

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

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    fetch(request, { cache: "no-store" })
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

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

  // 1. HTML / index.html -> Network-First (3.5s timeout) with instant Cache fallback
  if (isHtmlNav) {
    event.respondWith(
      fetchWithTimeout(req, NAV_NETWORK_TIMEOUT_MS)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put("./index.html", copy.clone()).catch(() => {});
              cache.put(req, copy).catch(() => {});
            });
          }
          return networkRes;
        })
        .catch(() =>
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