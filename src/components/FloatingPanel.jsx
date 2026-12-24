import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

function canScroll(target, panel, direction) {
  for (let element = target instanceof HTMLElement ? target : target.parentElement; element; element = element.parentElement) {
    const max = element.scrollHeight - element.clientHeight
    if (max > 1 && /auto|scroll/.test(getComputedStyle(element).overflowY)
      && (direction < 0 ? element.scrollTop > 1 : element.scrollTop < max - 1)) return true
    if (element === panel) break
  }
  return false
}

// Compute floating popover coordinates in getBoundingClientRect() (layout viewport)
// space clamped to the visible viewport so Android soft keyboards never misalign it.
export function computeFloatingPosition({ rect, viewport, scrollerRect, minWidth, maxHeight, align = 'start' }) {
  const left = (viewport?.offsetLeft ?? 0) + 8
  const top = (viewport?.offsetTop ?? 0) + 8
  const right = left + (viewport?.width ?? 1024) - 16
  const bottom = top + (viewport?.height ?? 768) - 16
  const clipTop = Math.max(top, scrollerRect?.top ?? top)
  const clipBottom = Math.min(bottom, scrollerRect?.bottom ?? bottom)
  if (rect.bottom <= clipTop || rect.top >= clipBottom) return null

  const width = Math.min(Math.max(rect.width, minWidth), Math.max(120, right - left))
  const belowStart = Math.max(top, rect.bottom + 6)
  const aboveEnd = Math.min(bottom, rect.top - 6)
  const below = bottom - belowStart
  const above = aboveEnd - top
  // Prefer opening below whenever there is usable space (~3 rows) so fields above stay visible.
  const downwardComfortable = Math.min(maxHeight, 128)
  const upward = below < downwardComfortable && above > below + 24
  const space = upward ? above : below
  if (space < 48) return null

  return {
    left: Math.max(left, Math.min(align === 'end' ? rect.right - width : rect.left, right - width)),
    // Anchor the edge adjacent to the field via transform when upward so we never rely on window.innerHeight.
    top: upward ? aboveEnd : belowStart,
    bottom: undefined,
    transform: upward ? 'translateY(-100%)' : undefined,
    width,
    maxHeight: Math.min(maxHeight, space),
  }
}

export default function FloatingPanel({ open, anchorRef, onDismiss, children, className = '', minWidth = 240, maxHeight = 300, align = 'start', ...props }) {
  const panel = useRef(null)
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  const [position, setPosition] = useState(null)
  useLayoutEffect(() => {
    if (!open) { setPosition(null); return }
    const anchor = anchorRef.current
    const surface = panel.current
    if (!anchor || !surface) return
    let frame
    let touchY
    const measure = () => {
      frame = undefined
      const rect = anchor.getBoundingClientRect()
      const viewport = window.visualViewport
        ? { offsetLeft: window.visualViewport.offsetLeft, offsetTop: window.visualViewport.offsetTop, width: window.visualViewport.width, height: window.visualViewport.height }
        : { offsetLeft: 0, offsetTop: 0, width: window.innerWidth, height: window.innerHeight }
      const scrollerRect = anchor.closest('.entry-form-fields')?.getBoundingClientRect()
      const next = computeFloatingPosition({ rect, viewport, scrollerRect, minWidth, maxHeight, align })
      setPosition(previous => {
        if (!next) return null
        if (previous && Object.keys(next).every(key => next[key] === previous[key])) return previous
        return next
      })
    }
    const update = event => {
      if (event?.type === 'scroll' && event.target instanceof Node && surface.contains(event.target)) return
      if (frame === undefined) frame = requestAnimationFrame(measure)
    }
    const inside = target => anchor.contains(target) || surface.contains(target)
    const outside = event => { if (!inside(event.target)) dismiss.current?.() }
    const keyboard = event => {
      if (event.key !== 'Escape' || !inside(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      if (surface.contains(event.target)) anchor.querySelector('[aria-expanded="true"], input, button')?.focus({ preventScroll: true })
      dismiss.current?.()
    }
    const wheel = event => {
      if (!event.ctrlKey && event.deltaY && !canScroll(event.target, surface, event.deltaY)) event.preventDefault()
    }
    const touchStart = event => {
      touchY = event.touches.length === 1 ? event.touches[0].clientY : undefined
    }
    const touchMove = event => {
      if (touchY === undefined || event.touches.length !== 1) return
      const nextY = event.touches[0].clientY
      const direction = touchY - nextY
      touchY = nextY
      if (direction && event.cancelable && !canScroll(event.target, surface, direction)) event.preventDefault()
    }
    const observer = new ResizeObserver(update)
    observer.observe(anchor)
    const dialog = anchor.closest('[data-active-drawer]')
    if (dialog) observer.observe(dialog)
    dialog?.addEventListener('animationend', update)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', keyboard, true)
    surface.addEventListener('wheel', wheel, { passive: false })
    surface.addEventListener('touchstart', touchStart, { passive: true })
    surface.addEventListener('touchmove', touchMove, { passive: false })
    measure()
    return () => {
      cancelAnimationFrame(frame); observer.disconnect()
      dialog?.removeEventListener('animationend', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', keyboard, true)
      surface.removeEventListener('wheel', wheel)
      surface.removeEventListener('touchstart', touchStart)
      surface.removeEventListener('touchmove', touchMove)
    }
  }, [open, anchorRef, minWidth, maxHeight, align])
  return open ? createPortal(<div ref={panel} {...props} data-positioned={position ? '' : undefined} className={`floating-panel ${className}`} style={position ?? undefined}>{children}</div>, document.body) : null
}
