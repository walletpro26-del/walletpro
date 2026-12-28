import useToolDialog from './useToolDialog'
import useHorizontalSwipe from './useHorizontalSwipe'
import { useState, useEffect, useMemo, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { getAttachment } from '../api/attachments'
import { openWhatsApp, openEmail } from '../utils/commUtils'
const ShareFormatModal = lazy(() => import('./ShareFormatModal'))
import { findMatchingBankProof } from '../api/bankProofMatcher'
import { showConfirm } from './CustomDialogModal'
import { buildPersonContactMap, formatContactSummary, resolvePersonContact } from '../utils/personContacts'
import { extractHistoryMeta, formatTimelineTimestamp } from '../utils/transactionHistory'

export default function TransactionModal({ item, allLending = [], bankRecords = [], onClose, onEdit, onDelete, onShare, onPrev, onNext }) {
  const [attachmentData, setAttachmentData] = useState(null)
  const [loadingAttachment, setLoadingAttachment] = useState(false)
  const [attachmentError, setAttachmentError] = useState('')
  const [attachmentSuccess, setAttachmentSuccess] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  const [shareModal, setShareModal] = useState({ open: false, channel: 'whatsapp', contact: '' })
  const [showAllBankMatches, setShowAllBankMatches] = useState(false)
  const [showFullTimeline, setShowFullTimeline] = useState(false)
  const dialogRef = useToolDialog(onClose, Boolean(item))
  const attachmentDialogRef = useToolDialog(() => setFullscreen(false), Boolean(fullscreen && attachmentData))
  const swipeHandlers = useHorizontalSwipe({ onPrev, onNext, enabled: Boolean(item && !fullscreen) })

  const bankMatches = useMemo(() => {
    if (!item || item.sheet === 'bank' || item.bank !== undefined) return []
    return findMatchingBankProof(item, bankRecords)
  }, [item, bankRecords])

  const displayBankMatches = useMemo(() => {
    if (!bankMatches || bankMatches.length === 0) return []
    // Always cap default view to top 3 matches strictly
    if (!showAllBankMatches) return bankMatches.slice(0, 3)
    return bankMatches.slice(0, 10)
  }, [bankMatches, showAllBankMatches])

  const isBank = Boolean(item?.sheet === 'bank' || item?.bank !== undefined)
  const isLending = Boolean(!isBank && (item?.isLend || item?.sheet === 'lending'))
  const personContactMap = useMemo(() => buildPersonContactMap(allLending), [allLending])
  const effectiveContact = useMemo(
    () => (isLending ? resolvePersonContact(item, personContactMap) : { mobileNo: '', email: '', fromDirectory: false }),
    [isLending, item, personContactMap]
  )
  const shareItem = useMemo(
    () => (isLending && item ? { ...item, mobileNo: effectiveContact.mobileNo, email: effectiveContact.email } : item),
    [isLending, item, effectiveContact]
  )
  const contactSummary = isLending ? formatContactSummary(effectiveContact) : ''
  const historyMeta = useMemo(() => extractHistoryMeta(item || {}), [item])
  const timelineEvents = useMemo(() => {
    const events = [...historyMeta.editHistory].reverse()
    if (!events.length && item) {
      const baseAt = historyMeta.createdAt || item.dateObj || item.date
      if (baseAt) {
        events.push({ at: baseAt, action: 'created', by: '', source: 'legacy', changes: [] })
      }
    }
    return events
  }, [historyMeta, item])
  const visibleTimeline = showFullTimeline ? timelineEvents : timelineEvents.slice(0, 3)

  useEffect(() => {
    setShowFullTimeline(false)
    setShowAllBankMatches(false)
  }, [item?.id])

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

  const typeLabel = isBank ? `${item.bank || 'Bank'} Entry` : isLending ? (item.label || item.type) : (item.category || 'Expense')
  const recipient = item.forWhom?.replaceAll('|||', ', ') || 'Self'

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
      <div className="modal-overlay drawer-overlay" style={{ zIndex: 155 }}>
        <div className="modal-backdrop" onClick={onClose}></div>
        <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Transaction details" className="modal-container transaction-details-drawer" {...swipeHandlers}>
          <div className="modal-header">
            <div className="modal-header-info">
              <div>
                <h3>{typeLabel}</h3>
                <div className="modal-date">{formatDate(item.dateObj || item.date)}</div>
              </div>
            </div>
            <div className="transaction-drawer-navigation">
              {onPrev && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={onPrev}
                  title="Previous Transaction"
                  aria-label="Previous transaction"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
                </button>
              )}
              {onNext && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={onNext}
                  title="Next Transaction"
                  aria-label="Next transaction"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
                </button>
              )}
              <button type="button" className="modal-close" aria-label="Close transaction" onClick={onClose}>
                <span aria-hidden="true">×</span>
              </button>
            </div>
          </div>

          <div className="modal-body custom-scrollbar">
            <div className="txn-summary-band">
              <div className="txn-summary-meta">
                <span className="txn-kind-tag">
                  {isBank ? (item.debit ? 'Bank debit' : 'Bank credit') : isLending ? 'Lending' : 'Expense'}
                </span>
                {!isBank && item.paymentMode && (
                  <span className="txn-summary-sub">{item.paymentMode}</span>
                )}
                {isBank && item.bank && (
                  <span className="txn-summary-sub">{item.bank}</span>
                )}
              </div>
              <div
                className="txn-summary-amount"
                style={{ color: isBank ? (item.debit ? 'var(--fin-negative)' : 'var(--fin-positive)') : undefined }}
              >
                {isBank
                  ? (item.debit ? `−₹${parseFloat(item.debit).toLocaleString('en-IN')}` : `+₹${parseFloat(item.credit || 0).toLocaleString('en-IN')}`)
                  : `₹${(item.amount || 0).toLocaleString('en-IN')}`}
              </div>
            </div>

            <table className="txn-detail-table" aria-label="Entry details">
              <tbody>
                {isBank ? (
                  <>
                    <tr>
                      <th scope="row">Flow</th>
                      <td style={{ fontWeight: 650, color: item.debit ? 'var(--fin-negative)' : 'var(--fin-positive)' }}>
                        {item.debit ? 'Debit (Withdrawal)' : 'Credit (Deposit)'}
                      </td>
                    </tr>
                    {item.balance != null && item.balance !== '' && (
                      <tr>
                        <th scope="row">Balance</th>
                        <td className="is-num">₹{parseFloat(item.balance).toLocaleString('en-IN')}</td>
                      </tr>
                    )}
                    <tr>
                      <th scope="row">Description</th>
                      <td>{item.description || item.details || '—'}</td>
                    </tr>
                  </>
                ) : isLending ? (
                  <>
                    <tr>
                      <th scope="row">Person</th>
                      <td>
                        <span>{item.person || '—'}</span>
                        {contactSummary && (
                          <small className="transaction-person-contact">{contactSummary}</small>
                        )}
                      </td>
                    </tr>
                    {item.type && item.type !== typeLabel && (
                      <tr>
                        <th scope="row">Type</th>
                        <td>{item.type}</td>
                      </tr>
                    )}
                    {effectiveContact.mobileNo && (
                      <tr>
                        <th scope="row">Mobile</th>
                        <td className="is-num" style={{ color: 'var(--fin-positive)' }}>
                          {effectiveContact.mobileNo}
                        </td>
                      </tr>
                    )}
                    {effectiveContact.email && (
                      <tr>
                        <th scope="row">Email</th>
                        <td>{effectiveContact.email}</td>
                      </tr>
                    )}
                    {item.remarks && (
                      <tr>
                        <th scope="row">Remarks</th>
                        <td>{item.remarks}</td>
                      </tr>
                    )}
                    <tr>
                      <th scope="row">Bank proof</th>
                      <td className={bankMatches.length > 0 ? 'is-positive' : 'is-muted'}>
                        {bankMatches.length > 0
                          ? `${bankMatches.length} matched · ${bankMatches[0].confidence}% top`
                          : 'No matching bank entry'}
                      </td>
                    </tr>
                  </>
                ) : (
                  <>
                    <tr>
                      <th scope="row">For whom</th>
                      <td>{recipient}</td>
                    </tr>
                    <tr>
                      <th scope="row">Payment</th>
                      <td>{item.paymentMode || '—'}</td>
                    </tr>
                    {item.details && (
                      <tr>
                        <th scope="row">Details</th>
                        <td>{item.details}</td>
                      </tr>
                    )}
                    {item.remarks && (
                      <tr>
                        <th scope="row">Remarks</th>
                        <td>{item.remarks}</td>
                      </tr>
                    )}
                    <tr>
                      <th scope="row">Bank proof</th>
                      <td className={bankMatches.length > 0 ? 'is-positive' : 'is-muted'}>
                        {bankMatches.length > 0
                          ? `${bankMatches.length} matched · ${bankMatches[0].confidence}% top`
                          : 'No matching bank entry'}
                      </td>
                    </tr>
                  </>
                )}
                {historyMeta.editCount > 0 && historyMeta.updatedAt && (
                  <tr>
                    <th scope="row">Updated</th>
                    <td className="txn-updated-summary">
                      <span className="txn-tl-rev">Update #{historyMeta.editCount}</span>
                      <span>{formatTimelineTimestamp(historyMeta.updatedAt)}</span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            {/* Change Timeline */}
            {timelineEvents.length > 0 && (
              <div className="txn-section-block txn-timeline-block">
                <div className="txn-section-head">
                  <span>
                    {historyMeta.editCount > 0
                      ? `Update timeline (${historyMeta.editCount})`
                      : 'Update timeline'}
                  </span>
                  <span className="txn-section-hint">
                    {historyMeta.editCount > 0
                      ? `${historyMeta.editCount} ${historyMeta.editCount === 1 ? 'update' : 'updates'} logged`
                      : 'No updates yet'}
                  </span>
                </div>
                <ol className="txn-timeline" aria-label="Transaction history timeline">
                  {visibleTimeline.map((ev, idx) => {
                    const isCreated = ev.action === 'created'
                    const revLabel = isCreated
                      ? (ev.source === 'legacy' ? 'Original' : 'Created')
                      : `Update #${ev.rev || Math.max(1, historyMeta.editCount - idx)}`
                    const sourceTag = isCreated
                      ? (ev.source === 'legacy' ? 'Recorded entry' : '')
                      : ev.source === 'contact_sync'
                      ? 'Contact synced'
                      : ev.source === 'merge'
                      ? 'Merged'
                      : ''
                    return (
                      <li key={`${ev.rev ?? idx}-${ev.at}-${idx}`} className={`txn-tl-item${isCreated ? ' is-created' : ev.source === 'contact_sync' ? ' is-sync' : ' is-updated'}`}>
                        <span className="txn-tl-dot" aria-hidden="true" />
                        <div className="txn-tl-body">
                          <div className="txn-tl-head">
                            <span className="txn-tl-title">
                              <span className={`txn-tl-rev${isCreated ? ' is-created' : ev.source === 'contact_sync' ? ' is-sync' : ''}`}>
                                {revLabel}
                              </span>
                              {sourceTag && <span className="txn-tl-tag">{sourceTag}</span>}
                            </span>
                            <time dateTime={ev.at}>{formatTimelineTimestamp(ev.at)}</time>
                          </div>
                          {ev.by && <div className="txn-tl-by">{ev.by}</div>}
                          {ev.changes?.length > 0 && (
                            <table className="txn-tl-diff" aria-label={`Fields changed in ${revLabel}`}>
                              <tbody>
                                {ev.changes.map((ch, cIdx) => (
                                  <tr key={`${ch.field}-${cIdx}`}>
                                    <th scope="row">{ch.label}</th>
                                    <td>
                                      <span className="txn-tl-from">{ch.from}</span>
                                      <span className="txn-tl-arrow" aria-hidden="true">→</span>
                                      <span className="txn-tl-to">{ch.to}</span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ol>
                {historyMeta.archivedCount > 0 && (
                  <div className="txn-tl-archived">
                    Details are unavailable for {historyMeta.archivedCount} earlier {historyMeta.archivedCount === 1 ? 'update' : 'updates'}.
                  </div>
                )}
                {timelineEvents.length > 3 && (
                  <button
                    type="button"
                    className="txn-proof-toggle"
                    onClick={() => setShowFullTimeline((v) => !v)}
                  >
                    {showFullTimeline ? 'Show latest 3 events' : `Show all ${timelineEvents.length} events`}
                  </button>
                )}
              </div>
            )}

            {/* Attachment */}
            {(item.hasAttachment || attachmentData || loadingAttachment || attachmentError) && (
              <div className="txn-section-block">
                <div className="txn-section-head">
                  <span>Attachment</span>
                  {attachmentSuccess && (
                    <span className="txn-section-status">{attachmentSuccess}</span>
                  )}
                </div>

                {loadingAttachment && (
                  <div className="txn-attachment-loading">Fetching attachment…</div>
                )}

                {attachmentError && (
                  <div className="txn-attachment-error">{attachmentError}</div>
                )}

                {!loadingAttachment && attachmentData && (
                  <button
                    type="button"
                    className="txn-attachment-preview"
                    onClick={() => setFullscreen(true)}
                  >
                    {attachmentData.includes('application/pdf') ? (
                      <div className="txn-pdf-tile">
                        <strong>PDF</strong>
                        <span>{item.fileName || 'PDF Attachment (Tap to view)'}</span>
                      </div>
                    ) : (
                      <img src={attachmentData} alt="Receipt" />
                    )}
                  </button>
                )}
              </div>
            )}

            {/* Bank Proof Match Table */}
            {bankMatches.length > 0 && (
              <div className="txn-section-block">
                <div className="txn-section-head">
                  <span>Bank proofs ({bankMatches.length})</span>
                  <span className="txn-section-hint">By match %</span>
                </div>

                <div className="txn-proof-wrap custom-scrollbar">
                  <table className="txn-proof-table" aria-label="Matched bank entries">
                    <tbody>
                      {displayBankMatches.map((m, idx) => {
                        const b = m.bankTransaction
                        const amt = (b.debit || b.credit || 0).toLocaleString('en-IN')
                        const isDebit = b.debit > 0
                        const conf = m.confidence
                        return (
                          <tr key={idx}>
                            <td className="txn-proof-main">
                              <div className="txn-proof-top">
                                <strong>{b.bank || 'Bank Statement'}</strong>
                                <span className={`txn-proof-badge${conf >= 95 ? ' is-high' : ''}`}>{conf}%</span>
                              </div>
                              <div className="txn-proof-desc" title={b.description || b.narration}>
                                {b.description || b.narration || 'Bank Entry'}
                              </div>
                              <div className="txn-proof-meta">
                                <span>{new Date(b.dateObj || b.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                                {m.reasons?.length > 0 && (
                                  <span className="txn-proof-reasons">{m.reasons.join(' · ')}</span>
                                )}
                              </div>
                            </td>
                            <td className={`txn-proof-amt ${isDebit ? 'is-negative' : 'is-positive'}`}>
                              <div>{isDebit ? `−₹${amt}` : `+₹${amt}`}</div>
                              {b.balance ? <small>Bal ₹{b.balance.toLocaleString('en-IN')}</small> : null}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                {bankMatches.length > 3 && (
                  <button
                    type="button"
                    className="txn-proof-toggle"
                    onClick={() => setShowAllBankMatches(!showAllBankMatches)}
                  >
                    {showAllBankMatches
                      ? 'Show top 3 matches'
                      : `Show more matches (${bankMatches.length} total)`}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="modal-footer">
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
              className="btn-outline transaction-share-action"
              style={{ color: 'var(--fin-positive)' }}
              onClick={() => setShareModal({ open: true, channel: 'whatsapp', contact: effectiveContact.mobileNo || item.mobileNo || item.phone || '' })}
              title="Send entry details via WhatsApp (Text / PDF)"
              aria-label="Share via WhatsApp"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 11.5a9 9 0 0 1-9 9 8.9 8.9 0 0 1-4.1-1l-4.4 1.1 1.2-4.2A9 9 0 1 1 21 11.5Z" />
                <path d="M9 7.5 11 10l-1 1.2a7.3 7.3 0 0 0 2.9 2.8L14 13l2.5 2a2 2 0 0 1-2.1 1.2c-2.7-.3-6.2-3.8-6.6-6.5A2 2 0 0 1 9 7.5Z" />
              </svg>
            </button>

            {(effectiveContact.email || item.email || isLending) && (
              <button
                type="button"
                className="btn-outline transaction-share-action"
                onClick={() => setShareModal({ open: true, channel: 'email', contact: effectiveContact.email || item.email || '' })}
                title="Send entry details via Email (Text / PDF)"
                aria-label="Share via Email"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="m4 7 8 6 8-6" />
                </svg>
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
        item={shareItem}
      /></Suspense>}

      {/* Fullscreen Attachment */}
      {fullscreen && attachmentData && (
        <div ref={attachmentDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Attachment preview" className="modal-overlay" style={{ zIndex: 165 }}>
          <div className="modal-backdrop" style={{ background: 'rgba(15,23,42,0.95)' }} onClick={() => setFullscreen(false)}></div>
          <button
            type="button"
            className="modal-close is-on-dark"
            aria-label="Close attachment preview"
            style={{ position: 'absolute', top: 20, right: 20, zIndex: 10 }}
            onClick={() => setFullscreen(false)}
          >
            ×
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
