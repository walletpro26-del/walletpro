import { useId } from 'react'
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
  children,
}) {
  const dialog = useToolDialog(onClose, open)
  const titleId = useId()
  const overlayStyle = covered ? { ...style, opacity: 0, pointerEvents: 'none' } : style

  return open ? createPortal(
    <div className="export-sheet-overlay" style={overlayStyle} aria-hidden={covered || undefined}>
      <div className="export-sheet-backdrop" aria-hidden="true" onClick={onClose} />
      <section ref={dialog} tabIndex={-1} className={`export-sheet entry-drawer ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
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
