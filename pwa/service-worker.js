/* global self, caches, build */
const cachePrefix = 'dado-public-shell-'
const cacheName = `${cachePrefix}${build.version}`
const assets = new Map(build.assets)
const routes = new Set(build.routes)

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const existed = await caches.has(cacheName)
    const cache = await caches.open(cacheName)
    // addAll is atomic. A bad or partially deployed build leaves the active shell intact.
    try {
      await cache.addAll(Array.from(assets, ([path, integrity]) => new Request(new URL(path, self.location.origin), {
        credentials: 'omit',
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        integrity,
      })))
    } catch (error) {
      if (!existed) await caches.delete(cacheName)
      throw error
    }
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const older = (await caches.keys()).filter((name) => name.startsWith(cachePrefix) && name !== cacheName)
    // Keep one previous generation for old documents still loading a hashed chunk.
    await Promise.all(older.slice(0, -1).map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  if (event.data === 'dado:activate-update') event.waitUntil(self.skipWaiting())
})

async function fromShell(path, request) {
  const cache = await caches.open(cacheName)
  const response = await cache.match(new URL(path, self.location.origin), { ignoreVary: true })
  return response ?? fetch(request)
}

async function previousAsset(request) {
  const previous = (await caches.keys()).find((name) => name.startsWith(cachePrefix) && name !== cacheName)
  if (previous) {
    const response = await caches.match(request, { cacheName: previous, ignoreVary: true })
    if (response) return response
  }
  return fetch(request)
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin
    || request.headers.has('authorization') || request.headers.has('apikey') || request.headers.has('range')) return

  if (request.mode === 'navigate') {
    const path = url.pathname.replace(/\/+$/, '') || '/'
    // Pairing and recovery parameters stay in the page URL, never in a cache key or install fetch.
    if (routes.has(path)) event.respondWith(fromShell('/index.html', request))
    return
  }

  // No runtime cache writes. API calls and other unlisted requests remain on the network.
  if (url.search || !request.destination) return
  if (assets.has(url.pathname) && url.pathname !== '/index.html') {
    event.respondWith(fromShell(url.pathname, request))
  } else if (/^\/assets\/[^/]+-[\w-]{8,}\.(?:js|css)$/.test(url.pathname)
    && ['script', 'style'].includes(request.destination)) {
    event.respondWith(previousAsset(request))
  }
})

function dailyPath(value) {
  if (value === '/daily') return value
  const date = typeof value === 'string' && /^\/daily\?date=(\d{4}-\d{2}-\d{2})$/.exec(value)?.[1]
  if (!date || date.startsWith('0000')) return '/daily'
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? `/daily?date=${date}` : '/daily'
}

self.addEventListener('push', (event) => {
  let payload
  try {
    payload = event.data?.json()
  } catch {
    // An unreadable payload still gets a generic, visible notification.
  }
  const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title : 'DADO'
  const body = typeof payload?.body === 'string' && payload.body.trim()
    ? payload.body : 'Otvori DADO da pogledaš obaveze.'
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/icon-192.png',
    data: { url: dailyPath(payload?.url) },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(dailyPath(event.notification.data?.url), self.location.origin)
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const matching = windows.find((client) => client.url === target.href)
    // Leave admin, recovery, demo and pairing flows alone.
    const overview = windows.find((client) => {
      const url = new URL(client.url)
      return url.origin === target.origin && ['/', '/daily'].includes(url.pathname)
        && !url.hash && (!url.search || (url.pathname === '/daily' && dailyPath(url.pathname + url.search) !== '/daily'))
    })
    try {
      if (matching) return await matching.focus()
      const navigated = await overview?.navigate(target.href)
      if (navigated) return await navigated.focus()
    } catch {
      // The window can close between matching and focusing it.
    }
    return self.clients.openWindow(target.href)
  })())
})

self.addEventListener('pushsubscriptionchange', (event) => {
  // Only a paired page has the credentials to reconcile the subscription.
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((windows) => {
    for (const client of windows) client.postMessage('dado:push-subscription-changed')
  }))
})
