import { useEffect, useState, useCallback, useMemo, useRef, useDeferredValue, lazy, Suspense } from 'react'
import { onAuthChange, signOut } from './api/auth'
import { auth } from './firebase'
import {
  addExpense, updateExpense, deleteExpense,
  getAllExpenses, computeSuggestions, computeExpenseStatsLocally,
} from './api/expenses'
import {
  addLending, updateLending, deleteLending,
  getAllLending, computeLendingStatsLocally, getLendingLabel,
  propagatePersonContact, syncMissingPersonContacts,
} from './api/lending'
import {
  applyContactToRecords,
  buildContactSyncPlan,
  buildPersonContactMap,
  resolvePersonContact,
} from './utils/personContacts'

import { getSubscriptionStatus, listenSubscriptionStatus, isAdminEmail, ensureUserProfile } from './api/subscription'
import { listenAppConfig, readCachedAppConfig } from './api/appConfig'
import { loadSnapshot } from './api/localCache'
import { fetchBankTransactionsFromFirestore, parseSafeDate, deleteBankTransaction } from './api/bankTransactions'
import { formatUserFriendlyError } from './utils/userFriendlyError'

import InstallBanner from './components/InstallBanner'
import UpdateBanner from './components/UpdateBanner'
import OfflineSyncBanner from './components/OfflineSyncBanner'
import Header from './components/Header'
import EntryDrawer from './components/EntryDrawer'
import TransactionList from './components/TransactionList'
import OverviewStats from './components/OverviewStats'
import { buildExpenseStatDetail, buildLendingStatDetail } from './utils/overviewStats'
import { appendTransactionHistory, initTransactionHistory } from './utils/transactionHistory'
import TransactionSearch from './components/TransactionSearch'
import { getDefaultScopesForTab } from './utils/transactionSearch'
import {
  getNextTabOnSwipe,
  isEdgeTouch,
  isSwipeEligibleViewport,
  resolveHorizontalSwipe,
  shouldIgnoreSwipeTarget,
} from './utils/tabSwipe'
import { showAlert } from './components/CustomDialogModal'
import { registerDeviceSession, listenDeviceSession, clearDeviceSession } from './api/deviceSession'
import AppLockScreen, { cancelActiveBiometricPrompt, resetBiometricAutoPromptGuard } from './components/AppLockScreen'
import {
  clearAppHidden,
  clearAppLock,
  clearNoCloudAppLockConfirmed,
  hasConfirmedNoCloudAppLock,
  isAppLockEnabled,
  readAppLockConfig,
  recordAppHidden,
  shouldLockAfterResume,
} from './utils/appLock'
import { listenCloudAppLock, resetCloudAppLock } from './api/appLockSync'
import { readDefaultPaymentMode } from './utils/paymentModes'

// Code-split views, forms & modals for fast mobile cold start
const LoginScreen = lazy(() => import('./components/LoginScreen'))
const ExpenseForm = lazy(() => import('./components/ExpenseForm'))
const LendingForm = lazy(() => import('./components/LendingForm'))
const StatDetailDrawer = lazy(() => import('./components/StatDetailDrawer'))
const TransactionModal = lazy(() => import('./components/TransactionModal'))
const SubscriptionModal = lazy(() => import('./components/SubscriptionModal'))
const AdminPanel = lazy(() => import('./components/AdminPanel'))
const PersonMergeModal = lazy(() => import('./components/PersonMergeModal'))
const ReportsView = lazy(() => import('./components/ReportsView'))
const SettingsModal = lazy(() => import('./components/SettingsModal'))
const CsvImportModal = lazy(() => import('./components/CsvImportModal'))
const BankSearchModal = lazy(() => import('./components/BankSearchModal'))
const BankHistoryView = lazy(() => import('./components/BankHistoryView'))
const MigrationTool = lazy(() => import('./components/MigrationTool'))
const LegalModal = lazy(() => import('./components/LegalModal'))
const RatingModal = lazy(() => import('./components/RatingModal'))
const AboutModal = lazy(() => import('./components/AboutModal'))

function LazyLoader({ isView = false }) {
  return <div role="status" aria-label="Loading view" style={{ display: 'grid', placeItems: 'center', padding: isView ? '32px 20px' : '24px 20px' }}>
    <span aria-hidden="true" className="view-loading-spinner" />
  </div>
}

// Record when the app opened (for update banner age check)
window.__wv_open_time = Date.now()

export default function App({
  bootLockActive = false,
  bootUnlockedUid = '',
  onBootAuthResolved,
  onBootLockCleared,
  onBootLockUpdated,
  onBootForgotPinReady,
} = {}) {
  // Auth
  const [authState, setAuthState] = useState({ loggedIn: false, uid: null, email: '', name: '' })
  const [authReady, setAuthReady] = useState(false)
  const [isAppLocked, setIsAppLocked] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const signingOutRef = useRef(false)
  const [lockSyncReady, setLockSyncReady] = useState(false)
  const [lockConfigVersion, setLockConfigVersion] = useState(0)
  const [bootLockHint] = useState(() => {
    try {
      const lastUid = localStorage.getItem('wv_last_uid') || ''
      const lastEmail = localStorage.getItem('wv_last_email') || ''
      const cfg = lastUid ? readAppLockConfig(lastUid) : null
      if (lastUid && cfg?.enabled) {
        return { uid: lastUid, email: lastEmail, name: lastEmail ? lastEmail.split('@')[0] : '' }
      }
    } catch {}
    return null
  })
  const bootLockUser = useMemo(
    () => (bootLockHint ? { loggedIn: true, ...bootLockHint } : null),
    [bootLockHint]
  )
  const [preUnlockedUid, setPreUnlockedUid] = useState(() => bootUnlockedUid || '')
  const preUnlockedUidRef = useRef(bootUnlockedUid || '')
  const consumedBootUnlockRef = useRef('')
  const settingsDevicePromptRef = useRef(false)
  const devicePromptHiddenAtRef = useRef(0)
  const handleBiometricPromptChange = useCallback((active) => {
    settingsDevicePromptRef.current = active
  }, [])
  const handleAppUnlock = useCallback((targetUid) => {
    clearAppHidden()
    if (document.visibilityState === 'hidden') recordAppHidden()
    if (targetUid) {
      preUnlockedUidRef.current = targetUid
      setPreUnlockedUid(targetUid)
    }
    setIsAppLocked(false)
  }, [])
  const lockAppNow = useCallback(() => {
    clearAppHidden()
    devicePromptHiddenAtRef.current = 0
    resetBiometricAutoPromptGuard()
    setIsAppLocked(true)
  }, [])
  const onBootAuthResolvedRef = useRef(onBootAuthResolved)
  const onBootLockClearedRef = useRef(onBootLockCleared)
  const onBootLockUpdatedRef = useRef(onBootLockUpdated)
  const handleLogoutRef = useRef(null)
  useEffect(() => { onBootAuthResolvedRef.current = onBootAuthResolved }, [onBootAuthResolved])
  useEffect(() => { onBootLockClearedRef.current = onBootLockCleared }, [onBootLockCleared])
  useEffect(() => { onBootLockUpdatedRef.current = onBootLockUpdated }, [onBootLockUpdated])
  useEffect(() => {
    if (bootUnlockedUid && consumedBootUnlockRef.current !== bootUnlockedUid) {
      consumedBootUnlockRef.current = bootUnlockedUid
      handleAppUnlock(bootUnlockedUid)
    }
  }, [bootUnlockedUid, handleAppUnlock])
  useEffect(() => {
    if (!onBootForgotPinReady) return
    onBootForgotPinReady(() => handleLogoutRef.current?.({ resetAppLock: true, uidOverride: bootLockUser?.uid || '' }))
  }, [onBootForgotPinReady, bootLockUser?.uid])
  const activeAccount = useRef('')
  const dashboardRequest = useRef(0)
  const contactSyncSignatureRef = useRef('')

  // Navigation
  const savedLastTab = localStorage.getItem('wv_last_active_tab')
  const startScreen = localStorage.getItem('wv_startScreen') || localStorage.getItem('wp_startScreen') || 'expense'
  const initialTab = savedLastTab || startScreen
  const [activeTab, setActiveTabState] = useState(initialTab)
  const [newEntryOpen, setNewEntryOpen] = useState(false)
  const [statDetailStack, setStatDetailStack] = useState([])
  const [bottomToolbarSlot, setBottomToolbarSlot] = useState(null)
  const [searchScopes, setSearchScopes] = useState(() => getDefaultScopesForTab(initialTab))
  const [tabSearchQueries, setTabSearchQueries] = useState({ expense: '', lending: '', bank: '', reports: '' })
  const [reportsSearchMeta, setReportsSearchMeta] = useState({ ready: false, type: 'expense', items: [] })
  const [tabTransition, setTabTransition] = useState('')
  const entryDefaults = useRef({})
  const mainContentRef = useRef(null)
  const swipeStateRef = useRef(null)

  function setActiveTab(tab) {
    if (tab !== activeTab) {
      setNewEntryOpen(false)
      setStatDetailStack([])
      setSearchScopes(getDefaultScopesForTab(tab))
    }
    setActiveTabState(tab)
    try {
      localStorage.setItem('wv_last_active_tab', tab)
    } catch (e) {}
  }

  // Data — hydrated once auth resolves from UID-scoped offline snapshots (avoids redundant mount reads)
  const [allExpenses, setAllExpenses] = useState([])
  const [allLending, setAllLending] = useState([])
  const [stats, setStats] = useState(() => ({
    expense: computeExpenseStatsLocally([]),
    lending: computeLendingStatsLocally([]),
  }))
  const [recentExpenses, setRecentExpenses] = useState([])
  const [recentLending, setRecentLending] = useState([])
  const [bankRecords, setBankRecords] = useState([])

  // Memoized derived calculations
  const suggestions = useMemo(() => computeSuggestions(allExpenses), [allExpenses])

  const expenseSearchItems = useMemo(() => allExpenses.map((e) => ({
    ...e,
    sheet: 'expense',
    isLend: false,
    dateObj: parseSafeDate(e.dateObj || e.date),
  })), [allExpenses])

  const lendingSearchItems = useMemo(() => allLending.map((l) => ({
    ...l,
    sheet: 'lending',
    isLend: true,
    dateObj: parseSafeDate(l.dateObj || l.date),
  })), [allLending])

  const reportsSearchItems = reportsSearchMeta.ready ? reportsSearchMeta.items : expenseSearchItems

  const handleReportSearchItemsChange = useCallback((items, type) => {
    setReportsSearchMeta({ ready: true, type, items })
  }, [])

  const activeTabKey = ['expense', 'lending', 'bank', 'reports'].includes(activeTab) ? activeTab : 'expense'
  const activeSearchQuery = tabSearchQueries[activeTabKey] || ''
  const setActiveSearchQuery = useCallback((val) => {
    setTabSearchQueries((prev) => ({ ...prev, [activeTabKey]: val }))
  }, [activeTabKey])
  const effectiveBankSearch = searchScopes.includes('bank') ? (tabSearchQueries.bank || '') : ''
  const effectiveReportSearch = searchScopes.includes('reports') ? (tabSearchQueries.reports || '') : ''
  const deferredBankSearch = useDeferredValue(effectiveBankSearch)
  const deferredReportSearch = useDeferredValue(effectiveReportSearch)
  const handleOpenBankImport = useCallback(() => setShowBankSearch(true), [])
  const handleClearBankSearch = useCallback(() => setTabSearchQueries((prev) => ({ ...prev, bank: '' })), [])
  const handleClearReportSearch = useCallback(() => setTabSearchQueries((prev) => ({ ...prev, reports: '' })), [])

  // UI State
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [registrationError, setRegistrationError] = useState('')
  const [sessionNotice, setSessionNotice] = useState('')

  // Modals
  const [selectedTxn, setSelectedTxn] = useState(null)
  const [showSettings, setShowSettings] = useState(false)
  const [csvImportModalType, setCsvImportModalType] = useState(null) // 'expense' | 'lending' | null
  const [showBankSearch, setShowBankSearch] = useState(false)
  const [showMergeModal, setShowMergeModal] = useState(false)
  const [showMigration, setShowMigration] = useState(false)
  const [migrationUrl, setMigrationUrl] = useState('')
  const [legalModalTab, setLegalModalTab] = useState(null)
  const [showRatingModal, setShowRatingModal] = useState(false)
  const [showAboutModal, setShowAboutModal] = useState(false)

  function closeLegalModal() {
    setLegalModalTab(null)
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
  }

  // URL Hash or Query parameter listener for legal documents & notification deep links
  useEffect(() => {
    function handleHashOrQuery() {
      const searchParams = new URLSearchParams(window.location.search)
      const hash = window.location.hash.replace('#', '').toLowerCase()
      const pageTarget = searchParams.get('page')
      const actionTarget = searchParams.get('action')

      const legalTarget = hash || pageTarget
      if (['privacy', 'terms', 'refund', 'contact'].includes(legalTarget)) {
        setLegalModalTab(legalTarget)
        if (hash) {
          window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
        }
      }

      if (actionTarget) {
        const act = actionTarget.toLowerCase()
        if (['subscription', 'upgrade', 'pro', 'plan'].includes(act)) {
          setShowSubscriptionModal(true)
        } else if (['admin', 'adminpanel'].includes(act)) {
          setShowAdminPanel(true)
        } else if (['bank', 'ifsc'].includes(act)) {
          setShowBankSearch(true)
        } else if (['settings', 'config'].includes(act)) {
          setShowSettings(true)
        } else if (['update', 'android-update'].includes(act)) {
          window.__wv_pending_android_update_check = true
          window.dispatchEvent(new CustomEvent('wv-check-android-update'))
        }
        // Clean query parameter after triggering action cleanly
        window.history.replaceState(window.history.state, '', window.location.pathname)
      }
    }
    handleHashOrQuery()
    window.addEventListener('hashchange', handleHashOrQuery)
    return () => window.removeEventListener('hashchange', handleHashOrQuery)
  }, [])

  // Edit state
  const [editExpense, setEditExpense] = useState(null)
  const [editLending, setEditLending] = useState(null)

  // Subscription state
  const [subscriptionState, setSubscriptionState] = useState({ active: false, isAdmin: false, status: 'checking', plan: 'none' })
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false)
  const [showAdminPanel, setShowAdminPanel] = useState(false)

  // App configuration (dynamic pricing, announcement, etc.) — hydrated immediately from local cache
  const [appConfig, setAppConfig] = useState(() => readCachedAppConfig())

  // Auth listener
  useEffect(() => {
    const unsub = onAuthChange((state) => {
      const nextUid = state.uid || ''
      const prevUid = activeAccount.current
      activeAccount.current = nextUid
      dashboardRequest.current++
      setLoading(false)
      setSubscriptionState({ active: false, isAdmin: false, status: 'checking', plan: 'none' })
      setSelectedTxn(null)
      setEditExpense(null)
      setEditLending(null)
      setNewEntryOpen(false)
      entryDefaults.current = {}
      setShowAdminPanel(false)
      setTabSearchQueries({ expense: '', lending: '', bank: '', reports: '' })
      setReportsSearchMeta({ ready: false, type: 'expense', items: [] })

      if (state.loggedIn && state.uid) {
        try {
          localStorage.setItem('wv_last_uid', state.uid)
          localStorage.setItem('wv_last_email', state.email || '')
        } catch {}

        if (isAdminEmail(state.email)) {
          const adminSub = { active: true, isAdmin: true, status: 'active', plan: 'lifetime_admin' }
          setSubscriptionState(adminSub)
          try { localStorage.setItem('wv_sub_status', JSON.stringify(adminSub)) } catch {}
        }

        // Fast instant local snapshot re-hydration for the logged in user without flashing empty arrays first
        const ensureDate = (item) => (item?.dateObj instanceof Date && !isNaN(item.dateObj.getTime()))
          ? item.dateObj
          : parseSafeDate(item?.dateObj || item?.date)
        const cachedExp = loadSnapshot('expenses', state.uid) || []
        const cachedLend = loadSnapshot('lending', state.uid) || []
        const cachedBank = loadSnapshot('bank', state.uid) || []
        const parsedExp = cachedExp
          .map((e) => ({ ...e, amount: parseFloat(e.amount) || 0, dateObj: ensureDate(e) }))
          .sort((a, b) => b.dateObj - a.dateObj)
        const parsedLend = cachedLend
          .map((l) => ({ ...l, amount: parseFloat(l.amount) || 0, dateObj: ensureDate(l) }))
          .sort((a, b) => b.dateObj - a.dateObj)
        const parsedBank = cachedBank.map((b) => ({
          ...b,
          sheet: 'bank',
          isLend: false,
          amount: parseFloat(b.debit || b.credit || 0),
          category: b.bank || 'Bank',
          details: b.description || b.narration || '',
          dateObj: ensureDate(b),
        }))

        setAllExpenses(parsedExp)
        setRecentExpenses(parsedExp.slice(0, 20))
        setAllLending(parsedLend)
        setRecentLending(parsedLend.slice(0, 20))
        setBankRecords(parsedBank)
        setStats({
          expense: computeExpenseStatsLocally(parsedExp),
          lending: computeLendingStatsLocally(parsedLend),
        })
        const localLock = readAppLockConfig(state.uid)
        const knownNoLock = !localLock && hasConfirmedNoCloudAppLock(state.uid)
        const alreadyUnlockedThisBoot = preUnlockedUidRef.current === state.uid
        setIsAppLocked(Boolean(localLock?.enabled) && !alreadyUnlockedThisBoot)
        setLockSyncReady(Boolean(localLock || knownNoLock))
        if (document.visibilityState === 'hidden' && localLock?.enabled && alreadyUnlockedThisBoot) {
          recordAppHidden()
        } else {
          clearAppHidden()
        }
        setAuthState(state)
        setAuthReady(true)
        onBootAuthResolvedRef.current?.(state)
      } else {
        if (prevUid || !state.loggedIn) {
          setAllExpenses([])
          setAllLending([])
          setRecentExpenses([])
          setRecentLending([])
          setBankRecords([])
          setStats({ expense: computeExpenseStatsLocally([]), lending: computeLendingStatsLocally([]) })
        }
        preUnlockedUidRef.current = ''
        setPreUnlockedUid('')
        settingsDevicePromptRef.current = false
        devicePromptHiddenAtRef.current = 0
        resetBiometricAutoPromptGuard()
        setIsAppLocked(false)
        setLockSyncReady(true)
        clearAppHidden()
        setAuthState(state)
        setAuthReady(true)
        onBootAuthResolvedRef.current?.(state)
      }
    })
    return unsub
  }, [])

  // Cross-device App Lock sync (applies PIN & lock settings across Android/mobile/desktop web)
  useEffect(() => {
    if (!authState.loggedIn || !authState.uid) return
    const uid = authState.uid
    const hasKnownLockState = Boolean(readAppLockConfig(uid) || hasConfirmedNoCloudAppLock(uid))
    const fallbackTimer = hasKnownLockState
      ? null
      : setTimeout(
          () => setLockSyncReady(true),
          typeof navigator !== 'undefined' && navigator.onLine === false ? 0 : 1200
        )

    const unsub = listenCloudAppLock(uid, {
      onUpdate: (result) => {
        if (signingOutRef.current) return
        setLockConfigVersion((v) => v + 1)
        onBootLockUpdatedRef.current?.()
        if (result.action === 'clear-local') {
          clearAppHidden()
          setIsAppLocked(false)
          onBootLockClearedRef.current?.()
        } else if (result.action === 'apply-cloud' && result.config) {
          if (!result.config.enabled) {
            clearAppHidden()
            setIsAppLocked(false)
            onBootLockClearedRef.current?.()
          } else if (!result.prevConfig?.enabled) {
            clearAppHidden()
            resetBiometricAutoPromptGuard()
            setIsAppLocked(true)
          }
        }
      },
      onSettled: () => {
        if (fallbackTimer !== null) clearTimeout(fallbackTimer)
        setLockSyncReady(true)
      },
    })

    return () => {
      if (fallbackTimer !== null) clearTimeout(fallbackTimer)
      unsub?.()
    }
  }, [authState.loggedIn, authState.uid])

  const showingBootLock = !authReady && Boolean(bootLockUser) && preUnlockedUid !== bootLockUser.uid
  const appUiReady = showingBootLock || (authReady && (!authState.loggedIn || lockSyncReady))

  // Fade out startup loader only after React has painted the ready view (prevents blank frame flicker)
  useEffect(() => {
    if (appUiReady) {
      const loader = document.getElementById('startup-loader')
      if (loader) {
        let removeTimer
        const frame = requestAnimationFrame(() => {
          loader.classList.add('is-hiding')
          removeTimer = setTimeout(() => loader.remove(), 150)
        })
        return () => {
          cancelAnimationFrame(frame)
          clearTimeout(removeTimer)
        }
      }
    }
  }, [appUiReady])

  // A locked screen owns its prompt. Only an already-open settings prompt can
  // cause a short visibility round trip while the dashboard is unlocked.
  useEffect(() => {
    if (!authState.loggedIn || !authState.uid || isAppLocked || bootLockActive) return
    const handleVisibility = () => {
      const now = Date.now()
      if (document.visibilityState === 'hidden') {
        if (!isAppLockEnabled(authState.uid)) return
        devicePromptHiddenAtRef.current = settingsDevicePromptRef.current ? now : 0
        recordAppHidden(now)
      } else if (document.visibilityState === 'visible') {
        const shouldLock = shouldLockAfterResume(authState.uid, now, undefined, undefined, devicePromptHiddenAtRef.current)
        devicePromptHiddenAtRef.current = 0
        clearAppHidden()
        if (shouldLock) {
          resetBiometricAutoPromptGuard()
          setIsAppLocked(true)
        }
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [authState.loggedIn, authState.uid, isAppLocked, bootLockActive])

  // Apply saved theme
  useEffect(() => {
    const theme = localStorage.getItem('wv_theme') || localStorage.getItem('wp_theme') || 'light'
    document.documentElement.setAttribute('data-theme', theme)
  }, [])

  useEffect(() => {
    if (!authState.loggedIn) return

    if (!window.history.state?.walletVibeTab) {
      window.history.replaceState({ ...window.history.state, walletVibeTab: activeTab }, '')
    }
    function restoreTab(event) {
      const tab = event.state?.walletVibeTab
      if (['expense', 'lending', 'bank', 'reports'].includes(tab)) setActiveTab(tab)
    }
    window.addEventListener('popstate', restoreTab)
    return () => window.removeEventListener('popstate', restoreTab)
  }, [authState.loggedIn, activeTab])

  // Defer background Firestore sync & session registration until after first paint and unlock
  // so App Lock / fingerprint sensor and initial UI never contend with Firestore traffic.
  const canStartBackgroundSync = appUiReady && authState.loggedIn && Boolean(authState.uid) && !isAppLocked && !bootLockActive
  useEffect(() => {
    if (authReady !== true) return
    let unsubConfig = null
    let unsubSub = null
    let unsubSession = null

    if (!authState.loggedIn) {
      const timer = setTimeout(() => {
        unsubConfig = listenAppConfig((cfg) => setAppConfig(cfg))
      }, 0)
      return () => {
        clearTimeout(timer)
        unsubConfig?.()
      }
    }

    if (!canStartBackgroundSync) return

    const snapshotUser = authState
    let cancelled = false
    const timer = setTimeout(() => {
      unsubConfig = listenAppConfig((cfg) => setAppConfig(cfg))

      ensureUserProfile(snapshotUser).catch((err) => {
        if (err?.code === 'REGISTRATION_CLOSED_LIMIT_REACHED' || err?.message?.includes('REGISTRATION_CLOSED_LIMIT_REACHED')) {
          clearDeviceSession()
          cancelActiveBiometricPrompt()
          resetBiometricAutoPromptGuard()
          onBootLockClearedRef.current?.()
          signOut().catch(() => {})
          setAuthState({ loggedIn: false, uid: null, email: '', name: '' })
          setIsAppLocked(false)
          setLockSyncReady(true)
          const limitVal = err?.message?.split(':')[1] || '30'
          setRegistrationError(
            `🚫 Registration Paused: Online subscriber capacity is full (${limitVal} active accounts max). Brand new account registrations are currently paused. Please contact admin (walletpro26@gmail.com) for direct account access.`
          )
        }
      })

      unsubSub = listenSubscriptionStatus(snapshotUser.uid, snapshotUser.email, (sub) => {
        setSubscriptionState(sub)
        try {
          localStorage.setItem('wv_sub_status', JSON.stringify(sub))
        } catch {}
        if (sub.active || sub.isAdmin) {
          setShowSubscriptionModal(false)
        }
      })

      // Register this device's session ID before subscribing so stale cached snapshots
      // from a previous login never bounce a newly signed-in user right back out.
      registerDeviceSession(snapshotUser)
        .catch(() => {})
        .finally(() => {
          if (cancelled) return
          unsubSession = listenDeviceSession(snapshotUser.uid, snapshotUser.email, async (details) => {
            const deviceName = details.newDevice || 'Another device'
            const notice = `⚠️ Logged Out: Your account was accessed from ${deviceName}. WalletVibe allows only one active device at a time.`
            setSessionNotice(notice)
            showAlert({
              title: 'Active Session Switched',
              message: `You were logged out because your WalletVibe account was signed in on another device (${deviceName}). Only one device can be active at a time.`,
              buttonText: 'Got It',
              variant: 'warning',
              icon: '📱',
            })
            await handleLogout()
          })
        })

      // Fast initial dashboard load (uses cache if fresh, avoids redundant blocking queries)
      loadDashboard(false)
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(timer)
      unsubConfig?.()
      unsubSub?.()
      unsubSession?.()
    }
  }, [authReady, canStartBackgroundSync, authState.loggedIn, authState.uid, authState.email])

  const checkSubscription = useCallback(async (user) => {
    try {
      const sub = await getSubscriptionStatus(user)
      if (auth.currentUser?.uid !== user.uid) return
      setSubscriptionState(sub)
      try { localStorage.setItem('wv_sub_status', JSON.stringify(sub)) } catch {}
      // If non-admin and inactive/expired/pending, show subscription modal automatically
      if (!sub.active && !sub.isAdmin) {
        setShowSubscriptionModal(true)
      } else {
        setShowSubscriptionModal(false)
      }
    } catch (err) {
      console.warn('[App] Check subscription failed:', err?.message)
    }
  }, [])

  const loadDashboard = useCallback(async (forceRefresh = false) => {
    // Prefer authState.uid (set synchronously by onAuthStateChanged callback) over
    // auth.currentUser which can lag behind on mobile due to async IndexedDB persistence.
    const activeUid = authState.uid || auth.currentUser?.uid || ''
    if (!activeUid) return

    // On mobile/Android the Firebase SDK may not yet have settled auth.currentUser into
    // the JS object even though onAuthStateChanged already fired. Wait up to 500 ms for it.
    if (!auth.currentUser) {
      await new Promise((resolve) => {
        let waited = 0
        const iv = setInterval(() => {
          waited += 25
          if (auth.currentUser || waited >= 500) {
            clearInterval(iv)
            resolve()
          }
        }, 25)
      })
    }

    // After the wait, if a different user is now active (or signed out), bail out.
    if (auth.currentUser && auth.currentUser.uid !== activeUid) return

    const request = ++dashboardRequest.current
    const isCurrent = () => activeAccount.current === activeUid && dashboardRequest.current === request
    if (!isCurrent()) return

    if (forceRefresh || (allExpenses.length === 0 && allLending.length === 0)) setLoading(true)
    setError('')
    const bankLoad = fetchBankTransactionsFromFirestore(activeUid, subscriptionState?.isAdmin || isAdminEmail(authState?.email), forceRefresh)
      .then(records => {
        if (!isCurrent() || !Array.isArray(records)) return
        setBankRecords(records.map(record => ({
          ...record,
          sheet: 'bank',
          isLend: false,
          amount: parseFloat(record.debit || record.credit || 0),
          category: record.bank || 'Bank',
          details: record.description || record.narration || '',
          dateObj: parseSafeDate(record.dateObj || record.date),
        })))
      })
      .catch(() => {})

    const results = await Promise.allSettled([
      getAllExpenses(forceRefresh, activeUid).then(records => {
        if (!isCurrent()) return
        setStats(previous => ({ ...previous, expense: computeExpenseStatsLocally(records) }))
        setRecentExpenses(records.slice(0, 20))
        setAllExpenses(records)
      }),
      getAllLending(forceRefresh, activeUid).then(records => {
        if (!isCurrent()) return
        setStats(previous => ({ ...previous, lending: computeLendingStatsLocally(records) }))
        setRecentLending(records.slice(0, 20))
        setAllLending(records)
        if (navigator.onLine && records.length > 0) {
          const plan = buildContactSyncPlan(records)
          const sig = `${activeUid}:${records.length}:${plan.updates.length}`
          if (plan.updates.length > 0 && (forceRefresh || contactSyncSignatureRef.current !== sig)) {
            contactSyncSignatureRef.current = sig
            syncMissingPersonContacts(records, activeUid)
              .then((syncRes) => {
                if (!isCurrent() || !syncRes?.updatedCount) return
                setAllLending(syncRes.updatedRecords)
                setRecentLending(syncRes.updatedRecords.slice(0, 20))
                showToast(`Mapped saved contacts to ${syncRes.updatedCount} Lend/Borrow ${syncRes.updatedCount === 1 ? 'record' : 'records'}.`, Boolean(syncRes.offline))
              })
              .catch((err) => {
                contactSyncSignatureRef.current = ''
                console.warn('[App] Lending contact backfill warning:', err?.message)
              })
          }
        }
      }),
    ])
    if (isCurrent()) {
      setLoading(false)
      const failed = results.find(result => result.status === 'rejected')
      if (failed) setError(formatUserFriendlyError(failed.reason, 'Failed to load transaction data. Please refresh.'))
    }
    await bankLoad
  }, [authState.uid, authState.email, subscriptionState?.isAdmin, allExpenses.length, allLending.length])

  function showToast(msg, isOffline = false) {
    setToast({ msg, isOffline })
    setTimeout(() => setToast(''), 3000)
  }

  function switchTab(tab, direction = '') {
    if (tab === activeTab) return
    setTabTransition(direction === 'next' ? 'is-slide-next' : direction === 'prev' ? 'is-slide-prev' : '')
    window.history.pushState({ ...window.history.state, walletVibeTab: tab }, '')
    setActiveTab(tab)
    if (direction && mainContentRef.current) {
      mainContentRef.current.scrollTop = 0
    }
  }

  function handleTabTouchStart(event) {
    swipeStateRef.current = null
    if (event.touches.length !== 1) return
    if (document.documentElement.classList.contains('drawer-scroll-locked')) return
    const isCoarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
    if (!isSwipeEligibleViewport(window.innerWidth, isCoarse)) return

    const touch = event.touches[0]
    if (isEdgeTouch(touch.clientX, window.innerWidth)) return
    if (shouldIgnoreSwipeTarget(event.target, mainContentRef.current)) return

    swipeStateRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      cancelled: false,
    }
  }

  function handleTabTouchMove(event) {
    const state = swipeStateRef.current
    if (!state || state.cancelled) return
    if (event.touches.length !== 1) {
      state.cancelled = true
      return
    }
    const touch = event.touches[0]
    const absX = Math.abs(touch.clientX - state.startX)
    const absY = Math.abs(touch.clientY - state.startY)
    // Cancel early once vertical scrolling clearly dominates
    if (absY > 12 && absY > absX * 0.9) {
      state.cancelled = true
    }
  }

  function handleTabTouchEnd(event) {
    const state = swipeStateRef.current
    swipeStateRef.current = null
    if (!state || state.cancelled || event.changedTouches.length !== 1) return
    if (document.documentElement.classList.contains('drawer-scroll-locked')) return
    if (window.getSelection?.()?.toString()?.length > 0) return

    const touch = event.changedTouches[0]
    const direction = resolveHorizontalSwipe({
      startX: state.startX,
      startY: state.startY,
      endX: touch.clientX,
      endY: touch.clientY,
      durationMs: Date.now() - state.startTime,
    })
    if (!direction) return

    const nextTab = getNextTabOnSwipe(activeTabKey, direction)
    if (nextTab) switchTab(nextTab, direction)
  }

  function handleTabTouchCancel() {
    swipeStateRef.current = null
  }

  // Instant 0ms Optimistic Expense Save
  async function handleSaveExpense(data) {
    setNewEntryOpen(false)
    if (!data.id) entryDefaults.current.paymentMode = data.paymentMode
    setError('')
    const isUpdate = Boolean(data.id)
    const activeUid = authState.uid || auth?.currentUser?.uid || ''

    if (isUpdate) {
      const updatedDate = parseSafeDate(data.date)
      const numericAmount = parseFloat(data.amount) || 0
      const prevRecord = allExpenses.find((e) => e.id === data.id) || {}
      const historyMeta = appendTransactionHistory('expense', prevRecord, {
        ...data,
        amount: numericAmount,
      }, {
        by: authState.email || auth?.currentUser?.email || '',
        source: 'app',
      })
      const savePayload = {
        ...data,
        ...historyMeta,
        _prevRecord: prevRecord,
        _historyComputed: true,
      }
      setAllExpenses((prev) => {
        const updated = prev.map((e) => (e.id === data.id ? {
          ...e,
          ...data,
          fileName: data.fileName || data.existingFileName || e.fileName || '',
          mimeType: data.mimeType || data.existingMimeType || e.mimeType || '',
          ...historyMeta,
          amount: numericAmount,
          dateObj: updatedDate,
        } : e))
        updated.sort((a, b) => b.dateObj - a.dateObj)
        setRecentExpenses(updated.slice(0, 20))
        setStats((prevStats) => ({ ...prevStats, expense: computeExpenseStatsLocally(updated) }))
        return updated
      })
      setEditExpense(null)
      showToast(historyMeta.changes.length ? 'Expense updated · timeline logged' : 'Expense saved')

      try {
        const result = await updateExpense(data.id, savePayload, activeUid)
        if (result?.offline) {
          showToast('✔ Saved offline — will sync when online', true)
        }
      } catch (err) {
        setError(formatUserFriendlyError(err, 'Failed to update expense.'))
      }
    } else {
      const tempId = `exp_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const newDate = parseSafeDate(data.date)
      const historyMeta = initTransactionHistory({
        by: authState.email || auth?.currentUser?.email || '',
        source: 'app',
      })
      const optimisticItem = {
        id: tempId,
        date: newDate.toISOString(),
        dateObj: newDate,
        forWhom: data.forWhom || 'Self',
        category: data.category || '',
        details: data.details || '',
        amount: parseFloat(data.amount) || 0,
        paymentMode: data.paymentMode || 'Cash',
        remarks: data.remarks || '',
        fileName: data.fileName || '',
        mimeType: data.mimeType || '',
        hasAttachment: Boolean(data.fileData),
        hasChunkedAttachment: false,
        fileData: data.fileData || null,
        receipt: data.fileData ? 'inline' : '',
        _createdLocalAt: Date.now(),
        ...historyMeta,
      }

      setAllExpenses((prev) => {
        const updated = [optimisticItem, ...prev.filter((e) => e.id !== tempId)]
        updated.sort((a, b) => b.dateObj - a.dateObj)
        setRecentExpenses(updated.slice(0, 20))
        setStats((prevStats) => ({ ...prevStats, expense: computeExpenseStatsLocally(updated) }))
        return updated
      })
      setEditExpense(null)
      showToast('Expense saved!')

      try {
        const result = await addExpense({ ...data, ...historyMeta }, activeUid)
        if (result?.id && result.id !== tempId) {
          setAllExpenses((prev) =>
            prev.map((e) => (e.id === tempId ? { ...e, id: result.id, _createdLocalAt: Date.now() } : e))
          )
          setRecentExpenses((prev) =>
            prev.map((e) => (e.id === tempId ? { ...e, id: result.id, _createdLocalAt: Date.now() } : e))
          )
        }
        if (result?.offline) {
          showToast('✔ Saved offline — will sync when online', true)
        }
      } catch (err) {
        setError(formatUserFriendlyError(err, 'Failed to save expense.'))
      }
    }
  }

  const handleSyncLendingContacts = useCallback(async () => {
    const activeUid = authState.uid || auth?.currentUser?.uid || ''
    if (!activeUid || allLending.length === 0) return
    try {
      const syncRes = await syncMissingPersonContacts(allLending, activeUid)
      if (syncRes.updatedCount > 0) {
        setAllLending(syncRes.updatedRecords)
        setRecentLending(syncRes.updatedRecords.slice(0, 20))
        showToast(
          syncRes.offline
            ? `Mapped ${syncRes.updatedCount} ${syncRes.updatedCount === 1 ? 'record' : 'records'} locally — will sync when online`
            : `Mapped saved contacts to ${syncRes.updatedCount} ${syncRes.updatedCount === 1 ? 'record' : 'records'}.`,
          Boolean(syncRes.offline)
        )
      } else {
        showToast('All saved contacts are already mapped.')
      }
    } catch (err) {
      setError(formatUserFriendlyError(err, 'Could not map saved contacts. Please try again.'))
    }
  }, [authState.uid, allLending])

  // Instant 0ms Optimistic Lending Save
  async function handleSaveLending(data) {
    setNewEntryOpen(false)
    if (!data.id) entryDefaults.current.lendingType = data.type
    setError('')
    const isUpdate = Boolean(data.id)
    const activeUid = authState.uid || auth?.currentUser?.uid || ''
    const contactMap = buildPersonContactMap(allLending)
    const resolved = data.contactChanged
      ? { mobileNo: String(data.mobileNo || data.phone || '').trim(), email: String(data.email || '').trim() }
      : resolvePersonContact({ ...data, contactEdited: Boolean(data.contactEdited) }, contactMap)
    const cleanMobile = resolved.mobileNo
    const cleanEmail = resolved.email
    const contactUpdatedAt = data.contactChanged ? (data.contactUpdatedAt || new Date().toISOString()) : (data.contactUpdatedAt || '')
    const payload = {
      ...data,
      mobileNo: cleanMobile,
      email: cleanEmail,
      contactEdited: Boolean(data.contactChanged || data.contactEdited),
      contactUpdatedAt,
    }
    const shouldPropagate = Boolean(payload.person && (data.contactChanged || (!isUpdate && (cleanMobile || cleanEmail))))
    const propagationMode = data.contactChanged ? 'overwrite' : 'fillMissing'

    if (isUpdate) {
      const updatedDate = parseSafeDate(payload.date)
      const numericAmount = parseFloat(payload.amount) || 0
      const nextType = payload.type || payload.lendType || 'Lend'
      const nextLabel = getLendingLabel(nextType)
      const prevRecord = allLending.find((l) => l.id === payload.id) || {}
      const historyMeta = appendTransactionHistory('lending', prevRecord, {
        ...payload,
        type: nextType,
        amount: numericAmount,
      }, {
        by: authState.email || auth?.currentUser?.email || '',
        source: 'app',
      })
      const savePayload = {
        ...payload,
        ...historyMeta,
        _prevRecord: prevRecord,
        _historyComputed: true,
      }
      setAllLending((prev) => {
        let updated = prev.map((l) => (l.id === payload.id ? {
          ...l,
          ...payload,
          fileName: payload.fileName || payload.existingFileName || l.fileName || '',
          mimeType: payload.mimeType || payload.existingMimeType || l.mimeType || '',
          ...historyMeta,
          type: nextType,
          label: nextLabel,
          amount: numericAmount,
          dateObj: updatedDate,
        } : l))
        if (shouldPropagate) {
          updated = applyContactToRecords(updated, payload.person, { mobileNo: cleanMobile, email: cleanEmail }, { mode: propagationMode, contactUpdatedAt }).updated
        }
        updated.sort((a, b) => b.dateObj - a.dateObj)
        setRecentLending(updated.slice(0, 20))
        setStats((prevStats) => ({ ...prevStats, lending: computeLendingStatsLocally(updated) }))
        return updated
      })
      setEditLending(null)
      showToast(historyMeta.changes.length ? 'Record updated · timeline logged' : 'Record saved')

      try {
        const result = await updateLending(payload.id, savePayload, activeUid)
        if (shouldPropagate) {
          propagatePersonContact(payload.person, { mobileNo: cleanMobile, email: cleanEmail }, activeUid, {
            mode: propagationMode,
            excludeIds: [payload.id],
            contactUpdatedAt,
          }).catch((err) => console.warn('[App] Contact propagation warning:', err?.message))
        }
        if (result?.offline) {
          showToast('✔ Saved offline — will sync when online', true)
        }
      } catch (err) {
        setError(formatUserFriendlyError(err, 'Failed to update record.'))
      }
    } else {
      const tempId = `lend_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const newDate = parseSafeDate(payload.date)
      const nextType = payload.type || payload.lendType || 'Lend'
      const historyMeta = initTransactionHistory({
        by: authState.email || auth?.currentUser?.email || '',
        source: 'app',
      })
      const optimisticItem = {
        id: tempId,
        date: newDate.toISOString(),
        dateObj: newDate,
        type: nextType,
        label: getLendingLabel(nextType),
        person: payload.person || '',
        amount: parseFloat(payload.amount) || 0,
        remarks: payload.remarks || '',
        mobileNo: cleanMobile,
        email: cleanEmail,
        contactEdited: Boolean(payload.contactEdited),
        contactUpdatedAt,
        status: payload.status || 'Pending',
        fileName: payload.fileName || '',
        mimeType: payload.mimeType || '',
        hasAttachment: Boolean(payload.fileData),
        hasChunkedAttachment: false,
        fileData: payload.fileData || null,
        receipt: payload.fileData ? 'inline' : '',
        isLend: true,
        sheet: 'lending',
        _createdLocalAt: Date.now(),
        ...historyMeta,
      }

      setAllLending((prev) => {
        let updated = [optimisticItem, ...prev.filter((l) => l.id !== tempId)]
        if (shouldPropagate) {
          updated = applyContactToRecords(updated, payload.person, { mobileNo: cleanMobile, email: cleanEmail }, { mode: propagationMode, contactUpdatedAt }).updated
        }
        updated.sort((a, b) => b.dateObj - a.dateObj)
        setRecentLending(updated.slice(0, 20))
        setStats((prevStats) => ({ ...prevStats, lending: computeLendingStatsLocally(updated) }))
        return updated
      })
      setEditLending(null)
      showToast('Record saved!')

      try {
        const result = await addLending({ ...payload, ...historyMeta }, activeUid)
        if (result?.id && result.id !== tempId) {
          setAllLending((prev) =>
            prev.map((l) => (l.id === tempId ? { ...l, id: result.id, _createdLocalAt: Date.now() } : l))
          )
          setRecentLending((prev) =>
            prev.map((l) => (l.id === tempId ? { ...l, id: result.id, _createdLocalAt: Date.now() } : l))
          )
        }
        if (shouldPropagate) {
          propagatePersonContact(payload.person, { mobileNo: cleanMobile, email: cleanEmail }, activeUid, {
            mode: propagationMode,
            excludeIds: [tempId, result?.id].filter(Boolean),
            contactUpdatedAt,
          }).catch((err) => console.warn('[App] Contact propagation warning:', err?.message))
        }
        if (result?.offline) {
          showToast('✔ Saved offline — will sync when online', true)
        }
      } catch (err) {
        setError(formatUserFriendlyError(err, 'Failed to save record.'))
      }
    }
  }

  // Edit from modal
  function handleEdit(item) {
    setSelectedTxn(null)
    setStatDetailStack([])
    const isLend = Boolean(item.sheet === 'lending' || item.isLend || item.person || item.formType === 'lending')
    const isBank = Boolean(item.sheet === 'bank' || item.bank)

    if (isBank) {
      switchTab('bank')
    } else if (isLend) {
      setEditLending(item)
      switchTab('lending')
    } else {
      setEditExpense(item)
      switchTab('expense')
    }
  }

  // Instant 0ms Optimistic Delete
  async function handleDelete(item) {
    setSelectedTxn(null)
    const isLend = Boolean(item.sheet === 'lending' || item.isLend || item.person || item.formType === 'lending')
    const isBank = Boolean(item.sheet === 'bank' || item.bank)
    const activeUid = authState.uid || auth?.currentUser?.uid || ''

    if (isBank) {
      setBankRecords((prev) => prev.filter((b) => b.id !== item.id))
      showToast('Deleted!')
      try {
        await deleteBankTransaction(item.id, item.parentDocId, activeUid)
      } catch (err) {
        console.warn('Bank delete error:', err?.message)
      }
    } else if (isLend) {
      setAllLending((prev) => {
        const updated = prev.filter((l) => l.id !== item.id)
        setRecentLending(updated.slice(0, 20))
        setStats((prevStats) => ({ ...prevStats, lending: computeLendingStatsLocally(updated) }))
        return updated
      })
      showToast('Deleted!')
      try {
        await deleteLending(item.id, item.parentDocId, activeUid)
      } catch (err) {
        console.warn('Lending delete error:', err?.message)
      }
    } else {
      setAllExpenses((prev) => {
        const updated = prev.filter((e) => e.id !== item.id)
        setRecentExpenses(updated.slice(0, 20))
        setStats((prevStats) => ({ ...prevStats, expense: computeExpenseStatsLocally(updated) }))
        return updated
      })
      showToast('Deleted!')
      try {
        await deleteExpense(item.id, item.parentDocId, activeUid)
      } catch (err) {
        console.warn('Expense delete error:', err?.message)
      }
    }
  }

  async function handleLogout({ resetAppLock = false, uidOverride = '' } = {}) {
    if (signingOutRef.current) return
    signingOutRef.current = true
    setIsSigningOut(true)
    const uid = uidOverride || authState.uid
    preUnlockedUidRef.current = ''
    setPreUnlockedUid('')
    settingsDevicePromptRef.current = false
    devicePromptHiddenAtRef.current = 0
    resetBiometricAutoPromptGuard()
    try {
      if (resetAppLock && uid) await resetCloudAppLock(uid, { timeoutMs: 2000 })
      await signOut()
    } catch (err) {
      showAlert({ title: 'Could not sign out', message: formatUserFriendlyError(err, 'Please try again.') })
      return
    } finally {
      signingOutRef.current = false
      setIsSigningOut(false)
    }
    clearDeviceSession()
    onBootLockClearedRef.current?.()
    if (uid) {
      clearAppLock(uid)
      clearNoCloudAppLockConfirmed(uid)
    }
    clearAppHidden()
    setIsAppLocked(false)
    setLockSyncReady(true)
    setAuthState({ loggedIn: false, uid: null, email: '', name: '' })
    setRecentExpenses([])
    setRecentLending([])
    setAllExpenses([])
    setAllLending([])
    setBankRecords([])
    // Security: Purge sensitive cached data on logout
    localStorage.removeItem('wv_last_uid')
    localStorage.removeItem('wv_last_email')
    localStorage.removeItem('wv_sub_status')
    localStorage.removeItem('wv_cache_expenses')
    localStorage.removeItem('wv_cache_lending')
    localStorage.removeItem('wv_cache_bank')
    localStorage.removeItem('wv_pending_queue')
  }
  handleLogoutRef.current = handleLogout

  // Dynamic drawers compute live inside StatDetailDrawer across all tabs
  void buildExpenseStatDetail
  void buildLendingStatDetail

  // When BootShell already owns the Frame 1 App Lock screen, keep rendering null
  // so the single lock screen instance never unmounts/remounts when Firebase Auth settles.
  if (bootLockActive) {
    return null
  }

  if (isSigningOut) {
    return (
      <main className="app-lock-screen" role="status" aria-label="Signing out">
        <span aria-hidden="true" className="view-loading-spinner" />
      </main>
    )
  }

  // Show the App Lock screen on Frame 1 before Firebase finishes IndexedDB boot
  // when this device already has an enabled local lock config for the last signed-in account.
  // Zero financial data is rendered until Firebase Auth confirms the exact same uid.
  if (showingBootLock) {
    return (
      <AppLockScreen
        key={`lock-${bootLockUser.uid}`}
        user={bootLockUser}
        configVersion={lockConfigVersion}
        onUnlock={() => handleAppUnlock(bootLockUser.uid)}
        onForgotPinLogout={() => handleLogout({ resetAppLock: true, uidOverride: bootLockUser.uid })}
      />
    )
  }

  // If the user unlocked via fingerprint/PIN while Firebase Auth was still settling,
  // hold a clean brand spinner instead of flashing blank white.
  if (!authReady && bootLockUser && preUnlockedUid === bootLockUser.uid) {
    return (
      <main className="app-lock-screen" role="status" aria-label="Opening WalletVibe">
        <span aria-hidden="true" className="view-loading-spinner" />
      </main>
    )
  }

  // The launch background stays visible until authentication and cloud lock sync resolve.
  if (!authReady) {
    return null
  }
  if (authState.loggedIn && !lockSyncReady) {
    return null
  }

  // Login screen
  if (!authState.loggedIn) {
    return (
      <Suspense fallback={null}>
        <LoginScreen registrationError={sessionNotice || registrationError} appConfig={appConfig} />
        <UpdateBanner floating />
      </Suspense>
    )
  }

  // App Lock screen (unmounts all financial data from DOM while locked)
  const pendingBootUnlock = Boolean(bootUnlockedUid && consumedBootUnlockRef.current !== bootUnlockedUid && bootUnlockedUid === authState.uid)
  if (isAppLocked && !pendingBootUnlock) {
    return (
      <AppLockScreen
        key={`lock-${authState.uid}`}
        user={authState}
        configVersion={lockConfigVersion}
        onUnlock={() => handleAppUnlock(authState.uid)}
        onForgotPinLogout={() => handleLogout({ resetAppLock: true })}
      />
    )
  }

  const isEntryTab = activeTab === 'expense' || activeTab === 'lending'
  const isExpenseTab = activeTab === 'expense'
  const editingEntry = isExpenseTab ? editExpense : editLending
  const entryName = isExpenseTab ? 'expense' : 'lending record'
  const canOpenAdministration = isAdminEmail(authState.email)

  return (
    <div className="app-shell">
      {/* Banners */}
      <UpdateBanner />
      <OfflineSyncBanner onSyncComplete={loadDashboard} />
      <InstallBanner />

      <Header
        auth={authState}
        stats={stats}
        activeTab={activeTab}
        allowNonCsvImport={(subscriptionState?.isAdmin || isAdminEmail(authState?.email)) || (appConfig?.allowNonCsvImport !== false)}
        onLogout={() => handleLogout()}
        onLockApp={isAppLockEnabled(authState.uid) ? lockAppNow : undefined}
        onRefresh={() => loadDashboard(true)}
        onSettings={() => setShowSettings(true)}
        onBankSearch={() => setShowBankSearch(true)}
        onManageSubscription={() => setShowSubscriptionModal(true)}
        onAdminPanel={canOpenAdministration ? () => setShowAdminPanel(true) : undefined}
        onOpenCsvImport={(mode) => setCsvImportModalType(mode)}
        onOpenRatingModal={() => setShowRatingModal(true)}
        onMergeRecords={() => setShowMergeModal(true)}
        onAbout={() => setShowAboutModal(true)}
        onSelectStat={(key) => {
          if (activeTab === 'expense' || activeTab === 'lending') {
            setStatDetailStack([{ mode: activeTab, kind: key }])
          }
        }}
      >
        <div className="tab-bar-inner" role="tablist" aria-label="Primary sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'expense'}
            className={`tab-btn ${activeTab === 'expense' ? 'active' : ''}`}
            onClick={() => switchTab('expense')}
          >
            <i className="fas fa-receipt" style={{ marginRight: 5, fontSize: 10 }}></i>
            Expenses
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'lending'}
            className={`tab-btn ${activeTab === 'lending' ? 'active' : ''}`}
            onClick={() => switchTab('lending')}
          >
            <i className="fas fa-handshake" style={{ marginRight: 5, fontSize: 10 }}></i>
            Lend/Borrow
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bank'}
            className={`tab-btn ${activeTab === 'bank' ? 'active' : ''}`}
            onClick={() => switchTab('bank')}
          >
            <i className="fas fa-university" style={{ marginRight: 5, fontSize: 10 }}></i>
            Bank History
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reports'}
            className={`tab-btn ${activeTab === 'reports' ? 'active' : ''}`}
            onClick={() => switchTab('reports')}
          >
            <i className="fas fa-chart-bar" style={{ marginRight: 5, fontSize: 10 }}></i>
            Reports
          </button>
        </div>
      </Header>

      {/* Global App Announcement Banner (Rendered below Tab Bar for clean un-cropped view) */}
      {appConfig?.announcement && (
        <div
          onClick={() => {
            const text = (appConfig.announcement || '').toLowerCase()
            if (text.includes('pro') || text.includes('upgrade') || text.includes('offer') || text.includes('subscription')) {
              setShowSubscriptionModal(true)
            } else if (text.includes('bank') || text.includes('ifsc')) {
              setShowBankSearch(true)
            } else if (text.includes('admin') && canOpenAdministration) {
              setShowAdminPanel(true)
            }
          }}
          style={{
            margin: '10px 12px 2px',
            padding: '8px 12px',
            borderRadius: '10px',
            background: appConfig.announcementType === 'warning'
              ? 'var(--amber-50)'
              : appConfig.announcementType === 'success'
              ? 'var(--accent-50)'
              : 'var(--bg-subtle)',
            border: `1px solid ${
              appConfig.announcementType === 'warning'
                ? 'rgba(217, 119, 6, 0.28)'
                : appConfig.announcementType === 'success'
                ? 'var(--accent-border)'
                : 'var(--border-color)'
            }`,
            color: appConfig.announcementType === 'warning'
              ? 'var(--amber-700)'
              : appConfig.announcementType === 'success'
              ? 'var(--accent-700)'
              : 'var(--text-primary)',
            fontSize: '11.5px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            cursor: 'pointer',
            transition: 'background 0.15s ease',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
            <span style={{ fontSize: 13, flexShrink: 0 }}>
              {appConfig.announcementType === 'warning' ? '⚠️' : appConfig.announcementType === 'success' ? '✓' : '•'}
            </span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {appConfig.announcement.replace('Ugrade', 'Upgrade').replace('Limit offer', 'Limited Time Offer')}
            </span>
          </div>
          {(appConfig.announcement.toLowerCase().includes('pro') || appConfig.announcement.toLowerCase().includes('upgrade') || appConfig.announcement.toLowerCase().includes('offer')) && (
            <span style={{
              fontSize: '10px',
              padding: '4px 10px',
              borderRadius: '7px',
              background: 'var(--accent-600)',
              color: '#fff',
              fontWeight: 650,
              flexShrink: 0,
              whiteSpace: 'nowrap',
            }}>
              Upgrade
            </span>
          )}
        </div>
      )}

      {/* Targeted Pending / Registered User Personal Finance Nudge Banner */}
      {!appConfig?.announcement && (!subscriptionState?.status || subscriptionState?.status === 'registered' || subscriptionState?.status === 'pending_verification' || subscriptionState?.status === 'none') && !subscriptionState?.isAdmin && (
        <div
          onClick={() => setShowSubscriptionModal(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowSubscriptionModal(true) } }}
          style={{
            margin: '10px 12px 2px',
            padding: '8px 12px',
            borderRadius: '10px',
            background: 'var(--accent-50)',
            border: '1px solid var(--accent-border)',
            color: 'var(--text-primary)',
            fontSize: '11.5px',
            fontWeight: 550,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            cursor: 'pointer',
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Start your trial or activate Pro to unlock AI statement parsing.
          </span>
          <span style={{
            fontSize: '10.5px',
            padding: '4px 10px',
            borderRadius: '7px',
            background: 'var(--accent-600)',
            color: '#fff',
            fontWeight: 650,
            flexShrink: 0,
            whiteSpace: 'nowrap',
          }}>
            Try Pro
          </span>
        </div>
      )}

      {/* Error */}
      {error && <div className="error-banner">{error}</div>}

      {/* Content */}
      <main
        ref={mainContentRef}
        className="content-area custom-scrollbar"
        aria-label="WalletVibe"
        onTouchStart={handleTabTouchStart}
        onTouchMove={handleTabTouchMove}
        onTouchEnd={handleTabTouchEnd}
        onTouchCancel={handleTabTouchCancel}
      >
        <div className={`entry-toolbar entry-toolbar-${activeTabKey}`} role="group" aria-label="Transaction actions">
          <TransactionSearch
            activeTab={activeTabKey}
            scopes={searchScopes}
            onScopesChange={setSearchScopes}
            query={activeSearchQuery}
            onQueryChange={setActiveSearchQuery}
            expenses={expenseSearchItems}
            lending={lendingSearchItems}
            bank={bankRecords}
            reportItems={reportsSearchItems}
            onSelect={setSelectedTxn}
          />
          {isEntryTab && (
            <button type="button" className="btn-primary" aria-haspopup="dialog" onClick={() => setNewEntryOpen(true)}>
              <span aria-hidden="true">+</span> Add {entryName}
            </button>
          )}
          {(activeTab === 'bank' || activeTab === 'reports') && (
            <div className="entry-toolbar-slot" ref={setBottomToolbarSlot} />
          )}
        </div>
        <div
          key={activeTabKey}
          className={`tab-panel-stage${tabTransition ? ` ${tabTransition}` : ''}`}
          onAnimationEnd={() => setTabTransition('')}
        >
        {isEntryTab && (
          <>
            <OverviewStats
              key={`overview-${activeTab}`}
              mode={isExpenseTab ? 'expense' : 'lending'}
              items={isExpenseTab ? allExpenses : allLending}
              onSelectDetail={(query) => setStatDetailStack([query])}
            />
            <TransactionList
              items={isExpenseTab ? recentExpenses : recentLending}
              bankRecords={bankRecords}
              allLending={isExpenseTab ? undefined : allLending}
              title={isExpenseTab ? 'Recent Expenses' : 'Recent Lend / Borrow'}
              onSelect={(item) => setSelectedTxn(item)}
            />
            {(newEntryOpen || Boolean(editingEntry)) && (
              <Suspense fallback={<LazyLoader />}>
                <EntryDrawer key={`drawer-${activeTab}`} open={newEntryOpen || Boolean(editingEntry)}
                  title={`${editingEntry ? 'Edit' : 'Add'} ${entryName}`}
                  onClose={() => {
                    setNewEntryOpen(false)
                    if (isExpenseTab) setEditExpense(null)
                    else setEditLending(null)
                  }}>
                  {isExpenseTab ? (
                    <ExpenseForm key={editExpense?.id || 'new'} suggestions={suggestions}
                      onSave={handleSaveExpense} loading={loading} editData={editExpense}
                      defaultPaymentMode={entryDefaults.current.paymentMode || readDefaultPaymentMode()} />
                  ) : (
                    <LendingForm key={editLending?.id || 'new'} allLending={allLending}
                      suggestions={{ persons: [...new Set(allLending.map(record => record.person).filter(Boolean))] }}
                      onSave={handleSaveLending} onSyncContacts={handleSyncLendingContacts} loading={loading} editData={editLending}
                      defaultType={entryDefaults.current.lendingType} />
                  )}
                </EntryDrawer>
              </Suspense>
            )}
          </>
        )}

        {activeTab === 'bank' && (
          <Suspense fallback={<LazyLoader isView={true} />}>
            <BankHistoryView
              bankRecords={bankRecords}
              uid={authState.uid}
              isAdmin={subscriptionState.isAdmin || isAdminEmail(authState?.email)}
              allowNonCsvImport={appConfig?.allowNonCsvImport !== false}
              subscription={subscriptionState}
              appConfig={appConfig}
              onOpenImport={handleOpenBankImport}
              onSelectTxn={setSelectedTxn}
              searchTerm={deferredBankSearch}
              onClearSearch={handleClearBankSearch}
              bottomToolbarSlot={bottomToolbarSlot}
            />
          </Suspense>
        )}

        {activeTab === 'reports' && (
          <Suspense fallback={<LazyLoader isView={true} />}>
            <ReportsView
              bankRecords={bankRecords}
              allExpenses={allExpenses}
              allLending={allLending}
              uid={authState.uid}
              isAdmin={subscriptionState.isAdmin || isAdminEmail(authState?.email)}
              onSelectTxn={setSelectedTxn}
              searchTerm={deferredReportSearch}
              onClearSearch={handleClearReportSearch}
              bottomToolbarSlot={bottomToolbarSlot}
              onReportSearchItemsChange={handleReportSearchItemsChange}
            />
          </Suspense>
        )}
        </div>

        <footer className="app-footer" aria-label="WalletVibe footer">
          <span className="app-footer-copy">
            © {new Date().getFullYear()}{' '}
            <a href="https://nexliftech.space/" target="_blank" rel="noopener noreferrer">MountZoha</a>
          </span>
          <nav className="footer-legal-links" aria-label="Quick links">
            <a href="#privacy" onClick={(e) => { e.preventDefault(); setLegalModalTab('privacy') }}>Privacy</a>
            <a href="#terms" onClick={(e) => { e.preventDefault(); setLegalModalTab('terms') }}>Terms</a>
            <button type="button" onClick={() => setShowAboutModal(true)}>About</button>
          </nav>
        </footer>
      </main>

      {/* Stat / Overview Detail Drawer stack */}
      {statDetailStack.length > 0 && (
        <Suspense fallback={<LazyLoader />}>
          {statDetailStack.map((query, idx) => (
            <StatDetailDrawer
              key={`${query?.mode}-${query?.kind}-${query?.person || query?.category || query?.monthKey || idx}`}
              mode={query.mode}
              kind={query.kind}
              records={query.mode === 'expense' ? allExpenses : allLending}
              initialQuery={query}
              isSubView={idx > 0}
              covered={idx < statDetailStack.length - 1 || Boolean(selectedTxn)}
              zIndex={140 + idx}
              onClose={() => setStatDetailStack((prev) => prev.slice(0, idx))}
              onBreakdownAction={(action) => {
                if (action?.type === 'person') {
                  setStatDetailStack((prev) => [...prev, { mode: 'lending', kind: 'person', person: action.person }])
                }
              }}
              onSelectRow={(raw) => {
                setSelectedTxn(raw)
              }}
            />
          ))}
        </Suspense>
      )}

      {/* Modals */}
      <Suspense fallback={<LazyLoader />}>
        {showAboutModal && (
          <AboutModal onClose={() => setShowAboutModal(false)} onOpenLegal={(tab) => setLegalModalTab(tab)} />
        )}
        {selectedTxn && (() => {
          const activeTxnList = (selectedTxn.sheet === 'bank' || selectedTxn.bank !== undefined)
            ? (bankRecords || [])
            : (selectedTxn.isLend || selectedTxn.sheet === 'lending')
            ? (allLending || [])
            : (allExpenses || [])

          const selectedTxnIndex = activeTxnList.findIndex((t) => (t.id && t.id === selectedTxn.id) || t === selectedTxn)
          const handlePrevTxn = selectedTxnIndex > 0 ? () => setSelectedTxn(activeTxnList[selectedTxnIndex - 1]) : null
          const handleNextTxn = selectedTxnIndex >= 0 && selectedTxnIndex < activeTxnList.length - 1 ? () => setSelectedTxn(activeTxnList[selectedTxnIndex + 1]) : null

          return (
            <TransactionModal
              item={selectedTxn}
              allLending={allLending}
              bankRecords={bankRecords}
              onClose={() => setSelectedTxn(null)}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onPrev={handlePrevTxn}
              onNext={handleNextTxn}
            />
          )
        })()}
        {showSettings && (
          <SettingsModal
            auth={authState}
            subscription={subscriptionState}
            lockConfigVersion={lockConfigVersion}
            paymentModeCounts={suggestions?.paymentModeCounts}
            onClose={() => setShowSettings(false)}
            onSave={() => { delete entryDefaults.current.paymentMode }}
            onLockNow={lockAppNow}
            onLockChanged={() => setLockConfigVersion((v) => v + 1)}
            onBiometricPromptChange={handleBiometricPromptChange}
            onMigrate={(url) => {
              setMigrationUrl(url)
              setShowMigration(true)
            }}
          />
        )}
        {showRatingModal && (
          <RatingModal
            user={authState}
            onClose={() => setShowRatingModal(false)}
          />
        )}
        {csvImportModalType && (
          <CsvImportModal
            type={csvImportModalType}
            isAdmin={subscriptionState.isAdmin || isAdminEmail(authState?.email)}
            allowNonCsvImport={appConfig?.allowNonCsvImport !== false}
            onClose={() => setCsvImportModalType(null)}
            onImportComplete={loadDashboard}
          />
        )}
        {showSubscriptionModal && (
          <SubscriptionModal
            user={authState}
            subscription={subscriptionState}
            appConfig={appConfig}
            isBlocking={!subscriptionState.active && !subscriptionState.isAdmin}
            onClose={() => setShowSubscriptionModal(false)}
            onLogout={handleLogout}
            onSubscriptionSuccess={() => {
              checkSubscription(authState)
              setToast('🎉 Subscription activated successfully!')
              setTimeout(() => setToast(''), 4000)
            }}
          />
        )}
        {canOpenAdministration && showAdminPanel && (
          <AdminPanel
            auth={authState}
            onClose={() => setShowAdminPanel(false)}
          />
        )}
        {showBankSearch && (
          <BankSearchModal
            uid={authState.uid}
            isAdmin={subscriptionState.isAdmin || isAdminEmail(authState?.email)}
            allowNonCsvImport={appConfig?.allowNonCsvImport !== false}
            onClose={() => setShowBankSearch(false)}
            onMergeComplete={loadDashboard}
          />
        )}
        {showMergeModal && (
          <PersonMergeModal
            allExpenses={allExpenses}
            allLending={allLending}
            allBankRecords={bankRecords}
            uid={authState.uid}
            initialEntityType={activeTab === 'bank' ? 'bank' : activeTab === 'expense' ? 'category' : 'person'}
            onClose={() => setShowMergeModal(false)}
            onMergeComplete={loadDashboard}
          />
        )}
        {showMigration && (
          <MigrationTool
            uid={authState.uid}
            gasUrl={migrationUrl}
            onClose={() => setShowMigration(false)}
            onComplete={loadDashboard}
          />
        )}
        {legalModalTab && (
          <LegalModal
            initialTab={legalModalTab}
            onClose={closeLegalModal}
          />
        )}
      </Suspense>

      {/* Toast */}
      {toast && (
        <div className={`success-toast ${toast.isOffline ? 'toast-offline' : ''}`}>
          {toast.msg || toast}
        </div>
      )}
    </div>
  )
}
