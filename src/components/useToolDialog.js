import { useEffect, useRef } from 'react'

const stack = []
let previousOverflow
let drawerEntry = null
let nextEntry = Date.now()
let returningFromDrawer = false
let watchingHistory = false

function keepDrawerInHistory() {
  if (returningFromDrawer || !stack.length) return
  const current = window.history.state
  if (drawerEntry && current?.walletVibeDrawer === drawerEntry) return
  drawerEntry = ++nextEntry
  const state = { ...current, walletVibeDrawer: drawerEntry }
  if (current?.walletVibeDrawer) window.history.replaceState(state, '')
  else window.history.pushState(state, '')
}

function handleBrowserBack(event) {
  if (returningFromDrawer) {
    returningFromDrawer = false
    event.stopImmediatePropagation()
    keepDrawerInHistory()
    return
  }
  const drawer = stack.at(-1)
  if (!drawer || event.state?.walletVibeDrawer === drawerEntry) return

  event.stopImmediatePropagation()
  drawerEntry = null
  if (stack.length > 1 || !drawer.close.current) keepDrawerInHistory()
  drawer.close.current?.()
}

export default function useToolDialog(onClose, open = true) {
  const ref = useRef(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const previous = document.activeElement
    if (!stack.length) {
      previousOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    const entry = { element: dialog, close }
    stack.push(entry)
    if (!watchingHistory) {
      window.addEventListener('popstate', handleBrowserBack, true)
      watchingHistory = true
    }
    keepDrawerInHistory()
    if (!dialog.contains(previous)) (dialog.querySelector('[data-dialog-focus]') || dialog).focus({ preventScroll: true })
    const keyboard = event => {
      if (stack.at(-1) !== entry || event.target.closest?.('.floating-panel')) return
      if (event.key === 'Escape') {
        // Let a field consume Escape to dismiss its suggestions first.
        if (event.defaultPrevented) return
        event.preventDefault(); close.current?.()
      }
      if (event.key !== 'Tab') return
      const items = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]')].filter(item => item.getClientRects().length)
      const first = items[0], last = items.at(-1)
      if (!first) { event.preventDefault(); return }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', keyboard)
    return () => {
      document.removeEventListener('keydown', keyboard)
      stack.splice(stack.indexOf(entry), 1)
      const activeDialog = stack.at(-1)?.element
      if (!activeDialog) {
        document.body.style.overflow = previousOverflow
        // React can swap one drawer for another in the same commit.
        queueMicrotask(() => {
          if (stack.length || !drawerEntry || window.history.state?.walletVibeDrawer !== drawerEntry) return
          returningFromDrawer = true
          drawerEntry = null
          window.history.back()
        })
      }
      const restore = previous?.isConnected && previous !== document.body && (!activeDialog || activeDialog.contains(previous))
        ? previous
        : activeDialog || document.querySelector('[aria-label="Menu and tools"]')
      restore?.focus({ preventScroll: true })
    }
  }, [open])
  return ref
}
