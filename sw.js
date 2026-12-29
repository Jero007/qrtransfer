// A separate cache per deployment path also supports GitHub Pages subdirectories.
const prefix = 'qrtrans:' + self.registration.scope + ':'
const version = prefix + 'af77dee152ba0f88'
const assets = ['./', 'manifest.webmanifest', 'icon.png', 'licenses.txt']
const urls = assets.map((path) => new URL(path, self.registration.scope).href)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(version)
      .then((cache) => cache.addAll(urls.map((url) => new Request(url, { cache: 'reload' })))),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== version) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('message', (event) => {
  if (event.data !== 'check') return
  event.waitUntil(
    (async () => {
      const cache = await caches.open(version)
      const hits = await Promise.all(urls.map((url) => cache.match(url)))
      event.ports[0].postMessage(hits.every(Boolean))
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const url = event.request.mode === 'navigate' ? urls[0] : event.request.url
  if (!urls.includes(url)) return
  event.respondWith(
    caches.open(version).then(async (cache) => (await cache.match(url)) || fetch(event.request)),
  )
})
