import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import CustomDialogModal from './components/CustomDialogModal'
import './styles.css'
import { observeMobileViewport } from './utils/mobileViewport'
const stopViewportObserver = observeMobileViewport()
if (import.meta.hot) import.meta.hot.dispose(stopViewportObserver)

// Load external webfont & icon stylesheets without inline onload handlers (enables strict CSP script-src)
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




if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/service-worker.js', { updateViaCache: 'none' })
      .catch(() => {})
  })
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
    <CustomDialogModal />
  </React.StrictMode>,
)
