{% load static %}/* SirBrams Tech Solutions service worker.
 *
 * Rendered by Django, so the static file URLs below carry the same hashed file
 * names the pages use. Whenever a static file changes, this file changes too, and
 * the browser installs the update by itself. Bump VERSION to flush the page and
 * media caches (for example after a big content change).
 *
 * Strategies
 *   pages   : network first, saved copy if the network is slow or down, then /offline/
 *   static  : cache first (hashed file names never change)
 *   media   : stale while revalidate (portfolio uploads)
 *   fonts   : stale while revalidate (Google Fonts)
 *   never cached: /admin/, form posts, analytics, anything else cross-origin
 */
const VERSION = 'v5';
const PREFIX = 'sirbrams-';
const STATIC_CACHE = PREFIX + 'static-' + VERSION;
const PAGES_CACHE = PREFIX + 'pages-' + VERSION;
const MEDIA_CACHE = PREFIX + 'media-' + VERSION;
const FONT_CACHE = PREFIX + 'fonts-' + VERSION;
const CURRENT = [STATIC_CACHE, PAGES_CACHE, MEDIA_CACHE, FONT_CACHE];

const OFFLINE_URL = "{% url 'offline' %}";

// Must succeed or the install fails.
const REQUIRED = [OFFLINE_URL];

// Nice to have: a failure here never blocks the install.
const PRECACHE = [
  "{% static 'assets/img/SirBrams.png' %}",
  "{% static 'assets/img/pwa/icon-192.png' %}",
  "{% static 'assets/img/pwa/icon-512.png' %}",
  "{% static 'assets/css/sb.css' %}",
  "{% static 'assets/css/pwa.css' %}",
  "{% static 'assets/js/sb.js' %}",
  "{% static 'assets/js/pwa.js' %}",
  "{% static 'assets/files/bootstrap-icons/bootstrap-icons.css' %}",
  "{% static 'assets/files/bootstrap-icons/fonts/bootstrap-icons.woff2' %}",
  "{% url 'index' %}",
  "{% url 'about' %}",
  "{% url 'service' %}",
  "{% url 'portfolio' %}",
  "{% url 'contact' %}"
];

// Only these public pages are saved for offline use.
const CACHEABLE_PAGES = [
  "{% url 'index' %}",
  "{% url 'about' %}",
  "{% url 'service' %}",
  "{% url 'portfolio' %}",
  "{% url 'contact' %}"
];

const MEDIA_LIMIT = 60;
const NAV_TIMEOUT_WITH_COPY = 5000;   // use the saved page if the network is slower than this
const NAV_TIMEOUT_NO_COPY = 25000;    // no saved page: be patient (free hosts can take a while to wake up)

/* ------------------------------------------------------------------ install */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll(REQUIRED);
    await Promise.allSettled(PRECACHE.map(async (url) => {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (res.ok) {
        const isPage = CACHEABLE_PAGES.includes(url);
        await (await caches.open(isPage ? PAGES_CACHE : STATIC_CACHE)).put(url, res);
      }
    }));
  })());
  // No skipWaiting here on purpose: an update waits until the visitor taps
  // "Refresh" in the page (see pwa.js), so nobody gets a half-old, half-new page.
});

/* ----------------------------------------------------------------- activate */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((n) => n.startsWith(PREFIX) && !CURRENT.includes(n))
      .concat(names.filter((n) => n.startsWith('sirbrams-pwa-')))   // the old v4 cache
      .map((n) => caches.delete(n)));
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch (e) { /* not supported */ }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

/* -------------------------------------------------------------------- fetch */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin) {
    if (url.pathname.startsWith('/admin') || url.pathname === '/sw.js') return;

    if (req.mode === 'navigate') {
      event.respondWith(handleNavigation(event));
    } else if (url.pathname.startsWith('/static/')) {
      event.respondWith(cacheFirst(req, STATIC_CACHE));
    } else if (url.pathname.startsWith('/media/')) {
      event.respondWith(staleWhileRevalidate(req, MEDIA_CACHE, MEDIA_LIMIT));
    }
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(req, FONT_CACHE, 30));
  }
  // every other cross-origin request (analytics, embeds) goes straight to the network
});

/* ---------------------------------------------------------------- strategies */
function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function handleNavigation(event) {
  const req = event.request;
  const pages = await caches.open(PAGES_CACHE);
  const saved = await pages.match(req, { ignoreSearch: true });

  try {
    const network = (async () => (await event.preloadResponse) || fetch(req))();
    const res = await Promise.race([network, timeout(saved ? NAV_TIMEOUT_WITH_COPY : NAV_TIMEOUT_NO_COPY)]);
    event.waitUntil(savePage(pages, req, res.clone()));
    return res;
  } catch (err) {
    return saved || (await caches.match(OFFLINE_URL)) || Response.error();
  }
}

// Save a page copy, but never one that shows a one-off flash message
// (for example "Message sent"), so it cannot reappear later while offline.
async function savePage(cache, req, res) {
  try {
    const path = new URL(req.url).pathname;
    if (!res.ok || res.redirected || !CACHEABLE_PAGES.includes(path)) return;
    const html = await res.clone().text();
    if (html.includes('data-level=')) return;
    await cache.put(new Request(path), res);
  } catch (e) { /* ignore */ }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req, cacheName, limit) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  const refresh = fetch(req).then((res) => {
    if (res.ok || res.type === 'opaque') {
      cache.put(req, res.clone()).then(() => trim(cache, limit));
    }
    return res;
  }).catch(() => null);
  return hit || (await refresh) || Response.error();
}

async function trim(cache, limit) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
}
