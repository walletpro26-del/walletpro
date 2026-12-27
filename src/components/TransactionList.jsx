import { useState, useMemo, lazy, Suspense } from 'react'
import { normalizeLendingType } from '../api/lending'
import { openWhatsApp, openEmail } from '../utils/commUtils'
const ShareFormatModal = lazy(() => import('./ShareFormatModal'))
import { findMatchingBankProof } from '../api/bankProofMatcher'
import { buildPersonContactMap, formatContactSummary, resolvePersonContact } from '../utils/personContacts'

export default function TransactionList({ items = [], bankRecords = [], allLending = [], title, onSelect }) {
  const [shareModal, setShareModal] = useState({ open: false, channel: 'whatsapp', contact: '', item: null })
  const personContactMap = useMemo(
    () => buildPersonContactMap(allLending?.length ? allLending : items),
    [allLending, items]
  )

  // Pre-calculate verified bank proof matches (>85% confidence) for all rendered items
  const bankMatchesMap = useMemo(() => {
    if (!bankRecords || bankRecords.length === 0 || items.length === 0) {
      return {}
    }
    const map = {}
    items.forEach((item) => {
      const matches = findMatchingBankProof(item, bankRecords)
      if (matches.length > 0 && matches[0].confidence > 85) {
        map[item.id || `${item.date}_${item.amount}_${item.category || item.person || ''}`] = matches[0]
      }
    })
    return map
  }, [items, bankRecords])

  function formatDate(iso) {
    try {
      if (!iso) return ''
      const d = new Date(iso)
      if (isNaN(d.getTime())) return ''
      const day = String(d.getDate()).padStart(2, '0')
      const month = String(d.getMonth() + 1).padStart(2, '0')
      const year = d.getFullYear()
      return `${day}-${month}-${year}`
    } catch { return '' }
  }

  function getAmountDetails(item) {
    const isLending = item.isLend || item.sheet === 'lending'
    const amt = (item.amount || 0).toLocaleString('en-IN')

    if (isLending) {
      const norm = normalizeLendingType(item.type || item.label)
      if (norm === 'LEND' || norm === 'I_RETURN') {
        return { cls: 'negative', text: `-₹${amt}` }
      }
      if (norm === 'BORROW' || norm === 'THEY_RETURN') {
        return { cls: 'positive', text: `+₹${amt}` }
      }
      return { cls: '', text: `₹${amt}` }
    }

    return { cls: 'negative', text: `-₹${amt}` }
  }

  function getIcon(item) {
    if (item.isLend || item.sheet === 'lending') {
      const norm = normalizeLendingType(item.type || item.label)
      if (norm === 'LEND') return { cls: 'lend', icon: 'fa-hand-holding-usd' }
      if (norm === 'BORROW') return { cls: 'borrow', icon: 'fa-hand-holding-usd' }
      if (norm === 'THEY_RETURN' || norm === 'I_RETURN') return { cls: 'return', icon: 'fa-undo' }
      if (norm === 'FORGIVE') return { cls: 'return', icon: 'fa-heart' }
      return { cls: 'lend', icon: 'fa-exchange-alt' }
    }
    return { cls: 'expense', icon: 'fa-receipt' }
  }

  if (!items.length) {
    return (
      <div className="recent-empty">No recent activity</div>
    )
  }

  return (
    <div className="recent-txn-section">
      <h2 className="section-title">{title || 'Recent Activity'}</h2>
      <ul className="txn-list">
        {items.map((item, i) => {
          const icon = getIcon(item)
          const isLending = item.isLend || item.sheet === 'lending'
          const titleText = isLending ? (item.person || item.label || '') : (item.category || item.details || '')
          const effectiveContact = isLending ? resolvePersonContact(item, personContactMap) : { mobileNo: '', email: '' }
          const contactSummary = isLending ? formatContactSummary(effectiveContact) : ''
          const shareItem = isLending && (effectiveContact.mobileNo || effectiveContact.email)
            ? { ...item, mobileNo: effectiveContact.mobileNo, email: effectiveContact.email }
            : item
          const formattedWhom = item.forWhom ? (item.forWhom.includes('|||') ? item.forWhom.split('|||').join(', ') : item.forWhom) : ''
          const sub = isLending
            ? `${item.label || item.type}${item.remarks ? ' — ' + item.remarks : ''}`
            : `${formattedWhom ? formattedWhom + ' — ' : ''}${item.details || ''}`

          const amtInfo = getAmountDetails(item)
          const itemKey = item.id || `${item.date}_${item.amount}_${item.category || item.person || ''}`
          const bankMatch = bankMatchesMap[itemKey] || null

          return (
            <li key={item.id || i} className="txn-item" tabIndex={0} role="button" aria-label={`Open ${titleText}, ${amtInfo.text}`} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect?.(item) } }} onClick={() => onSelect?.(item)}>
              <div className={`txn-icon ${icon.cls}`}>
                <i className={`fas ${icon.icon}`}></i>
              </div>

              <div className="txn-info">
                <div className="txn-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="txn-title-text">{titleText}</span>
                  {bankMatch && (
                    <span
                      title={`Verified Bank Statement Proof (${bankMatch.bankTransaction.bank || 'Bank'})`}
                      style={{
                        fontSize: 9,
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: 'var(--accent-50)',
                        color: 'var(--accent-700)',
                        fontWeight: 650,
                        border: '1px solid var(--accent-200)',
                        flexShrink: 0,
                      }}
                    >
                      Verified
                    </span>
                  )}
                </div>
                <div className="txn-sub" title={`${formatDate(item.date)}${contactSummary ? ' · ' + contactSummary : ''} · ${sub}`}>
                  {formatDate(item.date)}{contactSummary ? ` · ${contactSummary}` : ''} · {sub}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {isLending && effectiveContact.mobileNo && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setShareModal({ open: true, channel: 'whatsapp', contact: effectiveContact.mobileNo, item: shareItem }) }}
                    title="Send details via WhatsApp (Text / PDF)"
                    style={{
                      border: 'none',
                      background: 'rgba(37, 211, 102, 0.1)',
                      color: '#25D366',
                      width: 26, height: 26,
                      borderRadius: '50%',
                      cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 12,
                    }}
                  >
                    <i className="fab fa-whatsapp" />
                  </button>
                )}

                {isLending && effectiveContact.email && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setShareModal({ open: true, channel: 'email', contact: effectiveContact.email, item: shareItem }) }}
                    title="Send details via Email (Text / PDF)"
                    style={{
                      border: 'none',
                      background: 'rgba(59, 130, 246, 0.1)',
                      color: '#3b82f6',
                      width: 26, height: 26,
                      borderRadius: '50%',
                      cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 11,
                    }}
                  >
                    <i className="fas fa-envelope" />
                  </button>
                )}

                <div className={`txn-amount ${amtInfo.cls}`} style={{ textAlign: 'right' }}>
                  {amtInfo.text}
                </div>

                {/* Attachment icon */}
                {(item.fileData || item.hasAttachment) && (
                  <div
                    title={item.fileName || 'View attachment'}
                    style={{
                      width: 32, height: 32,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-sm)',
                      marginLeft: 6,
                      flexShrink: 0,
                      overflow: 'hidden',
                    }}
                  >
                    {item.fileData ? (
                      item.fileData.includes('application/pdf') ? (
                        <i className="fas fa-file-pdf" style={{ fontSize: 14, color: 'var(--red-500)' }}></i>
                      ) : (
                        <img src={item.fileData} alt="preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      )
                    ) : item.mimeType ? (
                      item.mimeType.includes('pdf') || item.mimeType.includes('application/pdf') ? (
                        <i className="fas fa-file-pdf" style={{ fontSize: 14, color: 'var(--red-500)' }}></i>
                      ) : item.mimeType.includes('image') ? (
                        <i className="fas fa-image" style={{ fontSize: 14, color: 'var(--accent-500)' }}></i>
                      ) : (
                        <i className="fas fa-paperclip" style={{ fontSize: 12, color: 'var(--text-muted)' }}></i>
                      )
                    ) : item.hasAttachment ? (
                      <i className="fas fa-paperclip" style={{ fontSize: 12, color: 'var(--text-muted)' }}></i>
                    ) : null}
                  </div>
                )}
                {/* Right chevron indicator */}
                <i className="fas fa-chevron-right txn-chevron" />
              </div>
            </li>
          )
        })}
      </ul>

      {/* Share Format Selection Modal */}
      {shareModal.open && <Suspense fallback={<div role="status">Loading sharing options…</div>}><ShareFormatModal
        isOpen={shareModal.open}
        onClose={() => setShareModal({ ...shareModal, open: false })}
        channel={shareModal.channel}
        targetContact={shareModal.contact}
        item={shareModal.item}
      /></Suspense>}
    </div>
  )
}
