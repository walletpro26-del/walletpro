/* WalletVibe Service Worker
   - Network-first with cache fallback for static assets
   - Version detection: polls /version.json and notifies clients on change
   - Posts SW_UPDATED message to all clients when a new SW activates
*/

const CACHE_NAME = 'walletvibe-cache-v73'
const VERSION_KEY = 'wv-deployed-version'

function extractShellAssetUrls(html) {
  const urls = new Set()
  const re = /(?:src|href)=["'](\/assets\/[^"']+\.(?:js|mjs|css))["']/g
  let match
  while ((match = re.exec(html)) !== null) {
    urls.add(match[1])
  }
  return Array.from(urls)
}

// On install — cache fresh shell HTML and its core hashed JS/CSS bundles so the
// very first cold open after an update renders instantaneously (including App Lock).
self.addEventListener('install', (event) => {
  self.skipWaiting() // activate immediately
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const response = await fetch('/', { cache: 'reload' })
      if (response && response.ok) {
        const html = await response.clone().text()
        await cache.put('/', response)
        const assets = extractShellAssetUrls(html)
        await Promise.allSettled(
          assets.map(async (assetUrl) => {
            const res = await fetch(assetUrl, { credentials: 'same-origin' })
            const type = (res.headers.get('content-type') || '').toLowerCase()
            if (res.ok && res.type === 'basic' && !type.includes('text/html')) {
              await cache.put(assetUrl, res)
            }
          })
        )
      }
    }).catch(() => {})
  )
})

// On activate — clean old caches, check version, notify clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Clean old caches
      const keys = await caches.keys()
      await Promise.all(
        keys.filter((k) => k.startsWith('walletvibe-cache-') && k !== CACHE_NAME).map((k) => caches.delete(k))
      )
      // Claim clients
      await self.clients.claim()

      // Notify all clients that SW updated
      const allClients = await self.clients.matchAll({ includeUncontrolled: true })
      allClients.forEach((client) =>
        client.postMessage({ type: 'SW_ACTIVATED' })
      )

      // Check version.json for app content updates
      try {
        const res = await fetch('/version.json?t=' + Date.now(), { cache: 'no-store' })
        if (res.ok) {
          const { version } = await res.json()
          const stored = await getStoredVersion()
          if (stored && stored !== version) {
            // New app version deployed — notify clients
            allClients.forEach((client) =>
              client.postMessage({ type: 'APP_UPDATED', version })
            )
          }
          await storeVersion(version)
        }
      } catch (_) {}
    })()
  )
})

// Fetch handler — network first, cache fallback for same-origin requests only
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)

  // Don't intercept cross-origin / third-party requests (Firebase, Razorpay, Fonts, CDNs)
  // Browser loads them natively according to style-src, font-src, img-src, etc.
  if (url.origin !== self.location.origin) return

  // Android association and other well-known documents are origin metadata.
  if (url.pathname.startsWith('/.well-known/')) return

  // Release checks and Android installers must come from the website.
  if (url.pathname === '/version.json' || url.pathname.startsWith('/downloads/')) return

  // Authenticated endpoints must never enter a shared browser cache.
  if (url.pathname.startsWith('/.netlify/') || url.pathname.startsWith('/api/') || req.headers.has('Authorization')) return

  // Vite filenames contain content hashes: unchanged assets need no network round trip.
  // Never cache SPA HTML fallbacks returned for stale chunk URLs after a deployment.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME)
      const cached = await cache.match(req)
      if (cached) return cached
      const response = await fetch(req)
      const contentType = (response.headers.get('content-type') || '').toLowerCase()
      if (response.ok && response.type === 'basic' && !contentType.includes('text/html')) {
        await cache.put(req, response.clone())
      }
      return response
    })())
    return
  }

  if (req.mode !== 'navigate' && !/\.(png|ico|svg|webmanifest)$/.test(url.pathname)) return

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME)
      const cached = await cache.match(req) || await cache.match('/')
      const networkPromise = fetch(req.url, { cache: 'no-store', credentials: 'same-origin' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone()
            cache.put('/', copy).catch(() => {})
          }
          return res
        })
        .catch(() => null)
      if (typeof event.waitUntil === 'function') event.waitUntil(networkPromise)

      // Explicit update reloads (?wv_r=...) and cold first visits must wait for fresh HTML.
      if (!cached || url.searchParams.has('wv_r')) {
        return (await networkPromise) || cached || new Response('Offline', { status: 503 })
      }

      // Return the cached shell immediately for fast app launch while networkPromise refreshes '/' in the background.
      return cached
    })())
    return
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && url.origin === self.location.origin) {
          const copy = res.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {})
        }
        return res
      })
      .catch(async () => (await caches.match(req)) || new Response('Offline', { status: 503 }))
  )
})

// Notification Click Handler (works even when app is closed)
self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  const targetUrl = event.notification.data?.url || '/?action=subscription'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // If a window is already open, focus it and navigate
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          if ('navigate' in client) {
            client.navigate(targetUrl)
          }
          return client.focus()
        }
      }
      // Otherwise open a new window
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
    })
  )
})

// Periodic version check & immediate activation messages from app
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  } else if (event.data?.type === 'CHECK_VERSION') {
    checkAndNotifyVersion(event.source)
  }
})

async function checkAndNotifyVersion(client) {
  try {
    const res = await fetch('/version.json?t=' + Date.now(), { cache: 'no-store' })
    if (!res.ok) return
    const { version } = await res.json()
    const stored = await getStoredVersion()
    if (stored && stored !== version) {
      const target = client || (await self.clients.matchAll({ includeUncontrolled: true }))[0]
      if (target) target.postMessage({ type: 'APP_UPDATED', version })
      await storeVersion(version)
    } else if (!stored) {
      await storeVersion(version)
    }
  } catch (_) {}
}

// IDB-lite: store version in Cache Storage metadata
async function getStoredVersion() {
  try {
    const cache = await caches.open('wv-meta')
    const res = await cache.match('/__version')
    if (!res) return null
    return await res.text()
  } catch { return null }
}

async function storeVersion(v) {
  try {
    const cache = await caches.open('wv-meta')
    await cache.put('/__version', new Response(v, { headers: { 'Content-Type': 'text/plain' } }))
  } catch {}
}
