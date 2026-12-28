import useToolDialog from './useToolDialog'
import useHorizontalSwipe from './useHorizontalSwipe'
import { getNextItemOnSwipe } from '../utils/tabSwipe'
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'

const TABS = [
  ['privacy', 'Privacy'],
  ['terms', 'Terms'],
  ['refund', 'Refunds'],
  ['contact', 'Contact'],
]

export default function LegalModal({ initialTab = 'privacy', onClose }) {
  const [activeTab, setActiveTab] = useState(initialTab)
  const dialogRef = useToolDialog(onClose)
  const tabIds = TABS.map(([id]) => id)
  const swipeHandlers = useHorizontalSwipe({
    onPrev: () => {
      const prev = getNextItemOnSwipe(tabIds, activeTab, 'prev')
      if (prev) setActiveTab(prev)
      else onClose?.()
    },
    onNext: () => {
      const next = getNextItemOnSwipe(tabIds, activeTab, 'next')
      if (next) setActiveTab(next)
    },
  })

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  return createPortal(
    <div className="modal-overlay drawer-overlay" style={{ zIndex: 100000 }}>
      <div className="modal-backdrop" onClick={onClose} />
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="legal-title" className="modal-container policy-drawer legal-modal-drawer" {...swipeHandlers}>
        <div className="tool-dialog-header">
          <h3 id="legal-title">Legal &amp; Governance</h3>
          <button type="button" aria-label="Back from legal and governance" onClick={onClose}>←</button>
        </div>
        <nav className="policy-nav" aria-label="Legal sections">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div key={activeTab} className="policy-body custom-scrollbar">
          {/* PRIVACY POLICY */}
          {activeTab === 'privacy' && (
            <article className="legal-doc-section legal-doc-sheet">
              <div className="legal-doc-head">
                <h4>Privacy Policy</h4>
                <span className="policy-revision">Updated July 22, 2026</span>
              </div>

              <p>
                At <strong>WalletVibe</strong> (operated by{' '}
                <strong><a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" className="legal-link-plain">MountZoha</a></strong>), accessible from{' '}
                <a href="https://walletvibe.netlify.app" target="_blank" rel="noopener noreferrer">walletvibe.netlify.app</a>,
                one of our main priorities is the privacy of our visitors and registered users. This Privacy Policy document outlines the types of information collected and recorded by WalletVibe and how we use it.
              </p>

              <h5>1. Information We Collect</h5>
              <p>When you register for or use WalletVibe, we may collect the following personal and financial tracking information:</p>
              <ul>
                <li><strong>Account Information:</strong> Name, Email Address, and Profile picture supplied via Google OAuth via Firebase Authentication.</li>
                <li><strong>Financial Transaction Records:</strong> Expense items, amount, categories, payment methods, lending/borrowing logs, and notes entered voluntarily by you.</li>
                <li><strong>Technical &amp; Usage Data:</strong> Internet Protocol (IP) address, browser type, device type, operating system, and timestamp of logins.</li>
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

              <h5>3. Data Storage &amp; Security</h5>
              <p>
                Your privacy is paramount. Your financial logs and budget records are encrypted in transit and at rest using standard cloud infrastructure provided by Firebase / Google Cloud. We do not sell, rent, or trade your personal or financial data to third-party advertisers or data brokers under any circumstances.
              </p>

              <h5>4. Third-Party Services</h5>
              <p>We utilize trusted third-party service providers to power key features of our platform:</p>
              <ul>
                <li><strong>Google Firebase:</strong> Used for secure user authentication and cloud database sync.</li>
                <li><strong>Razorpay Software Private Limited:</strong> Used as our payment gateway for processing subscription fees securely. Payment card/UPI details are handled directly by Razorpay under PCI-DSS compliance. WalletVibe does not store your raw credit card or bank credentials.</li>
              </ul>

              <h5>5. Data Retention &amp; Deletion</h5>
              <p>
                You retain full ownership of your data. You may export or request complete deletion of your account and stored expense history at any time by contacting our support team at{' '}
                <a href="mailto:walletpro26@gmail.com">walletpro26@gmail.com</a>.
              </p>

              <h5>6. Updates to This Policy</h5>
              <p>
                We may update our Privacy Policy from time to time to reflect regulatory changes or service enhancements. Any modifications will be posted on this page with an updated revision date.
              </p>
            </article>
          )}

          {/* TERMS & CONDITIONS */}
          {activeTab === 'terms' && (
            <article className="legal-doc-section legal-doc-sheet">
              <div className="legal-doc-head">
                <h4>Terms &amp; Conditions</h4>
                <span className="policy-revision">Updated July 22, 2026</span>
              </div>

              <p>
                Welcome to <strong>WalletVibe</strong>. These Terms and Conditions outline the rules and regulations for the use of{' '}
                <strong><a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" className="legal-link-plain">MountZoha</a></strong>’s Website and Web Application located at{' '}
                <a href="https://walletvibe.netlify.app" target="_blank" rel="noopener noreferrer">https://walletvibe.netlify.app</a>.
              </p>

              <h5>1. Acceptance of Terms</h5>
              <p>
                By accessing or using WalletVibe, you agree to be bound by these Terms &amp; Conditions and all applicable laws and regulations. If you do not agree with any part of these terms, you are prohibited from using or accessing this application.
              </p>

              <h5>2. Account Registration &amp; Responsibilities</h5>
              <p>
                To use WalletVibe, you must sign in using a valid Google account. You are responsible for maintaining the confidentiality of your credentials and for all activities that occur under your account.
              </p>

              <h5>3. Subscriptions &amp; Payment Terms</h5>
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
                The WalletVibe platform, logos, UI designs, code base, and branding are the exclusive intellectual property of{' '}
                <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer">MountZoha</a>. Nothing in these terms grants you any rights to use MountZoha trademarks or brand assets without explicit written permission.
              </p>

              <h5>6. Disclaimer &amp; Limitation of Liability</h5>
              <p>
                WalletVibe is provided on an &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; basis. While we take reasonable measures to maintain uptime and data integrity,{' '}
                <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer">MountZoha</a> shall not be held liable for any indirect, incidental, or consequential damages resulting from loss of data, service interruption, or financial tracking inaccuracies.
              </p>

              <h5>7. Governing Law</h5>
              <p>
                These terms shall be governed and construed in accordance with the laws of India, without regard to its conflict of law provisions. Legal proceedings, if any, shall be subjected to the exclusive jurisdiction of the courts located in Anantnag, Jammu &amp; Kashmir, India.
              </p>
            </article>
          )}

          {/* REFUND & CANCELLATION POLICY */}
          {activeTab === 'refund' && (
            <article className="legal-doc-section legal-doc-sheet">
              <div className="legal-doc-head">
                <h4>Refund &amp; Cancellation Policy</h4>
                <span className="policy-revision">Updated July 22, 2026</span>
              </div>

              <p>
                At <strong>WalletVibe</strong> (a product of{' '}
                <strong><a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" className="legal-link-plain">MountZoha</a></strong>), we strive to ensure total customer satisfaction with our digital expense tracking tools and premium subscription services. This policy outlines our cancellation and refund procedures in accordance with payment gateway standards.
              </p>

              <h5>1. Subscription Cancellation</h5>
              <p>
                You may choose to cancel your WalletVibe subscription at any time without penalty or cancellation fees:
              </p>
              <ul>
                <li><strong>Cancellation requests:</strong> Contact the support team at the address below to request cancellation.</li>
                <li><strong>Effect of Cancellation:</strong> Upon cancellation, your subscription will remain active until the end of the current paid billing cycle (monthly or yearly). You will not be charged for subsequent billing periods.</li>
              </ul>

              <h5>2. 7-Day Money-Back Guarantee &amp; Refund Eligibility</h5>
              <p>We offer a hassle-free <strong>7-Day Money-Back Guarantee</strong> for all new subscription purchases under the following conditions:</p>
              <ul>
                <li><strong>Eligibility Period:</strong> Refund requests must be submitted within 7 calendar days from the date of the initial payment transaction.</li>
                <li><strong>Technical Issues / Payment Errors:</strong> If you were double-billed due to a network error, or if payment succeeded but system activation failed and could not be resolved by support, you are eligible for a full 100% refund.</li>
                <li><strong>Non-Eligible Claims:</strong> Refund requests made after 7 days from the transaction date are not eligible for a refund. Renewals that were not cancelled prior to the renewal date will be evaluated on a case-by-case basis.</li>
              </ul>

              <h5>3. Refund Process &amp; Processing Time</h5>
              <div className="legal-callout">
                <i className="fas fa-clock" aria-hidden="true" />
                <div>
                  <strong>Refund Processing Window:</strong> Approved refunds are credited back to your original payment method (Bank Account, UPI, Credit/Debit Card) within <strong>5 to 7 working days</strong>.
                </div>
              </div>

              <h5>4. How to Request a Refund</h5>
              <p>To request a cancellation or refund, please follow these steps:</p>
              <ol>
                <li>
                  Send an email to our dedicated support inbox at{' '}
                  <a href="mailto:walletpro26@gmail.com">walletpro26@gmail.com</a>.
                </li>
                <li>Include your <strong>Registered Email Address</strong>, <strong>Razorpay Payment ID</strong> (found on your payment receipt), and a brief explanation of the request.</li>
                <li>Our support team will review your request within 24–48 hours and process the refund if eligible.</li>
              </ol>
            </article>
          )}

          {/* CONTACT US */}
          {activeTab === 'contact' && (
            <section className="legal-doc-section legal-contact-view" aria-labelledby="legal-contact-heading">
              <div className="legal-doc-head">
                <h4 id="legal-contact-heading">Contact Us</h4>
              </div>
              <p className="legal-contact-intro">
                Need help with WalletVibe, technical support, or a billing inquiry? Reach out using any of the details below.
              </p>

              <div className="legal-contact-card">
                <div className="legal-contact-row">
                  <span className="legal-contact-icon" aria-hidden="true">
                    <i className="fas fa-building" />
                  </span>
                  <div className="legal-contact-content">
                    <span className="legal-contact-label">Legal Entity</span>
                    <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" className="legal-contact-value">
                      MountZoha
                    </a>
                    <span className="legal-contact-meta">WalletVibe · Personal Finance Manager</span>
                  </div>
                </div>

                <div className="legal-contact-row">
                  <span className="legal-contact-icon" aria-hidden="true">
                    <i className="fas fa-envelope" />
                  </span>
                  <div className="legal-contact-content">
                    <span className="legal-contact-label">Support Email</span>
                    <a href="mailto:walletpro26@gmail.com" className="legal-contact-value">
                      walletpro26@gmail.com
                    </a>
                    <span className="legal-contact-meta">
                      Secondary:{' '}
                      <a href="mailto:support@nexliftech.space" className="legal-link-muted">support@nexliftech.space</a>
                    </span>
                  </div>
                </div>

                <div className="legal-contact-row">
                  <span className="legal-contact-icon" aria-hidden="true">
                    <i className="fas fa-phone-alt" />
                  </span>
                  <div className="legal-contact-content">
                    <span className="legal-contact-label">Phone &amp; WhatsApp</span>
                    <div className="legal-contact-inline-actions">
                      <a href="tel:+919682547458" className="legal-contact-value">+91 96825 47458</a>
                      <a
                        href="https://wa.me/919682547458"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="legal-whatsapp-pill"
                      >
                        <i className="fab fa-whatsapp" aria-hidden="true" />
                        WhatsApp
                      </a>
                    </div>
                    <span className="legal-contact-meta">Mon – Sat · 10:00 AM – 6:00 PM IST</span>
                  </div>
                </div>

                <div className="legal-contact-row">
                  <span className="legal-contact-icon" aria-hidden="true">
                    <i className="fas fa-map-marker-alt" />
                  </span>
                  <div className="legal-contact-content">
                    <span className="legal-contact-label">Registered Address</span>
                    <div className="legal-contact-address">
                      <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer" className="legal-link-plain">MountZoha Office</a>, Hardu Shichen Dialgam,<br />
                      Anantnag, Jammu &amp; Kashmir – 192210, India
                    </div>
                  </div>
                </div>
              </div>

              <div className="legal-callout">
                <i className="fas fa-info-circle" aria-hidden="true" />
                <div>
                  <strong>Response Commitment:</strong> We aim to acknowledge all customer queries and billing inquiries within 24 hours on business days.
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
