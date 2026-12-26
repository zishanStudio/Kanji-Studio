// Nihonify Service Worker v9.9 (Instant No-Cache HTML Updates + Offline Fallback + APK Bypass)
// Bypasses GitHub Pages 10-min HTTP disk cache on HTML navigations so every push shows immediately!

const CACHE_NAME = "nihonify-v9.9";
const RUNTIME_CACHE = "nihonify-runtime-v9.9";
const NAV_NETWORK_TIMEOUT_MS = 8000;

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./strokes-data.js"
];

const BYPASS_HOSTS = [
  "firestore.googleapis.com",
  "identitytoolkit.googleapis.com",
  "securetoken.googleapis.com",
  "accounts.google.com",
  "firebaseinstallations.googleapis.com",
  "fcmregistrations.googleapis.com"
];

function shouldBypass(url) {
  return BYPASS_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith("." + host));
}

function fetchFreshWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Network timeout")), timeoutMs);
    fetch(request, { cache: "no-store" }).then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          CORE_ASSETS.map((asset) =>
            fetch(asset, { cache: "no-store" })
              .then((res) => (res && res.ok ? cache.put(asset, res.clone()) : null))
              .catch(() => {})
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME && key !== RUNTIME_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  if (shouldBypass(url)) return;

  // Never intercept APK downloads or download.html so native browser downloads start instantly
  if (url.pathname.toLowerCase().endsWith(".apk") || url.pathname.toLowerCase().endsWith("/download.html")) {
    return;
  }

  const isNavigation =
    request.mode === "navigate" ||
    (request.headers.get("accept") || "").includes("text/html");

  if (isNavigation) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          // cache: "no-store" bypasses GitHub Pages' 10-minute browser HTTP disk cache!
          const networkRes = await fetchFreshWithTimeout(request, NAV_NETWORK_TIMEOUT_MS);
          if (networkRes && networkRes.ok && url.origin === self.location.origin) {
            event.waitUntil(cache.put(request, networkRes.clone()).catch(() => {}));
          }
          return networkRes;
        } catch (err) {
          event.waitUntil(
            fetch(request, { cache: "no-store" })
              .then((res) => {
                if (res && res.ok && url.origin === self.location.origin) {
                  return cache.put(request, res.clone());
                }
              })
              .catch(() => {})
          );
          const cached = (await cache.match(request)) || (await cache.match("./index.html")) || (await cache.match("./"));
          if (cached) return cached;
          throw err;
        }
      })()
    );
    return;
  }

  // Same-origin static assets: Cache-First with background refresh
  if (url.origin === self.location.origin) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        const bgUpdate = fetch(request)
          .then(async (res) => {
            if (res && res.ok) {
              const runtime = await caches.open(RUNTIME_CACHE);
              await runtime.put(request, res.clone());
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(bgUpdate);
          return cached;
        }
        const netRes = await bgUpdate;
        if (netRes) return netRes;
        return new Response("", { status: 504, statusText: "Offline" });
      })()
    );
  }
});