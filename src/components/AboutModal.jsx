import { createPortal } from 'react-dom'
import useToolDialog from './useToolDialog'
import { useState } from 'react'

export default function AboutModal({ onClose }) {
  const [activeTab, setActiveTab] = useState('about') // 'about' | 'howToUse'
  const dialogRef = useToolDialog(onClose)

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 9999 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <div ref={dialogRef} tabIndex={-1} className="modal-container" role="dialog" aria-modal="true" aria-label="About WalletVibe" style={{ maxWidth: 520 }}>
        {/* Header */}
        <div style={{ padding: '16px 20px', background: 'var(--primary-gradient)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(255,255,255,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}>
              💳
            </div>
            <div>
              <div style={{ fontSize: 16, fontWeight: 750, letterSpacing: -0.3 }}>WalletVibe</div>
              <div style={{ fontSize: 10.5, color: '#c2dfcd', fontWeight: 500 }}>Personal Finance &amp; Bank Verification</div>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close about dialog" style={{ background: 'none', border: 'none', color: '#d4ded7', fontSize: 18, cursor: 'pointer', padding: 4 }}>✕</button>
        </div>

        {/* Tab Navigation */}
        <div style={{ display: 'flex', background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border-color)', padding: '4px 8px' }}>
          <button
            type="button"
            onClick={() => setActiveTab('about')}
            style={{
              flex: 1, padding: '8px 12px', border: 'none', background: activeTab === 'about' ? 'var(--bg-card)' : 'transparent',
              color: activeTab === 'about' ? 'var(--accent-600)' : 'var(--text-secondary)', fontSize: 12, fontWeight: 650,
              borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              boxShadow: activeTab === 'about' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none', transition: 'all 0.2s'
            }}
          >
            <i className="fas fa-info-circle" /> About & Features
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('howToUse')}
            style={{
              flex: 1, padding: '8px 12px', border: 'none', background: activeTab === 'howToUse' ? 'var(--bg-card)' : 'transparent',
              color: activeTab === 'howToUse' ? 'var(--accent-600)' : 'var(--text-secondary)', fontSize: 12, fontWeight: 650,
              borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              boxShadow: activeTab === 'howToUse' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none', transition: 'all 0.2s'
            }}
          >
            <i className="fas fa-book-open" /> How to Use App
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="custom-scrollbar" style={{ padding: 20, overflowY: 'auto', flex: 1, fontSize: 12, lineHeight: 1.6, color: 'var(--text-primary)' }}>
          {activeTab === 'about' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ background: 'var(--accent-50)', border: '1px solid var(--accent-border)', padding: 12, borderRadius: 10 }}>
                <div style={{ fontWeight: 700, color: 'var(--accent-700)', fontSize: 13, marginBottom: 4 }}>
                  Smart, Private &amp; Fast Financial Companion
                </div>
                <div>
                  WalletVibe is a modern web app designed for instant expense tracking, lending & borrowing management, and automated bank statement verification.
                </div>
              </div>

              <div style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-primary)', marginTop: 4 }}>
                🚀 Key Features:
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 10 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: 'rgba(16,185,129,0.1)', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 800 }}>⚡</div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Instant Mobile Performance:</strong> Powered by local caching with zero loading delays across devices.
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: 'var(--accent-50)', color: 'var(--accent-600)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 700 }}>🏦</div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Bank History & Proof Matching:</strong> Import CSV or PDF statements to auto-match expenses with bank verification proofs.
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: 'rgba(245,158,11,0.1)', color: '#f59e0b', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 800 }}>🤝</div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Lend / Borrow Settlement:</strong> Track loans given to or taken from family & friends with partial return logging.
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: 'var(--ultra-50)', color: 'var(--ultra-600)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 700 }}>📊</div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Comprehensive Reports:</strong> Generate instant PDF & Excel reports with WhatsApp/Email contact sharing.
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: 'rgba(14,165,233,0.1)', color: '#0ea5e9', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 800 }}>🤖</div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>AI / LLM PDF Conversion:</strong> Use built-in prompts with ChatGPT, Gemini, or Claude to convert bank PDFs into standard CSV templates.
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: 'var(--text-primary)' }}>
                📖 How to Use WalletVibe (Step-by-Step Guide):
              </div>

              <div style={{ background: 'var(--bg-subtle, #f8fafc)', padding: 12, borderRadius: 10, border: '1px solid var(--border-color, #e2e8f0)' }}>
                <div style={{ fontWeight: 700, color: 'var(--accent-700)', marginBottom: 4 }}>1️⃣ Adding Daily Expenses</div>
                <div>Navigate to the <strong>Expenses</strong> tab. Enter Date, Amount, Category (using quick preset chips like Food, Health, Utilities), and Payment Mode, then tap <strong>Save Expense</strong>.</div>
              </div>

              <div style={{ background: 'var(--bg-subtle, #f8fafc)', padding: 12, borderRadius: 10, border: '1px solid var(--border-color, #e2e8f0)' }}>
                <div style={{ fontWeight: 800, color: '#10b981', marginBottom: 4 }}>2️⃣ Managing Lend & Borrow</div>
                <div>Go to the <strong>Lend/Borrow</strong> tab. Choose <em>I Gave Money (Lend)</em> or <em>I Took Money (Borrow)</em>. Select relationship chips (+ Father, + Friend) and enter contact mobile for easy WhatsApp/Email reminders.</div>
              </div>

              <div style={{ background: 'var(--bg-subtle, #f8fafc)', padding: 12, borderRadius: 10, border: '1px solid var(--border-color, #e2e8f0)' }}>
                <div style={{ fontWeight: 800, color: '#f59e0b', marginBottom: 4 }}>3️⃣ Bank Statement Verification & Search</div>
                <div>Open the <strong>Bank History</strong> tab. Click <strong>Import Bank Statement</strong> to upload CSV or PDF statements. Use the search bar to find any past UPI, NEFT, or ATM transaction instantly.</div>
              </div>

              <div style={{ background: 'var(--bg-subtle, #f8fafc)', padding: 12, borderRadius: 10, border: '1px solid var(--border-color, #e2e8f0)' }}>
                <div style={{ fontWeight: 700, color: 'var(--ultra-700)', marginBottom: 4 }}>4️⃣ Standard CSV Bank Templates</div>
                <div>Download our standard <strong>Template CSV</strong> in the Bank History tab to format any bank statement into standard CSV format for instant upload!</div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Action */}
      </div>
    </div>,
    document.body
  )
}
