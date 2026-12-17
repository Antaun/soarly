// Minimal PWA service worker — network-first for same-origin navigation/assets, never intercepts cross-origin or /api/*
const CACHE_NAME = 'soarly-shell-v4'
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest?v=2',
  '/icons/icon.svg?v=2',
  '/icons/icon-192.png?v=2',
  '/icons/icon-512.png?v=2',
  '/icons/icon-192-maskable.png?v=2',
  '/icons/icon-512-maskable.png?v=2',
  '/icons/soarly-wordmark-on-dark.svg',
  '/icons/soarly-wordmark-on-light.svg',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {}),
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)

  // Never intercept cross-origin requests (e.g. gstatic airline logos, Google Fonts),
  // API calls, SSE streams, or non-GET requests
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return
  }

  // Network-first with cache fallback for offline resilience
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && url.origin === self.location.origin && !url.pathname.startsWith('/api/')) {
          const copy = res.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {})
        }
        return res
      })
      .catch(() => caches.match(req)),
  )
})
