import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export default function InlineOptionsPanel({ open, anchorRef, containerRef, onDismiss, className = '', children }) {
  const panelRef = useRef(null)
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss

  useLayoutEffect(() => {
    if (!open) return
    const anchor = anchorRef?.current
    const surface = panelRef.current
    if (!anchor || !surface) return

    let pendingDismiss = false
    let pointerDownInside = false
    let pendingTimer = null

    const clearPending = () => {
      pendingDismiss = false
      if (pendingTimer !== null) {
        clearTimeout(pendingTimer)
        pendingTimer = null
      }
    }

    const dismiss = () => {
      clearPending()
      pointerDownInside = false
      dismissRef.current?.()
    }

    const inside = (target) => anchor.contains(target) || surface.contains(target)

    const onPointerDown = (event) => {
      if (inside(event.target)) {
        pointerDownInside = true
        clearPending()
        return
      }
      pointerDownInside = false
      pendingDismiss = true
    }

    const onPointerUp = () => {
      if (!pendingDismiss) return
      // Fallback for native controls (Android <select>/date pickers) or non-interactive taps that omit click.
      if (pendingTimer !== null) clearTimeout(pendingTimer)
      pendingTimer = setTimeout(() => {
        if (pendingDismiss) dismiss()
      }, 150)
    }

    const onPointerCancel = () => {
      pointerDownInside = false
      clearPending()
    }

    const onClick = (event) => {
      if (inside(event.target)) {
        pointerDownInside = false
        clearPending()
        return
      }
      if (pointerDownInside) {
        pointerDownInside = false
        clearPending()
        return
      }
      // Collapse after click lands so the bottom-anchored drawer never shifts onto its backdrop mid-tap.
      dismiss()
    }

    const onFocusIn = (event) => {
      if (inside(event.target)) return
      // Defer dismissal during an active pointer tap; dismiss immediately for keyboard Tab navigation.
      if (pendingDismiss) return
      dismiss()
    }

    const keyboard = (event) => {
      if (event.key !== 'Escape' || !inside(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      if (surface.contains(event.target)) {
        anchor.querySelector('[aria-expanded="true"], input, textarea, button')?.focus({ preventScroll: true })
      }
      dismiss()
    }

    const reveal = () => {
      const scroller = anchor.closest('.entry-form-fields')
      if (!scroller) return
      const sRect = scroller.getBoundingClientRect()
      const aRect = anchor.getBoundingClientRect()
      const pRect = surface.getBoundingClientRect()
      const topLimit = sRect.top + 6
      const bottomLimit = sRect.bottom - 6
      // Keep the active field fully visible, and reveal as many rows directly beneath it as fit.
      if (pRect.bottom > bottomLimit) {
        const needed = pRect.bottom - bottomLimit
        const maxShift = Math.max(0, aRect.top - topLimit)
        scroller.scrollTop += Math.min(needed, maxShift)
      } else if (aRect.top < topLimit) {
        scroller.scrollTop += aRect.top - topLimit
      }
    }

    let frame = requestAnimationFrame(reveal)
    const onViewportChange = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(reveal)
    }

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerCancel, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('keydown', keyboard, true)
    window.visualViewport?.addEventListener('resize', onViewportChange)
    return () => {
      clearPending()
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerCancel, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('keydown', keyboard, true)
      window.visualViewport?.removeEventListener('resize', onViewportChange)
    }
  }, [open, anchorRef, containerRef])

  if (!open) return null
  const content = (
    <div ref={panelRef} className={`entry-options-inline ${className}`}>
      {children}
    </div>
  )
  return containerRef?.current ? createPortal(content, containerRef.current) : content
}
