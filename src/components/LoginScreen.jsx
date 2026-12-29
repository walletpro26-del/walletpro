import { useState, useEffect, lazy, Suspense } from 'react'
import { signInWithGoogle } from '../api/auth'
import { listenAppConfig } from '../api/appConfig'
import { formatUserFriendlyError } from '../utils/userFriendlyError'
import WalletVibeLogo from './WalletVibeLogo'
import InstallBanner from './InstallBanner'

const LegalModal = lazy(() => import('./LegalModal'))
const PreLoginFeaturesModal = lazy(() => import('./PreLoginFeaturesModal'))

const HIGHLIGHTS = [
  ['Expenses', 'Daily logs, categories, payment modes, and receipt attachments.'],
  ['Lend & Borrow', 'Person-wise balances, settlement status, and reminders.'],
  ['Bank Statements', 'CSV and PDF import with duplicate detection.'],
  ['Reports & Offline', 'PDF/CSV exports with offline device access.'],
]

export default function LoginScreen({ registrationError = '', appConfig: initialAppConfig = null }) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(registrationError)
  const [appConfig, setAppConfig] = useState(initialAppConfig)
  const [legalModalTab, setLegalModalTab] = useState(null)
  const [showFeaturesModal, setShowFeaturesModal] = useState(false)
  const [copiedEmail, setCopiedEmail] = useState(false)

  useEffect(() => {
    setError(registrationError)
  }, [registrationError])

  useEffect(() => {
    if (!appConfig) {
      const unsub = listenAppConfig((cfg) => setAppConfig(cfg))
      return unsub
    }
  }, [appConfig])

  async function handleCopyAdminEmail() {
    try {
      await navigator.clipboard.writeText('walletpro26@gmail.com')
      setCopiedEmail(true)
      setTimeout(() => setCopiedEmail(false), 3000)
    } catch {
      setError('Could not copy the email address. Use the contact link to email us.')
    }
  }

  function closeLegalModal() {
    setLegalModalTab(null)
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
  }

  const subscriberLimit = Number(appConfig?.subscriberLimit ?? 10)
  const isUnlimited = subscriberLimit <= 0
  const activeSubscriberCount = Number(appConfig?.activeSubscriberCount ?? 0)
  const isLimitReached = !isUnlimited && activeSubscriberCount >= subscriberLimit

  const monthlyPrice = Number(appConfig?.monthlyPrice || 20)
  const yearlyPrice = Number(appConfig?.yearlyPrice || 150)
  const ultraMonthlyPrice = Number(appConfig?.ultraMonthlyPrice || 49)
  const ultraYearlyPrice = Number(appConfig?.ultraYearlyPrice || 399)
  const ultraComingSoon = appConfig?.ultraComingSoon !== false

  useEffect(() => {
    function handleHashOrQuery() {
      const hash = window.location.hash.replace('#', '').toLowerCase()
      const search = new URLSearchParams(window.location.search).get('page')
      const target = hash || search
      if (['privacy', 'terms', 'refund', 'contact'].includes(target)) {
        setLegalModalTab(target)
        if (hash) {
          window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
        }
      }
    }
    handleHashOrQuery()
    window.addEventListener('hashchange', handleHashOrQuery)
    return () => window.removeEventListener('hashchange', handleHashOrQuery)
  }, [])

  async function handleGoogleLogin() {
    setError('')
    setLoading(true)
    try {
      await signInWithGoogle()
    } catch (err) {
      if (err?.code !== 'auth/popup-closed-by-user' && err?.code !== 'auth/cancelled-popup-request') {
        setError(formatUserFriendlyError(err, 'Could not sign in with Google. Please try again.'))
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-screen lp-page custom-scrollbar">
      <div className="lp-hero-shell">
        <header className="lp-nav">
          <div className="lp-nav-brand">
            <WalletVibeLogo size={28} className="lp-nav-logo" />
            <span className="lp-wordmark">
              Wallet<span>Vibe</span>
            </span>
          </div>
          <button
            type="button"
            className="lp-nav-cta"
            onClick={handleGoogleLogin}
            disabled={loading}
          >
            Sign in
          </button>
        </header>

        <section className="lp-hero" aria-labelledby="lp-hero-heading">
          <div className="lp-hero-copy">
            <h1 id="lp-hero-heading" className="lp-headline">
              Personal finance,<br />kept simple.
            </h1>
            <p className="lp-lead">
              Track daily expenses, lending balances, and bank statements in one private workspace — online or offline.
            </p>
            <p className="lp-inline-meta">
              Web · PWA · Android
            </p>
          </div>

          <aside className="lp-auth-card" aria-label="Sign in to WalletVibe">
            <div className="lp-auth-head">
              <div>
                <h2 className="lp-auth-title">Sign in to WalletVibe</h2>
                <p className="lp-auth-sub">Continue with your Google account.</p>
              </div>
            </div>

            {isLimitReached && (
              <div className="lp-alert lp-alert-warning" role="status">
                <div className="lp-alert-title">
                  <i className="fas fa-exclamation-triangle" aria-hidden="true" />
                  <span>Registration full ({activeSubscriberCount} / {subscriberLimit})</span>
                </div>
                <p className="lp-alert-text">
                  New sign-ups are paused at capacity. Existing users can sign in below.
                </p>
                <div className="lp-alert-actions">
                  <a
                    href="mailto:walletpro26@gmail.com?subject=WalletVibe%20Pro%20New%20User%20Registration%20Request"
                    className="lp-alert-btn-primary"
                  >
                    Contact Admin
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyAdminEmail}
                    className="lp-alert-btn-secondary"
                  >
                    {copiedEmail ? 'Copied' : 'Copy Email'}
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="lp-alert lp-alert-error" role="alert">
                <div className="lp-alert-title">
                  <i className="fas fa-circle-exclamation" aria-hidden="true" />
                  <span>{error}</span>
                </div>
                {!isLimitReached && error.includes('Registration Closed') && (
                  <div className="lp-alert-actions">
                    <a
                      href="mailto:walletpro26@gmail.com?subject=WalletVibe%20Pro%20Registration%20Access%20Request"
                      className="lp-alert-btn-primary"
                    >
                      Email Admin
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyAdminEmail}
                      className="lp-alert-btn-secondary"
                    >
                      {copiedEmail ? 'Copied' : 'Copy Email'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              onClick={handleGoogleLogin}
              disabled={loading}
              className="lp-google-btn"
              type="button"
            >
              {loading ? (
                <>
                  <i className="fas fa-spinner fa-spin" aria-hidden="true" />
                  <span>Signing in...</span>
                </>
              ) : (
                <>
                  <span className="lp-google-icon" aria-hidden="true">
                    <img
                      src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg"
                      alt=""
                      width="18"
                      height="18"
                    />
                  </span>
                  <span>Continue with Google</span>
                </>
              )}
            </button>

            <p className="lp-trial-note">
              3-day free Pro trial for new accounts.
            </p>

            <div className="lp-auth-secondary">
              <button
                type="button"
                className="lp-link-btn"
                onClick={() => setShowFeaturesModal(true)}
              >
                Explore features
              </button>
              <InstallBanner inline />
            </div>

            <p className="lp-auth-security">
              Google sign-in · Private per account
            </p>
          </aside>
        </section>
      </div>

      <main className="lp-main">
        <section className="lp-summary-grid" aria-label="Core features">
          {HIGHLIGHTS.map(([title, desc]) => (
            <div key={title} className="lp-summary-item">
              <h3>{title}</h3>
              <p>{desc}</p>
            </div>
          ))}
        </section>

        <section className="lp-pricing-strip" aria-label="Plans">
          <div className="lp-plan-item">
            <span className="lp-plan-name">Trial</span>
            <strong>₹0</strong>
            <span className="lp-plan-detail">3 days free</span>
          </div>
          <div className="lp-plan-item is-featured">
            <span className="lp-plan-name">Pro</span>
            <strong>₹{yearlyPrice}<span>/yr</span></strong>
            <span className="lp-plan-detail">or ₹{monthlyPrice}/mo · Manual import</span>
          </div>
          <div className="lp-plan-item is-ultra">
            <span className="lp-plan-name">
              Ultra{ultraComingSoon ? ' · Soon' : ''}
            </span>
            <strong>₹{ultraYearlyPrice}<span>/yr</span></strong>
            <span className="lp-plan-detail">or ₹{ultraMonthlyPrice}/mo · Auto bank sync</span>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <span className="lp-footer-copy">
            <strong>WalletVibe</strong> · © {new Date().getFullYear()}{' '}
            <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer">MountZoha</a>
            {' · '}
            <a href="mailto:walletpro26@gmail.com">walletpro26@gmail.com</a>
          </span>
          <nav className="lp-footer-links" aria-label="Legal and support">
            <button type="button" onClick={() => setLegalModalTab('privacy')}>Privacy Policy</button>
            <button type="button" onClick={() => setLegalModalTab('terms')}>Terms &amp; Conditions</button>
            <button type="button" onClick={() => setLegalModalTab('refund')}>Refund Policy</button>
            <button type="button" onClick={() => setLegalModalTab('contact')}>Contact Us</button>
          </nav>
        </div>
      </footer>

      <Suspense fallback={null}>
        {legalModalTab && (
          <LegalModal
            initialTab={legalModalTab}
            onClose={closeLegalModal}
          />
        )}

        {showFeaturesModal && (
          <PreLoginFeaturesModal
            onClose={() => setShowFeaturesModal(false)}
          />
        )}
      </Suspense>
    </div>
  )
}
