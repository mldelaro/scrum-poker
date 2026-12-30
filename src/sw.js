// Service worker (hand-written, no deps). The build fills in the version and asset list (see vite.config.ts), so every new build is a new worker and a new cache.
// Strategy: navigations network-first (fallback: cached "/" or "/tutorial"); /assets/* cache-first (content-hashed names); "/" page data network-first.
// Never touched: non-GET, other origins, WebSockets (room and /pitboss), and every other request (APIs, pit boss data): they go straight to the network.
const CACHE = "sp-__VERSION__";
const PAGES = ["/", "/tutorial"]; // pages that work offline (the tutorial needs no server)
const SHELL = [...PAGES, "/favicon.svg", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", ...__ASSETS__];
const DATA = "/__data"; // synthetic key prefix: the client-navigation JSON of a page shares its URL with the HTML
const HDR = { "X-VoidPages": "true", Accept: "application/json" };

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(SHELL);
    await Promise.all(PAGES.map((p) => fetch(p, { headers: HDR }).then((res) => res.ok && !res.redirected && c.put(DATA + p, res)).catch(() => {}))); // best effort: client navigation to a page while offline
  }).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith("sp-") && k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    // Pages loaded from the previous build may ask for chunks that no longer exist: tell them a reload is needed.
    if (old.length) for (const c of await self.clients.matchAll()) c.postMessage("updated");
  })());
});

const put = async (key, res) => { if (res.ok && !res.redirected) await (await caches.open(CACHE)).put(key, res.clone()); return res; };

self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  if (r.mode === "navigate") {
    e.respondWith(fetch(r).then((res) => (PAGES.includes(u.pathname) && !u.search ? put(u.pathname, res) : res)).catch(async () =>
      PAGES.includes(u.pathname) ? (await caches.match(u.pathname)) ?? Response.error() : Response.redirect("/", 302))); // offline room/pit boss URL: land on the cached home
  } else if (u.pathname.startsWith("/assets/")) {
    e.respondWith(caches.match(r).then((hit) => hit ?? fetch(r).then((res) => put(r, res))));
  } else if (PAGES.includes(u.pathname) && r.headers.has("X-VoidPages")) {
    e.respondWith(fetch(r).then((res) => (u.search ? res : put(DATA + u.pathname, res))).catch(async () => (await caches.match(DATA + u.pathname)) ?? Response.error()));
  }
});
