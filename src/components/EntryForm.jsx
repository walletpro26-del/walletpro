import { useLayoutEffect, useRef } from 'react'

export default function EntryForm({ onSubmit, submitLabel, loading, isSubmitting, editing, children }) {
  const fields = useRef(null)
  useLayoutEffect(() => {
    const scroller = fields.current
    if (!scroller) return
    let frame
    const revealFocusedField = (event) => {
      const field = document.activeElement
      if (!scroller.contains(field) || !field.matches('input:not([type="file"]), textarea, select')) return
      const isTextarea = field.tagName === 'TEXTAREA'
      const isInputEvent = event?.type === 'input'
      const bounds = field.getBoundingClientRect()
      const visible = scroller.getBoundingClientRect()
      const top = visible.top + 6
      const bottom = visible.bottom - 6
      const available = bottom - top
      // Never yank a multi-line textarea back to its top edge while typing near its bottom.
      if (isTextarea && isInputEvent && bounds.bottom <= bottom && bounds.top >= top) return
      if (isTextarea && bounds.height > available) {
        if (event?.type === 'focusin' && bounds.top < top) scroller.scrollTop += bounds.top - top
        return
      }
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight
      // On compact mobile/keyboard viewports, keep comboboxes higher so suggestions open below without hiding fields above.
      if (event?.type === 'focusin' && viewportHeight < 560 && field.getAttribute('role') === 'combobox') {
        const minBelow = Math.min(132, Math.max(0, available - bounds.height - 6))
        if (bottom - bounds.bottom < minBelow && bounds.top > top + 4) {
          scroller.scrollTop += Math.min(bounds.top - top, minBelow - (bottom - bounds.bottom))
          return
        }
      }
      if (bounds.top < top) scroller.scrollTop += bounds.top - top
      else if (bounds.bottom > bottom) scroller.scrollTop += bounds.bottom - bottom
    }
    // Let Chromium finish its keyboard focus scroll and let growing textareas settle.
    const scheduleReveal = (event) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => revealFocusedField(event))
    }
    let lastWidth = scroller.clientWidth
    let lastHeight = scroller.clientHeight
    const observer = new ResizeObserver(() => {
      const nextWidth = scroller.clientWidth
      const nextHeight = scroller.clientHeight
      if (nextWidth === lastWidth && nextHeight === lastHeight) return
      lastWidth = nextWidth
      lastHeight = nextHeight
      scheduleReveal()
    })
    observer.observe(scroller)
    scroller.addEventListener('focusin', scheduleReveal)
    scroller.addEventListener('input', scheduleReveal)
    window.visualViewport?.addEventListener('resize', scheduleReveal)
    window.visualViewport?.addEventListener('scroll', scheduleReveal)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      scroller.removeEventListener('focusin', scheduleReveal)
      scroller.removeEventListener('input', scheduleReveal)
      window.visualViewport?.removeEventListener('resize', scheduleReveal)
      window.visualViewport?.removeEventListener('scroll', scheduleReveal)
    }
  }, [])

  const pendingLabel = isSubmitting ? (editing ? 'Updating…' : 'Saving…') : 'Loading…'
  return (
    <form className="entry-form" onSubmit={onSubmit}>
      <div ref={fields} className="entry-form-fields custom-scrollbar">{children}</div>
      <footer className="entry-form-footer">
        <button type="submit" className="btn-primary" disabled={loading}>
          {loading ? <><i className="fas fa-circle-notch fa-spin" aria-hidden="true" /> {pendingLabel}</> : submitLabel}
        </button>
      </footer>
    </form>
  )
}
