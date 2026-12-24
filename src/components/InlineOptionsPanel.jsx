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

    const inside = (target) => anchor.contains(target) || surface.contains(target)
    const outside = (event) => {
      if (!inside(event.target)) dismissRef.current?.()
    }
    const keyboard = (event) => {
      if (event.key !== 'Escape' || !inside(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      if (surface.contains(event.target)) {
        anchor.querySelector('[aria-expanded="true"], input, textarea, button')?.focus({ preventScroll: true })
      }
      dismissRef.current?.()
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

    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', keyboard, true)
    window.visualViewport?.addEventListener('resize', onViewportChange)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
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
