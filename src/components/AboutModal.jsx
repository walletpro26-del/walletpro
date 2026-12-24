import { useState } from 'react'
import { createPortal } from 'react-dom'
import useToolDialog from './useToolDialog'

const topics = [
  ['Expenses', 'Enter the date and amount. Open For whom or Category to pick a suggestion or type your own value. Choose Payment mode, add details, then select Save Expense.'],
  ['Lend / Borrow', 'Choose a transaction type and enter a person’s name. Use the person and remarks suggestions to reuse information from your history. Add the amount and any contact details, then select Save Record.'],
  ['Bank History', 'Use Import beside the search box to add a bank statement. Search by bank, amount or description. Use the bank filter to narrow the list, or Duplicates to review possible copies.'],
  ['Reports', 'Open Filters to choose Expenses, Lending or Bank and set a period. In Expenses, check Group by person to change the breakdown. Use Export to choose which records to download as CSV or PDF.'],
  ['Offline and updates', 'Saved records can be available offline on this device. Pending changes sync when the connection returns. When an update is available, select Update now and wait for the confirmation after WalletVibe reopens.'],
]

export default function AboutModal({ onClose }) {
  const [activeTab, setActiveTab] = useState('guide')
  const dialogRef = useToolDialog(onClose)

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 9999 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <div ref={dialogRef} tabIndex={-1} className="modal-container policy-drawer" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <div className="tool-dialog-header">
          <h3 id="help-title">WalletVibe Help</h3>
          <button type="button" aria-label="Back from WalletVibe help" onClick={onClose}>←</button>
        </div>
        <nav className="policy-nav" aria-label="Help sections">
          <button type="button" aria-current={activeTab === 'guide' ? 'page' : undefined} onClick={() => setActiveTab('guide')}>How to use</button>
          <button type="button" aria-current={activeTab === 'about' ? 'page' : undefined} onClick={() => setActiveTab('about')}>About</button>
        </nav>
        <div key={activeTab} className="policy-body custom-scrollbar">
          {activeTab === 'guide' ? topics.map(([title, content]) => (
            <section className="help-topic" key={title}>
              <h4>{title}</h4>
              <p>{content}</p>
            </section>
          )) : (
            <>
              <h4>About WalletVibe</h4>
              <p>WalletVibe helps you track expenses, loans and repayments, review imported bank transactions, and prepare reports.</p>
              <p>Developed by <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer">MountZoha</a>.</p>
              <p>Contact <a href="mailto:walletpro26@gmail.com">walletpro26@gmail.com</a> for help with the app or your account.</p>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
