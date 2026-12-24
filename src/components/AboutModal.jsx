import { useState } from 'react'
import { createPortal } from 'react-dom'
import useToolDialog from './useToolDialog'
import { installedAndroidVersionCode } from '../utils/androidRelease'

const appVersion = typeof __WV_BUILD_VERSION__ !== 'undefined' ? __WV_BUILD_VERSION__ : ''

const topics = [
  ['Expenses', 'Enter the date and amount. Open For whom or Category to pick a suggestion or type your own value. Choose Payment mode, add details, then select Save Expense.'],
  ['Lend / Borrow', 'Choose a transaction type and enter a person’s name. Use the person and remarks suggestions to reuse information from your history. Add the amount and any contact details, then select Save Record.'],
  ['Bank History', 'Use Import beside the search box to add a bank statement. Search by bank, amount or description. Use the bank filter to narrow the list, or Duplicates to review possible copies.'],
  ['Reports', 'Open Filters to choose Expenses, Lending or Bank and set a period. In Expenses, check Group by person to change the breakdown. Use Export to choose which records to download as CSV or PDF.'],
  ['Offline and updates', 'Saved records can be available offline on this device. Pending changes sync when the connection returns. When an update is available, select Update now and wait for the confirmation after WalletVibe reopens.'],
]

const LEGAL_LINKS = [
  ['privacy', 'Privacy Policy'],
  ['terms', 'Terms & Conditions'],
  ['refund', 'Refund Policy'],
  ['contact', 'Contact Us'],
]

export default function AboutModal({ onClose, onOpenLegal }) {
  const [activeTab, setActiveTab] = useState('about')
  const dialogRef = useToolDialog(onClose)

  function openLegal(tab) {
    if (onOpenLegal) {
      onClose()
      onOpenLegal(tab)
    } else {
      window.location.hash = '#' + tab
    }
  }

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 9999 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <div ref={dialogRef} tabIndex={-1} className="modal-container policy-drawer" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <div className="tool-dialog-header">
          <h3 id="help-title">About WalletVibe</h3>
          <button type="button" aria-label="Close about dialog" onClick={onClose}>×</button>
        </div>
        <nav className="policy-nav" aria-label="About sections">
          <button type="button" aria-current={activeTab === 'about' ? 'page' : undefined} onClick={() => setActiveTab('about')}>About</button>
          <button type="button" aria-current={activeTab === 'guide' ? 'page' : undefined} onClick={() => setActiveTab('guide')}>How to use</button>
        </nav>
        <div key={activeTab} className="policy-body custom-scrollbar">
          {activeTab === 'about' ? (
            <div className="about-overview">
              <div className="about-app-head">
                <h4>WalletVibe</h4>
                {appVersion && (
                  <span className="about-version">
                    v{appVersion}{installedAndroidVersionCode > 0 ? ` · Build ${installedAndroidVersionCode}` : ''}
                  </span>
                )}
              </div>
              <p>Track daily expenses, lending balances, imported bank statements, and financial reports — online or offline.</p>

              <section className="about-section" aria-label="Developer">
                <h5>Developer</h5>
                <dl className="about-meta">
                  <div>
                    <dt>Lead Developer</dt>
                    <dd>Shk_Gulfam</dd>
                  </div>
                  <div>
                    <dt>Organization</dt>
                    <dd><a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer">MountZoha</a></dd>
                  </div>
                  <div>
                    <dt>Location</dt>
                    <dd>Anantnag, Jammu &amp; Kashmir, India</dd>
                  </div>
                  <div>
                    <dt>Support</dt>
                    <dd><a href="mailto:walletpro26@gmail.com">walletpro26@gmail.com</a></dd>
                  </div>
                </dl>
              </section>

              <section className="about-section" aria-label="Policies and support">
                <h5>Legal &amp; Policies</h5>
                <div className="about-policy-links">
                  {LEGAL_LINKS.map(([tab, label]) => (
                    <button key={tab} type="button" onClick={() => openLegal(tab)}>
                      {label}
                    </button>
                  ))}
                </div>
              </section>

              <p className="about-copyright">© {new Date().getFullYear()} MountZoha. All rights reserved.</p>
            </div>
          ) : topics.map(([title, content]) => (
            <section className="help-topic" key={title}>
              <h4>{title}</h4>
              <p>{content}</p>
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
