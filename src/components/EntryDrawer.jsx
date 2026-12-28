import { useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import useToolDialog from './useToolDialog'

export default function EntryDrawer({
  open,
  title,
  closeLabel = 'Close entry',
  isSubView = false,
  covered = false,
  className = '',
  style,
  onClose,
  touchHandlers,
  children,
}) {
  const dialog = useToolDialog(onClose, open)
  const backdropDownRef = useRef(false)
  const titleId = useId()
  const overlayStyle = covered ? { ...style, opacity: 0, pointerEvents: 'none' } : style

  return open ? createPortal(
    <div className="export-sheet-overlay" style={overlayStyle} aria-hidden={covered || undefined}>
      <div
        className="export-sheet-backdrop"
        aria-hidden="true"
        onPointerDown={(event) => {
          backdropDownRef.current = event.target === event.currentTarget
        }}
        onPointerCancel={() => {
          backdropDownRef.current = false
        }}
        onClick={(event) => {
          const startedOnBackdrop = backdropDownRef.current
          backdropDownRef.current = false
          if (startedOnBackdrop && event.target === event.currentTarget) onClose?.()
        }}
      />
      <section ref={dialog} tabIndex={-1} className={`export-sheet entry-drawer ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} {...(touchHandlers || {})}>
        <header className="export-sheet-header entry-drawer-header">
          <h4 id={titleId}>{title}</h4>
          <button type="button" className="export-sheet-close" aria-label={isSubView ? 'Back' : closeLabel} onClick={onClose}>
            {isSubView ? '←' : '×'}
          </button>
        </header>
        {children}
      </section>
    </div>,
    document.body,
  ) : null
}
