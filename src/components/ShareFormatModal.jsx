import useToolDialog from './useToolDialog'
import { createPortal } from 'react-dom'
import { shareViaWhatsApp, shareViaEmail } from '../utils/pdfShareUtils'

export default function ShareFormatModal({
  isOpen,
  onClose,
  channel = 'whatsapp', // 'whatsapp' | 'email'
  targetContact = '',   // phone or email
  item = null,          // single transaction
  person = '',          // person name
  personData = null,    // person summary object
  normalizeFn = null,
}) {
  const dialogRef = useToolDialog(onClose, isOpen)
  if (!isOpen) return null

  const isWhatsApp = channel === 'whatsapp'
  const titleName = person || item?.person || item?.category || 'Record'

  const handleSelectFormat = (format) => {
    onClose()
    if (isWhatsApp) {
      shareViaWhatsApp({
        phone: targetContact,
        item,
        person,
        personData,
        normalizeFn,
        format,
      })
    } else {
      shareViaEmail({
        email: targetContact,
        item,
        person,
        personData,
        normalizeFn,
        format,
      })
    }
  }

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 99999 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Share format"
        className="modal-card card-premium"
        style={{ maxWidth: 360, width: '90%', padding: '18px 20px', position: 'relative', zIndex: 2 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                background: 'var(--accent-50)',
                border: '1px solid var(--accent-200)',
                color: isWhatsApp ? 'var(--fin-positive)' : 'var(--accent-700)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 15,
                flexShrink: 0,
              }}
            >
              <i className={isWhatsApp ? 'fab fa-whatsapp' : 'fas fa-envelope'} aria-hidden="true" />
            </div>
            <div>
              <h3 style={{ fontSize: 14, fontWeight: 750, margin: 0, color: 'var(--text-primary)' }}>
                Share via {isWhatsApp ? 'WhatsApp' : 'Email'}
              </h3>
              <p style={{ fontSize: 11.5, color: 'var(--text-muted)', margin: 0 }}>
                {titleName}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="export-sheet-close"
            aria-label="Close share options"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 12px', fontWeight: 500 }}>
          Choose a format to share this statement:
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <button
            type="button"
            onClick={() => handleSelectFormat('text')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 11,
              padding: '11px 13px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-color)',
              background: 'var(--bg-card)',
              cursor: 'pointer',
              textAlign: 'left',
              transition: 'background 0.14s ease, border-color 0.14s ease',
            }}
            className="pdf-dropdown-item-hover"
          >
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 8,
                background: 'var(--accent-50)',
                border: '1px solid var(--accent-200)',
                color: 'var(--accent-700)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Text Summary</div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Formatted details and amounts in chat</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectFormat('pdf')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 11,
              padding: '11px 13px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--accent-border)',
              background: 'var(--bg-subtle)',
              cursor: 'pointer',
              textAlign: 'left',
              transition: 'background 0.14s ease, border-color 0.14s ease',
            }}
            className="pdf-dropdown-item-hover"
          >
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 8,
                background: '#202b27',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Branded PDF Document</div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Logo-watermarked voucher or account statement</div>
            </div>
          </button>
        </div>

        <div style={{ marginTop: 14, textAlign: 'right' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '6px 14px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              background: 'var(--bg-subtle)',
              color: 'var(--text-secondary)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
