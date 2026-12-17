// Service worker: lets the installed app (and the website) open without a connection.
//
// Network first: every visit asks the website for the latest page and games, so updates show up on the
// next open. The saved copy is used only when the network fails or takes more than 4 seconds.
// Card scans (img/cards/…, our own resized copies, see tools/cache_card_images.py) are the exception: cache first, in
// their own cache (IMG_CACHE) that survives VERSION bumps, because a scan never changes once made. That cache is capped at
// IMG_MAX entries (oldest dropped first); the whole set of small + large scans fits. If you ever re-make an existing
// card's scan under the same file name, bump IMG_CACHE so visitors drop their saved copy.
// The Google Sheet and other sites are never touched here; the page keeps its own copy of the last
// sheet it read (fc-sheet-cache in localStorage).
//
// This site shares tomfilbey.github.io (and so its Cache Storage) with other apps, such as Rising Sun and Scythe.
// Only caches named "fc-…" belong to this app; never delete anything else.
//
// Changed the list of files below? Bump VERSION so old copies are cleared.
const PREFIX = "fc-";
const VERSION = PREFIX + "v17";
const IMG_CACHE = PREFIX + "img-v1";
const IMG_MAX = 2600;   // ~1,030 cards × 2 sizes today, with room to grow
const CORE = [
  "./",
  "index.html",
  "data/events.json",
  "data/cube.json",
  "data/trophies.json",
  "data/cardtext.json",
  "data/images.json",
  "data/sheet.json",
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/favicon.svg",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];
const WAIT_MS = 4000;   // slow signal at the card shop: fall back to the saved copy after this long

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(CORE.map(u => c.add(new Request(u, { cache: "reload" })).catch(() => {})))));
  self.skipWaiting();
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== VERSION && k !== IMG_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // the sheet, GitHub, anything else: straight to the network
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;   // another app on this domain
  if (url.pathname.includes("/img/cards/")) { e.respondWith(scanFirst(req, e)); return; }
  e.respondWith(networkFirst(req, e));
});

// card scans: the saved copy if we have one, else the network (saved when it's a good same-site answer; a 404 isn't
// saved, so the page can fall back to pkmncards and a later deploy can still fill the gap)
let imgPuts = 0;
// Never let the cache break a scan: any cache trouble falls through to a plain network fetch.
async function scanFirst(req, e) {
  let cache = null;
  try {
    cache = await caches.open(IMG_CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
  } catch {}
  const res = await fetch(req);
  if (cache && res.ok && res.type === "basic") {
    const save = cache.put(req, res.clone()).then(() => ++imgPuts % 50 === 0 && trimScans(cache)).catch(() => {});
    try { e.waitUntil(save); } catch {}
  }
  return res;
}
async function trimScans(cache) {
  const keys = await cache.keys();   // oldest first
  await Promise.all(keys.slice(0, Math.max(0, keys.length - IMG_MAX)).map(k => cache.delete(k)));
}

async function networkFirst(req, e) {
  const cache = await caches.open(VERSION);
  const net = fetch(req).then(res => {
    if (res.ok && res.type === "basic") e.waitUntil(cache.put(req, res.clone()));
    return res;
  });
  net.catch(() => {});   // handled below; this only stops a late failure being reported twice
  const saved = async () => (await cache.match(req, { ignoreSearch: true }))
    || (req.mode === "navigate" ? (await cache.match("./")) || cache.match("index.html") : undefined);
  let timer;
  const slow = new Promise(resolve => { timer = setTimeout(() => saved().then(r => r && resolve(r)), WAIT_MS); });
  try {
    return await Promise.race([net, slow]);
  } catch (err) {
    const r = await saved();
    if (r) return r;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
