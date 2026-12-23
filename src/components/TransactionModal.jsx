import useToolDialog from './useToolDialog'
import { useState, useEffect, useMemo, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { getAttachment } from '../api/attachments'
import { openWhatsApp, openEmail } from '../utils/commUtils'
const ShareFormatModal = lazy(() => import('./ShareFormatModal'))
import { findMatchingBankProof } from '../api/bankProofMatcher'
import { showConfirm } from './CustomDialogModal'

export default function TransactionModal({ item, onClose, onEdit, onDelete, onShare, onPrev, onNext }) {
  const [attachmentData, setAttachmentData] = useState(null)
  const [loadingAttachment, setLoadingAttachment] = useState(false)
  const [attachmentError, setAttachmentError] = useState('')
  const [attachmentSuccess, setAttachmentSuccess] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  const [shareModal, setShareModal] = useState({ open: false, channel: 'whatsapp', contact: '' })
  const [showAllBankMatches, setShowAllBankMatches] = useState(false)
  const dialogRef = useToolDialog(onClose, Boolean(item))
  const attachmentDialogRef = useToolDialog(() => setFullscreen(false), Boolean(fullscreen && attachmentData))

  const bankMatches = useMemo(() => {
    if (!item) return []
    return findMatchingBankProof(item)
  }, [item])

  const displayBankMatches = useMemo(() => {
    if (!bankMatches || bankMatches.length === 0) return []
    // Always cap default view to top 3 matches strictly
    if (!showAllBankMatches) return bankMatches.slice(0, 3)
    return bankMatches.slice(0, 10)
  }, [bankMatches, showAllBankMatches])

  const isBank = Boolean(item?.sheet === 'bank' || item?.bank !== undefined)
  const isLending = Boolean(!isBank && (item?.isLend || item?.sheet === 'lending'))

  useEffect(() => {
    if (!item || isBank) return
    if (item.hasAttachment && !item.fileData) {
      setLoadingAttachment(true)
      setAttachmentError('')
      setAttachmentSuccess('')
      const col = isLending ? 'lending' : 'expenses'
      getAttachment(col, item.id)
        .then((data) => {
          if (data) {
            setAttachmentData(data)
            setAttachmentSuccess('✔ Attachment fetched successfully')
          } else {
            setAttachmentError('⚠ Attachment file data unavailable.')
          }
        })
        .catch((err) => {
          setAttachmentError('⚠ Failed to load attachment: ' + (err?.message || 'Error'))
        })
        .finally(() => setLoadingAttachment(false))
    } else if (item.fileData) {
      setAttachmentData(item.fileData)
      setAttachmentSuccess('✔ Attachment fetched successfully')
    }
  }, [item?.id, item?.hasAttachment, item?.fileData, isLending, isBank])

  if (!item) return null

  function formatDate(iso) {
    try {
      if (!iso) return ''
      return new Date(iso).toLocaleDateString('en-IN', {
        weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      })
    } catch { return '' }
  }

  const iconCls = isBank ? 'bank' : isLending ? 'lend' : 'expense'
  const iconName = isBank ? 'fa-university' : isLending ? 'fa-exchange-alt' : 'fa-receipt'
  const typeLabel = isBank ? `${item.bank || 'Bank'} Entry` : isLending ? (item.label || item.type) : (item.category || 'Expense')

  function handleShare() {
    const lines = [
      `💰 *${typeLabel}*`,
      `Amount: ₹${item.amount || item.debit || item.credit || 0}`,
      isBank ? `Bank: ${item.bank || '—'}` : isLending ? `Person: ${item.person}` : `For: ${item.forWhom ? (item.forWhom.includes('|||') ? item.forWhom.split('|||').join(', ') : item.forWhom) : 'Self'}`,
      `Date: ${formatDate(item.dateObj || item.date)}`,
      item.description || item.details ? `Details: ${item.description || item.details}` : '',
      item.remarks ? `Remarks: ${item.remarks}` : '',
    ].filter(Boolean).join('\n')

    const url = `https://wa.me/?text=${encodeURIComponent(lines)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return createPortal(
    <>
      <div className="modal-overlay drawer-overlay" style={{ zIndex: 100 }}>
        <div className="modal-backdrop" onClick={onClose}></div>
        <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Transaction details" className="modal-container">
          <div className="modal-header">
            <div className="modal-header-info">
              <div className={`modal-header-icon txn-icon ${iconCls}`}>
                <i className={`fas ${iconName}`}></i>
              </div>
              <div>
                <h3>{typeLabel}</h3>
                <div className="modal-date">{formatDate(item.dateObj || item.date)}</div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {onPrev && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={onPrev}
                  style={{ padding: '4px 10px', fontSize: 11, fontWeight: 700, borderRadius: 6 }}
                  title="Previous Transaction"
                >
                  <i className="fas fa-chevron-left" /> Back
                </button>
              )}
              {onNext && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={onNext}
                  style={{ padding: '4px 10px', fontSize: 11, fontWeight: 700, borderRadius: 6 }}
                  title="Next Transaction"
                >
                  Next <i className="fas fa-chevron-right" />
                </button>
              )}
              <button type="button" className="modal-close" aria-label="Close transaction" onClick={onClose}>
                <i className="fas fa-times"></i>
              </button>
            </div>
          </div>

          <div className="modal-body custom-scrollbar">
            <div className="amount-display">
              <div className="amount-value" style={{ color: isBank ? (item.debit ? 'var(--fin-negative)' : 'var(--fin-positive)') : undefined }}>
                {isBank ? (item.debit ? `-₹${parseFloat(item.debit).toLocaleString('en-IN')}` : `+₹${parseFloat(item.credit || 0).toLocaleString('en-IN')}`) : `₹${(item.amount || 0).toLocaleString('en-IN')}`}
              </div>
              <div className="amount-type">{typeLabel}</div>
            </div>

            <div className="detail-grid">
              {isBank ? (
                <>
                  <div className="detail-item">
                    <label>Bank Name</label>
                    <span style={{ fontWeight: 700 }}>{item.bank || '—'}</span>
                  </div>
                  <div className="detail-item">
                    <label>Transaction Type</label>
                    <span style={{ fontWeight: 650, color: item.debit ? 'var(--fin-negative)' : 'var(--fin-positive)' }}>
                      {item.debit ? 'Debit (Withdrawal)' : 'Credit (Deposit)'}
                    </span>
                  </div>
                  <div className="detail-item" style={{ gridColumn: '1 / -1' }}>
                    <label>Description / Narration</label>
                    <span>{item.description || item.details || '—'}</span>
                  </div>
                  {item.balance && (
                    <div className="detail-item">
                      <label>Balance After Txn</label>
                      <span>₹{parseFloat(item.balance).toLocaleString('en-IN')}</span>
                    </div>
                  )}
                </>
              ) : isLending ? (
                <>
                  <div className="detail-item">
                    <label>Person</label>
                    <span>{item.person || '—'}</span>
                  </div>
                  <div className="detail-item">
                    <label>Type</label>
                    <span>{item.type || '—'}</span>
                  </div>
                  {(item.mobileNo || item.phone) && (
                    <div className="detail-item">
                      <label>Mobile (WhatsApp)</label>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--fin-positive)' }}>
                        <i className="fab fa-whatsapp" />
                        {item.mobileNo || item.phone}
                      </span>
                    </div>
                  )}
                  {item.email && (
                    <div className="detail-item">
                      <label>Email Address</label>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--text-primary)' }}>
                        <i className="fas fa-envelope" style={{ color: 'var(--text-muted)' }} />
                        {item.email}
                      </span>
                    </div>
                  )}
                  <div className="detail-item" style={{ gridColumn: '1 / -1' }}>
                    <label>Remarks</label>
                    <span>{item.remarks || '—'}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="detail-item">
                    <label>For Whom</label>
                    <span>{item.forWhom ? (item.forWhom.includes('|||') ? item.forWhom.split('|||').join(', ') : item.forWhom) : 'Self'}</span>
                  </div>
                  <div className="detail-item">
                    <label>Category</label>
                    <span>{item.category || '—'}</span>
                  </div>
                  <div className="detail-item">
                    <label>Payment</label>
                    <span>{item.paymentMode || '—'}</span>
                  </div>
                  <div className="detail-item">
                    <label>Details</label>
                    <span>{item.details || '—'}</span>
                  </div>
                  {item.remarks && (
                    <div className="detail-item" style={{ gridColumn: '1 / -1' }}>
                      <label>Remarks</label>
                      <span>{item.remarks}</span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Attachment */}
            {(item.hasAttachment || attachmentData || loadingAttachment || attachmentError) && (
              <div style={{ marginTop: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 9, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    Attachment
                  </span>
                  {attachmentSuccess && (
                    <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--emerald-600)' }}>
                      {attachmentSuccess}
                    </span>
                  )}
                </div>

                {loadingAttachment && (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <i className="fas fa-spinner fa-spin"></i> Fetching attachment data...
                  </div>
                )}

                {attachmentError && (
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--red-600)', background: 'var(--red-50)', padding: '8px 12px', borderRadius: 'var(--radius-sm)' }}>
                    {attachmentError}
                  </div>
                )}

                {!loadingAttachment && attachmentData && (
                  <div
                    style={{
                      borderRadius: 'var(--radius-md)', overflow: 'hidden', border: '1px solid var(--border-color)',
                      cursor: 'pointer', maxHeight: 200,
                    }}
                    onClick={() => setFullscreen(true)}
                  >
                    {attachmentData.includes('application/pdf') ? (
                      <div style={{ padding: 16, textAlign: 'center', background: 'var(--slate-50)' }}>
                        <i className="fas fa-file-pdf" style={{ fontSize: 32, color: 'var(--red-500)' }}></i>
                        <div style={{ fontSize: 11, marginTop: 6, fontWeight: 600 }}>{item.fileName || 'PDF Attachment (Tap to view)'}</div>
                      </div>
                    ) : (
                      <img src={attachmentData} alt="Receipt" style={{ width: '100%', objectFit: 'cover', maxHeight: 200 }} />
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Bank Proof Match Section */}
            {bankMatches.length > 0 ? (
              <div style={{ marginTop: 14, borderTop: '1px solid var(--border-color)', paddingTop: 12 }}>
                <div style={{ fontSize: 9.5, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <i className="fas fa-university" style={{ color: 'var(--accent-600)' }} /> Bank Proofs ({bankMatches.length})
                  </span>
                  <span style={{ fontSize: 8.5, color: 'var(--text-muted)' }}>Sorted by Match %</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }} className="custom-scrollbar">
                  {displayBankMatches.map((m, idx) => {
                    const b = m.bankTransaction
                    const amt = (b.debit || b.credit || 0).toLocaleString('en-IN')
                    const isDebit = b.debit > 0
                    const conf = m.confidence
                    const badgeBg = conf >= 95 ? 'rgba(16,185,129,0.14)' : 'var(--accent-50)'
                    const badgeColor = conf >= 95 ? '#059669' : 'var(--accent-700)'
                    const badgeBorder = conf >= 95 ? 'rgba(16,185,129,0.35)' : 'var(--accent-200)'

                    return (
                      <div
                        key={idx}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          background: 'var(--bg-subtle, #f8fafc)',
                          border: '1px solid var(--border-color, #e2e8f0)',
                          fontSize: 10.5,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                          <span style={{ fontWeight: 650, color: 'var(--text-primary)', fontSize: 11 }}>
                            {b.bank || 'Bank Statement'}
                          </span>
                          <span style={{ fontSize: 9.5, fontWeight: 650, color: badgeColor, background: badgeBg, padding: '1px 7px', borderRadius: 99, border: `1px solid ${badgeBorder}` }}>
                            Verified ({conf}%)
                          </span>
                        </div>

                        <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 3, fontWeight: 450, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={b.description || b.narration}>
                          {b.description || b.narration || 'Bank Entry'}
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, color: 'var(--text-muted)' }}>
                          <span>{new Date(b.dateObj || b.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                          <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: isDebit ? 'var(--fin-negative)' : 'var(--fin-positive)' }}>
                            {isDebit ? `-₹${amt}` : `+₹${amt}`} {b.balance ? `(Bal ₹${b.balance.toLocaleString('en-IN')})` : ''}
                          </span>
                        </div>

                        {/* Match Reasons Chips */}
                        {m.reasons && m.reasons.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 4 }}>
                            {m.reasons.map((r, rIdx) => (
                              <span
                                key={rIdx}
                                style={{
                                  fontSize: 8,
                                  fontWeight: 700,
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                  background: 'var(--accent-50)',
                                  color: 'var(--accent-700)',
                                  border: '1px solid var(--accent-200)',
                                }}
                              >
                                ✓ {r}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

                {/* Show All Matches Toggle */}
                {bankMatches.length > 3 && (
                  <button
                    type="button"
                    onClick={() => setShowAllBankMatches(!showAllBankMatches)}
                    style={{
                      width: '100%',
                      padding: '5px',
                      marginTop: 6,
                      borderRadius: 6,
                      border: '1px solid var(--accent-200)',
                      background: 'var(--accent-50)',
                      color: 'var(--accent-700)',
                      fontSize: 9.5,
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 4,
                      transition: 'all 0.15s',
                    }}
                  >
                    {showAllBankMatches
                      ? '▲ Show Top 3 Matches Only'
                      : `▼ Show Top Matches (${bankMatches.length} available)`}
                  </button>
                )}
              </div>
            ) : (
              <div style={{ marginTop: 14, fontSize: 11, color: 'var(--text-muted)', background: 'var(--bg-subtle)', padding: '9px 12px', borderRadius: 9, border: '1px dashed var(--border-color)' }}>
                No matching bank statement entry found for this record.
              </div>
            )}
          </div>

          <div className="modal-footer" style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
            <button className="btn-outline" onClick={() => onEdit?.(item)} style={{ flex: 1 }}>
              Edit
            </button>

            <button
              className="btn-outline"
              style={{ color: 'var(--fin-negative)', borderColor: 'var(--fin-negative-border)', background: 'var(--fin-negative-bg)', flex: 1 }}
              onClick={async () => {
                const confirmed = await showConfirm({
                  title: 'Delete Transaction',
                  message: `Are you sure you want to permanently delete this transaction (${item.category || item.person || 'Record'} - ₹${item.amount})?`,
                  confirmText: 'Delete Entry',
                  cancelText: 'Cancel',
                  variant: 'danger',
                  icon: '🗑️',
                })
                if (confirmed) onDelete?.(item)
              }}
            >
              Delete
            </button>

            <button
              type="button"
              className="btn-outline"
              style={{ color: 'var(--fin-positive)', borderColor: 'var(--border-color)', background: 'var(--bg-card)', flex: 'none', padding: '10px 12px' }}
              onClick={() => setShareModal({ open: true, channel: 'whatsapp', contact: item.mobileNo || item.phone || '' })}
              title="Send entry details via WhatsApp (Text / PDF)"
              aria-label="Share via WhatsApp"
            >
              <i className="fab fa-whatsapp" style={{ fontSize: 15 }}></i>
            </button>

            {(item.email || isLending) && (
              <button
                type="button"
                className="btn-outline"
                style={{ color: 'var(--text-secondary)', borderColor: 'var(--border-color)', background: 'var(--bg-card)', flex: 'none', padding: '10px 12px' }}
                onClick={() => setShareModal({ open: true, channel: 'email', contact: item.email || '' })}
                title="Send entry details via Email (Text / PDF)"
                aria-label="Share via Email"
              >
                <i className="fas fa-envelope" style={{ fontSize: 13 }}></i>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Share Format Selection Modal */}
      {shareModal.open && <Suspense fallback={<div role="status">Loading sharing options…</div>}><ShareFormatModal
        isOpen={shareModal.open}
        onClose={() => setShareModal({ ...shareModal, open: false })}
        channel={shareModal.channel}
        targetContact={shareModal.contact}
        item={item}
      /></Suspense>}

      {/* Fullscreen Attachment */}
      {fullscreen && attachmentData && (
        <div ref={attachmentDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Attachment preview" className="modal-overlay" style={{ zIndex: 110 }}>
          <div className="modal-backdrop" style={{ background: 'rgba(15,23,42,0.95)' }} onClick={() => setFullscreen(false)}></div>
          <button
            className="modal-close"
            style={{ position: 'absolute', top: 20, right: 20, zIndex: 10, background: 'rgba(255,255,255,0.1)', color: '#fff' }}
            onClick={() => setFullscreen(false)}
          >
            <i className="fas fa-times" style={{ fontSize: 18 }}></i>
          </button>
          <div style={{ position: 'relative', maxWidth: '90vw', maxHeight: '90vh' }}>
            {attachmentData.includes('application/pdf') ? (
              <iframe src={attachmentData} style={{ width: '90vw', height: '80vh', border: 'none', borderRadius: 'var(--radius-lg)' }}></iframe>
            ) : (
              <img src={attachmentData} alt="Attachment" style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)' }} />
            )}
          </div>
        </div>
      )}
    </>,
    document.body
  )
}
