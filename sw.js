// Nihonify (漢字学習) Service Worker — v9.3 (App v8.0 · Instant Cache-First + Guaranteed Fresh WebView Auto-Update)
const CACHE_NAME = "nihonify-v9.3";
const RUNTIME_CACHE = "nihonify-runtime-v9.0";

const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./strokes-data.js",
  "./icon-192.png",
  "./icon-512.png"
];

const EXTERNAL_PRECACHE = [
  "https://cdn.tailwindcss.com/3.4.17",
  "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js",
  "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then((cache) =>
        Promise.all(STATIC_ASSETS.map((u) => fetch(u, { cache: "no-store" }).then((r) => {
          if (r && r.ok) return cache.put(u, r);
        }).catch(() => {})))
      ),
      caches.open(RUNTIME_CACHE).then((cache) =>
        Promise.all(EXTERNAL_PRECACHE.map((u) => fetch(u, { mode: "cors" }).then((r) => {
          if (r && (r.ok || r.type === "opaque")) return cache.put(u, r);
        }).catch(() => {})))
      )
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME && k !== RUNTIME_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isLiveFirebaseApi(url) {
  const h = url.hostname;
  return (
    h.includes("firestore.googleapis.com") ||
    h.includes("identitytoolkit.googleapis.com") ||
    h.includes("securetoken.googleapis.com") ||
    h.includes("firebaseio.com") ||
    h.includes("firebaseinstallations.googleapis.com") ||
    h.includes("apis.google.com") ||
    h.includes("accounts.google.com") ||
    h.includes("oauth2.googleapis.com")
  );
}

function isCacheableExternal(url) {
  const h = url.hostname;
  return (
    h === "cdn.tailwindcss.com" ||
    h === "fonts.googleapis.com" ||
    h === "fonts.gstatic.com" ||
    (h === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) ||
    h === "kanjiapi.dev" ||
    h === "cdn.jsdelivr.net"
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never intercept live Firebase Auth / Google OAuth / Firestore database calls
  if (isLiveFirebaseApi(url)) return;

  // Never intercept standalone pages like download.html (always load fresh directly from GitHub Pages)
  if (url.origin === self.location.origin && (url.pathname.toLowerCase().endsWith("/download.html") || url.pathname.toLowerCase().endsWith(".apk"))) {
    return;
  }

  // Instant Cache-First + Silent Background Update strictly for main app (/ and /index.html)
  // Serves index.html in <0.5s from local phone cache while refreshing in the background for next open.
  const isMainAppPage =
    url.origin === self.location.origin &&
    (url.pathname.endsWith("/") || url.pathname.endsWith("/index.html"));
  if (isMainAppPage) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const cacheHitPromise = cached ? Promise.resolve(cached) : caches.match("./index.html");
        const bgUpdate = fetch(new Request(req.url, { cache: "no-store" })).then((res) => {
          if (res && res.ok) {
            const c1 = res.clone();
            const c2 = res.clone();
            const c3 = res.clone();
            return caches.open(CACHE_NAME).then((cache) => Promise.all([
              cache.put(req, c1),
              cache.put("./", c2),
              cache.put("./index.html", c3)
            ])).then(() => res).catch(() => res);
          }
          return res;
        }).catch(() => null);

        event.waitUntil(bgUpdate);
        return cacheHitPromise.then((hit) => hit || bgUpdate);
      })
    );
    return;
  }

  // Cache-First with background refresh for local static assets (strokes-data.js, icons, manifest)
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req).then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        }).catch(() => cached);
        return cached || netFetch;
      })
    );
    return;
  }

  // Cache-First for Tailwind CSS, Google Fonts, Firebase JS SDK, KanjiAPI & KanjiVG (100% Airplane-Mode Ready)
  if (isCacheableExternal(url)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req).then((res) => {
          if (res && (res.status === 200 || res.type === "opaque")) {
            const clone = res.clone();
            caches.open(RUNTIME_CACHE).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        }).catch(() => cached);
        return cached || netFetch;
      })
    );
  }
});