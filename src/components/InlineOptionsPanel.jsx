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
    let switchingSibling = false
    let pointerDownInside = false
    let pendingTimer = null

    const clearPending = () => {
      pendingDismiss = false
      switchingSibling = false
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

    const isSiblingComboboxTarget = (target) => {
      if (!containerRef?.current || !(target instanceof Element)) return false
      if (target.closest('button:not(.dropdown-toggle)')) return false
      const anchorRow = anchor.closest('.entry-field-row')
      const targetField = target.closest('.entry-field')
      if (!anchorRow || !targetField || targetField === anchor.closest('.entry-field')) return false
      return targetField.closest('.entry-field-row') === anchorRow && Boolean(targetField.querySelector('[role="combobox"]'))
    }

    const onPointerDown = (event) => {
      if (inside(event.target)) {
        pointerDownInside = true
        clearPending()
        return
      }
      pointerDownInside = false
      if (isSiblingComboboxTarget(event.target)) {
        clearPending()
        switchingSibling = true
        return
      }
      switchingSibling = false
      pendingDismiss = true
    }

    const onPointerUp = () => {
      if (switchingSibling) {
        // Safety cleanup in case the pointer lifted off-target and no click fires.
        if (pendingTimer !== null) clearTimeout(pendingTimer)
        pendingTimer = setTimeout(() => {
          if (switchingSibling) dismiss()
        }, 500)
        return
      }
      if (!pendingDismiss) return
      // Fallback for native controls (Android <select>/date pickers) or non-interactive taps that omit click.
      if (pendingTimer !== null) clearTimeout(pendingTimer)
      pendingTimer = setTimeout(() => {
        if (pendingDismiss) dismiss()
      }, 400)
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
      if (switchingSibling || isSiblingComboboxTarget(event.target)) {
        // Let the sibling combobox open in the same React commit so the shared tray never collapses mid-switch.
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
      if (switchingSibling) return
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
      if (pRect.bottom > bottomLimit + 1) {
        const needed = pRect.bottom - bottomLimit
        const maxShift = Math.max(0, aRect.top - topLimit)
        const delta = Math.min(needed, maxShift)
        if (delta > 1) scroller.scrollTop += delta
      } else if (aRect.top < topLimit - 1) {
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
