import useToolDialog from './useToolDialog'
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'

export default function LegalModal({ initialTab = 'privacy', onClose }) {
  const [activeTab, setActiveTab] = useState(initialTab)
  const dialogRef = useToolDialog(onClose)

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 100000 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="legal-title" className="modal-container policy-drawer">
        <div className="tool-dialog-header">
          <h3 id="legal-title">Legal &amp; Governance</h3>
          <button type="button" aria-label="Back from legal and governance" onClick={onClose}>←</button>
        </div>
        <nav className="policy-nav" aria-label="Legal sections">
          {[['privacy', 'Privacy'], ['terms', 'Terms'], ['refund', 'Refunds'], ['contact', 'Contact']].map(([id, label]) => (
            <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div key={activeTab} className="policy-body custom-scrollbar">
          {/* PRIVACY POLICY */}
          {activeTab === 'privacy' && (
            <div className="legal-doc-section">
              <h4>
                Privacy Policy
              </h4>
              <p className="policy-revision">
                Last Updated: July 22, 2026
              </p>
              
              <p>
                At <strong>WalletVibe</strong> (operated by <strong><a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>MountZoha</a></strong>), accessible from{' '}
                <a href="https://walletvibe.netlify.app" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-600)' }}>
                  walletvibe.netlify.app
                </a>
                , one of our main priorities is the privacy of our visitors and registered users. This Privacy Policy document outlines the types of information collected and recorded by WalletVibe and how we use it.
              </p>

              <h5>1. Information We Collect</h5>
              <p>When you register for or use WalletVibe, we may collect the following personal and financial tracking information:</p>
              <ul>
                <li><strong>Account Information:</strong> Name, Email Address, and Profile picture supplied via Google OAuth via Firebase Authentication.</li>
                <li><strong>Financial Transaction Records:</strong> Expense items, amount, categories, payment methods, lending/borrowing logs, and notes entered voluntarily by you.</li>
                <li><strong>Technical & Usage Data:</strong> Internet Protocol (IP) address, browser type, device type, operating system, and timestamp of logins.</li>
              </ul>

              <h5>2. How We Use Your Information</h5>
              <p>We use the collected information for the following core operational purposes:</p>
              <ul>
                <li>Provide, operate, and maintain your personal expense and lending tracking dashboard.</li>
                <li>Generate local and graphical budget reports and analytics.</li>
                <li>Process subscription payments and account upgrades safely via Razorpay.</li>
                <li>Send transactional receipts, critical updates, and security alerts.</li>
                <li>Prevent unauthorized account access, fraud, and system abuse.</li>
              </ul>

              <h5>3. Data Storage & Security</h5>
              <p>
                Your privacy is paramount. Your financial logs and budget records are encrypted in transit and at rest using standard cloud infrastructure provided by Firebase / Google Cloud. We do not sell, rent, or trade your personal or financial data to third-party advertisers or data brokers under any circumstances.
              </p>

              <h5>4. Third-Party Services</h5>
              <p>We utilize trusted third-party service providers to power key features of our platform:</p>
              <ul>
                <li><strong>Google Firebase:</strong> Used for secure user authentication and cloud database sync.</li>
                <li><strong>Razorpay Software Private Limited:</strong> Used as our payment gateway for processing subscription fees securely. Payment card/UPI details are handled directly by Razorpay under PCI-DSS compliance. WalletVibe does not store your raw credit card or bank credentials.</li>
              </ul>

              <h5>5. Data Retention & Deletion</h5>
              <p>
                You retain full ownership of your data. You may export or request complete deletion of your account and stored expense history at any time by contacting our support team at{' '}
                <a href="mailto:walletpro26@gmail.com" style={{ color: 'var(--accent-600)' }}>walletpro26@gmail.com</a>.
              </p>

              <h5>6. Updates to This Policy</h5>
              <p>
                We may update our Privacy Policy from time to time to reflect regulatory changes or service enhancements. Any modifications will be posted on this page with an updated revision date.
              </p>
            </div>
          )}

          {/* TERMS & CONDITIONS */}
          {activeTab === 'terms' && (
            <div className="legal-doc-section">
              <h4>
                Terms & Conditions
              </h4>
              <p className="policy-revision">
                Last Updated: July 22, 2026
              </p>

              <p>
                Welcome to <strong>WalletVibe</strong>! These Terms and Conditions outline the rules and regulations for the use of <strong><a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>MountZoha</a></strong>’s Website and Web Application located at{' '}
                <a href="https://walletvibe.netlify.app" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-600)' }}>
                  https://walletvibe.netlify.app
                </a>.
              </p>

              <h5>1. Acceptance of Terms</h5>
              <p>
                By accessing or using WalletVibe, you agree to be bound by these Terms & Conditions and all applicable laws and regulations. If you do not agree with any part of these terms, you are prohibited from using or accessing this application.
              </p>

              <h5>2. Account Registration & Responsibilities</h5>
              <p>
                To use WalletVibe, you must sign in using a valid Google account. You are responsible for maintaining the confidentiality of your credentials and for all activities that occur under your account.
              </p>

              <h5>3. Subscriptions & Payment Terms</h5>
              <p>
                WalletVibe offers premium subscription plans. The subscription screen shows the available plans and their current prices.
              </p>
              <ul>
                <li>All payments are processed securely in Indian Rupees (INR) via Razorpay.</li>
                <li>Subscriptions provide full access to premium features including unlimited expense entries, lending/borrowing tracker, PDF reports export, bank search tool, and cloud backup.</li>
                <li>Pricing is subject to change with prior notice displayed on the application header or subscription modal.</li>
              </ul>

              <h5>4. Prohibited Uses</h5>
              <p>You agree not to engage in any of the following prohibited activities:</p>
              <ul>
                <li>Attempting to reverse-engineer, decompile, or copy the software components of WalletVibe.</li>
                <li>Using automated scripts, bots, or scrapers to extract platform data.</li>
                <li>Interfering with or disrupting the integrity, performance, or security of our server infrastructure.</li>
              </ul>

              <h5>5. Intellectual Property</h5>
              <p>
                The WalletVibe platform, logos, UI designs, code base, and branding are the exclusive intellectual property of <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-600)' }}>MountZoha</a>. Nothing in these terms grants you any rights to use MountZoha trademarks or brand assets without explicit written permission.
              </p>

              <h5>6. Disclaimer & Limitation of Liability</h5>
              <p>
                WalletVibe is provided on an "AS IS" and "AS AVAILABLE" basis. While we take reasonable measures to maintain uptime and data integrity, <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-600)' }}>MountZoha</a> shall not be held liable for any indirect, incidental, or consequential damages resulting from loss of data, service interruption, or financial tracking inaccuracies.
              </p>

              <h5>7. Governing Law</h5>
              <p>
                These terms shall be governed and construed in accordance with the laws of India, without regard to its conflict of law provisions. Legal proceedings, if any, shall be subjected to the exclusive jurisdiction of the courts located in Anantnag, Jammu &amp; Kashmir, India.
              </p>
            </div>
          )}

          {/* REFUND & CANCELLATION POLICY */}
          {activeTab === 'refund' && (
            <div className="legal-doc-section">
              <h4>
                Refund & Cancellation Policy
              </h4>
              <p className="policy-revision">
                Last Updated: July 22, 2026
              </p>

              <p>
                At <strong>WalletVibe</strong> (a product of <strong><a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>MountZoha</a></strong>), we strive to ensure total customer satisfaction with our digital expense tracking tools and premium subscription services. This policy outlines our cancellation and refund procedures in accordance with payment gateway standards.
              </p>

              <h5>1. Subscription Cancellation</h5>
              <p>
                You may choose to cancel your WalletVibe subscription at any time without penalty or cancellation fees:
              </p>
              <ul>
                <li><strong>Cancellation requests:</strong> Contact the support team at the address below to request cancellation.</li>
                <li><strong>Effect of Cancellation:</strong> Upon cancellation, your subscription will remain active until the end of the current paid billing cycle (monthly or yearly). You will not be charged for subsequent billing periods.</li>
              </ul>

              <h5>2. 7-Day Money-Back Guarantee & Refund Eligibility</h5>
              <p>We offer a hassle-free <strong>7-Day Money-Back Guarantee</strong> for all new subscription purchases under the following conditions:</p>
              <ul>
                <li><strong>Eligibility Period:</strong> Refund requests must be submitted within 7 calendar days from the date of the initial payment transaction.</li>
                <li><strong>Technical Issues / Payment Errors:</strong> If you were double-billed due to a network error, or if payment succeeded but system activation failed and could not be resolved by support, you are eligible for a full 100% refund.</li>
                <li><strong>Non-Eligible Claims:</strong> Refund requests made after 7 days from the transaction date are not eligible for a refund. Renewals that were not cancelled prior to the renewal date will be evaluated on a case-by-case basis.</li>
              </ul>

              <h5>3. Refund Process & Processing Time</h5>
              <div
                style={{
                  background: 'var(--accent-50)',
                  borderLeft: '4px solid var(--accent-600)',
                  padding: '12px 16px',
                  borderRadius: 6,
                  margin: '12px 0 16px',
                }}
              >
                <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: 'var(--accent-700)' }}>
                  <i className="fas fa-clock" style={{ marginRight: 6, color: 'var(--accent-600)' }} />
                  <strong>Refund Processing Window:</strong> Approved refunds will be credited back to your original payment method (Bank Account, UPI, Credit/Debit Card) within <strong>5 to 7 working days</strong>.
                </p>
              </div>

              <h5>4. How to Request a Refund</h5>
              <p>To request a cancellation or refund, please follow these steps:</p>
              <ol>
                <li>
                  Send an email to our dedicated support inbox at{' '}
                  <a href="mailto:walletpro26@gmail.com" style={{ color: 'var(--accent-600)', fontWeight: 600 }}>
                    walletpro26@gmail.com
                  </a>.
                </li>
                <li>Include your <strong>Registered Email Address</strong>, <strong>Razorpay Payment ID</strong> (found on your payment receipt), and a brief explanation of the request.</li>
                <li>Our support team will review your request within 24–48 hours and process the refund if eligible.</li>
              </ol>
            </div>
          )}

          {/* CONTACT US */}
          {activeTab === 'contact' && (
            <div className="legal-doc-section">
              <h4>
                Contact Us
              </h4>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 20 }}>
                We are here to help! If you have any questions, technical support issues, or payment inquiries, please reach out to us using the contact details below.
              </p>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                  gap: 8,
                  marginBottom: 12,
                }}
              >
                {/* Official Business Name */}
                <div
                  style={{
                    background: 'var(--bg-body, #f8fafc)',
                    border: '1px solid var(--border-color, #e2e8f0)',
                    borderRadius: 12,
                    padding: '9px 10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <i className="fas fa-building" style={{ fontSize: 18, color: 'var(--accent-600)' }} />
                    <span style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Legal Entity / Business Name
                    </span>
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                    <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-600)', textDecoration: 'none' }}>MountZoha</a>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Product: WalletVibe (Personal Finance Manager)
                  </div>
                </div>

                {/* Email Address */}
                <div
                  style={{
                    background: 'var(--bg-body, #f8fafc)',
                    border: '1px solid var(--border-color, #e2e8f0)',
                    borderRadius: 12,
                    padding: '9px 10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <i className="fas fa-envelope" style={{ fontSize: 18, color: '#10b981' }} />
                    <span style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Support Email
                    </span>
                  </div>
                  <div>
                    <a
                      href="mailto:walletpro26@gmail.com"
                      style={{ fontSize: 15, fontWeight: 700, color: 'var(--accent-600)', textDecoration: 'none' }}
                    >
                      walletpro26@gmail.com
                    </a>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Secondary: support@nexliftech.space
                  </div>
                </div>

                {/* Phone Number */}
                <div
                  style={{
                    background: 'var(--bg-body, #f8fafc)',
                    border: '1px solid var(--border-color, #e2e8f0)',
                    borderRadius: 12,
                    padding: '9px 10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <i className="fas fa-phone-alt" style={{ fontSize: 18, color: '#f59e0b' }} />
                    <span style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Customer Support Phone / WhatsApp
                    </span>
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                    <a href="https://wa.me/919682547458" target="_blank" rel="noopener noreferrer" style={{ color: '#25D366', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <i className="fab fa-whatsapp" style={{ fontSize: 16 }} /> +91 96825 47458
                    </a>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Call / WhatsApp (Mon - Sat: 10:00 AM to 6:00 PM IST)
                  </div>
                </div>

                {/* Physical Contact Address */}
                <div
                  style={{
                    background: 'var(--bg-body, #f8fafc)',
                    border: '1px solid var(--border-color, #e2e8f0)',
                    borderRadius: 12,
                    padding: '9px 10px',
                    gridColumn: '1 / -1',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <i className="fas fa-map-marker-alt" style={{ fontSize: 18, color: '#ef4444' }} />
                    <span style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Registered Physical Contact Address
                    </span>
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.5 }}>
                    <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--text-primary)', textDecoration: 'none' }}>MountZoha Office</a>,<br />
                    Hardu Shichen Dialgam,<br />
                    Anantnag, Jammu &amp; Kashmir - 192210, India.
                  </div>
                </div>
              </div>

              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.08)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  borderRadius: 10,
                  padding: 16,
                  fontSize: 13,
                  color: '#065f46',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                }}
              >
                <i className="fas fa-info-circle" style={{ fontSize: 18, color: '#10b981', marginTop: 2 }} />
                <div>
                  <strong>Response Commitment:</strong> We aim to acknowledge all customer queries and billing inquiries within 24 hours on business days.
                </div>
              </div>
            </div>
          )}
        </div>

      </div>
    </div>,
    document.body
  )
}
