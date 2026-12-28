import React from 'react'
import ReactDOM from 'react-dom/client'
import BootShell from './components/BootShell.jsx'
import CustomDialogModal from './components/CustomDialogModal'
import './styles.css'
import { observeMobileViewport } from './utils/mobileViewport'
const stopViewportObserver = observeMobileViewport()
if (import.meta.hot) import.meta.hot.dispose(stopViewportObserver)

// Defer external webfont & icon stylesheets until after first paint so they never
// compete with cold-start App Lock rendering or biometric launch on mobile.
const injectDeferredStyles = () => {
  for (const href of [
    'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css',
  ]) {
    if (!document.querySelector(`link[rel="stylesheet"][href="${href}"]`)) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = href
      link.crossOrigin = 'anonymous'
      document.head.appendChild(link)
    }
  }
}
if (typeof window.requestIdleCallback === 'function') {
  window.requestIdleCallback(injectDeferredStyles, { timeout: 600 })
} else {
  setTimeout(injectDeferredStyles, 150)
}




const PRELOAD_RELOAD_KEY = 'wv_preload_reload_at'

// Recover cleanly if an older open tab tries to lazy-load a chunk removed by a newer deployment.
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || 0)
    if (Date.now() - last < 60_000) return
    sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()))
  } catch {
    return
  }
  event.preventDefault()
  const url = new URL(window.location.href)
  url.searchParams.set('wv_r', String(Date.now()))
  const cleanCaches = 'caches' in window
    ? caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('walletvibe-cache-')).map((k) => caches.delete(k)))).catch(() => {})
    : Promise.resolve()
  cleanCaches.finally(() => window.location.replace(url.toString()))
})

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/service-worker.js', { updateViaCache: 'none' })
      .then((reg) => {
        // Proactively check for new app deployments whenever the app returns to foreground.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {})
          }
        })
      })
      .catch(() => {})
  })
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BootShell />
    <CustomDialogModal />
  </React.StrictMode>,
)
