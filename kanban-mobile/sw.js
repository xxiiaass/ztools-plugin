const CACHE = 'kanban-shell-v5'
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './src/styles.css',
  './src/app.js',
  './src/store.js',
  './src/model.js',
  './src/render.js',
  './icon-192.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // 只清理本应用自己的缓存，避免误删同源下其他应用的 Cache Storage
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('kanban-shell-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
      // 新版本接管后重载已打开的页面，让修复立即生效（新 SW 只会 activate 一次，不会循环）
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((client) => client.navigate(client.url))),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== location.origin) return
  if (url.pathname.includes('/api/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put('./index.html', copy))
          return response
        })
        .catch(() => caches.match('./index.html')),
    )
    return
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((hit) => {
      const network = fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      }).catch(() => hit)
      if (hit) {
        event.waitUntil(network.catch(() => {}))
        return hit
      }
      return network
    }),
  )
})
