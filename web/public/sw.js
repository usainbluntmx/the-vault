// THE VAULT service worker.
// Caches the app shell and static assets only. Same-origin GETs. It never
// touches the chain: RPC, ER endpoints, price feeds and /api are not ours.
const VERSION = "the-vault-v3";
const SHELL = "/";
const PRECACHE = [
  SHELL,
  "/play",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png",
];
const STATIC = /\.(?:js|css|woff2?|png|svg|ico|webp)$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Third party (RPC, MagicBlock router, feeds, fonts CDN) goes straight to the network.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Navigations: network first, cached page (or shell) when offline.
  if (req.mode === "navigate") {
    const key = url.pathname === "/play" ? "/play" : SHELL;
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(key, copy));
          return res;
        })
        .catch(() =>
          caches
            .match(key)
            .then((hit) => hit ?? caches.match(SHELL))
            .then((hit) => hit ?? Response.error()),
        ),
    );
    return;
  }

  // Static assets: cache first, then network, and store what we fetch.
  if (url.pathname.startsWith("/_next/static/") || STATIC.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok && res.type === "basic") {
              const copy = res.clone();
              caches.open(VERSION).then((cache) => cache.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
