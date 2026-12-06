// Service worker: permite abrir el sistema sin señal (vendedor en ruta).
// Solo guarda la aplicación (HTML, JS, CSS). Los datos de la ruta los guarda
// la propia app y las ventas viajan en su cola; la API nunca se guarda aquí.
const CACHE = 'aticama-app-v1'

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', '/index.html'])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(claves => Promise.all(claves.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  // Páginas: primero la red (versión nueva); sin señal, la última guardada
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => { const copia = res.clone(); caches.open(CACHE).then(c => c.put('/index.html', copia)); return res })
        .catch(() => caches.match('/index.html')),
    )
    return
  }

  // Archivos de la app (llevan huella en el nombre): primero el guardado
  if (url.pathname.startsWith('/assets/') || /\.(js|css|svg|png|ico|woff2?)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(guardado => guardado || fetch(req).then(res => {
        if (res.ok) { const copia = res.clone(); caches.open(CACHE).then(c => c.put(req, copia)) }
        return res
      })),
    )
  }
})
