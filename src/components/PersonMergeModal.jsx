import useToolDialog from './useToolDialog'
import useHorizontalSwipe from './useHorizontalSwipe'
import { getNextItemOnSwipe } from '../utils/tabSwipe'
import AppSelect from './AppSelect.jsx'
import { useState, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { db, auth } from '../firebase'
import { collection, getDocs, query, where, writeBatch, doc } from 'firebase/firestore'
import {
  normalizePersonName,
  getPersonAliases,
  savePersonAlias,
  removePersonAlias,
  findDuplicatePersonCandidates,
  normalizeCategoryName,
  getCategoryAliases,
  saveCategoryAlias,
  removeCategoryAlias,
  findDuplicateCategoryCandidates,
  normalizeBankName,
  getBankAliases,
  saveBankAlias,
  removeBankAlias,
  findDuplicateBankCandidates,
} from '../api/entityNormalizer'
import { loadSnapshot, saveSnapshot, invalidateSnapshot } from '../api/localCache'
import { formatUserFriendlyError } from '../utils/userFriendlyError'
import { appendTransactionHistory } from '../utils/transactionHistory'

export default function PersonMergeModal({
  allExpenses = [],
  allLending = [],
  allBankRecords: propBankRecords,
  uid,
  onClose,
  onMergeComplete,
  initialEntityType = 'person', // 'person' | 'category' | 'bank'
}) {
  const currentUid = uid || auth?.currentUser?.uid || ''
  const [entityType, setEntityType] = useState(initialEntityType) // 'person' | 'category' | 'bank'
  const dialogRef = useToolDialog(onClose)
  const mergeModeIds = ['suggestions', 'manual', 'rules']
  const swipeHandlers = useHorizontalSwipe({
    onPrev: () => {
      const prev = getNextItemOnSwipe(mergeModeIds, activeTab, 'prev')
      if (prev) setActiveTab(prev)
    },
    onNext: () => {
      const next = getNextItemOnSwipe(mergeModeIds, activeTab, 'next')
      if (next) setActiveTab(next)
    },
  })
  const [activeTab, setActiveTab] = useState('suggestions') // 'suggestions' | 'manual' | 'rules'
  const [srcName, setSrcName] = useState('')
  const [targetName, setTargetName] = useState('')
  const [autoSaveAlias, setAutoSaveAlias] = useState(true)
  const [merging, setMerging] = useState(false)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')

  const allBankRecords = useMemo(() => {
    if (propBankRecords && propBankRecords.length > 0) return propBankRecords
    return loadSnapshot('bank', currentUid) || loadSnapshot('bank') || []
  }, [propBankRecords, currentUid])

  // Reset form inputs when entityType changes
  useEffect(() => {
    setSrcName('')
    setTargetName('')
    setError('')
    setSuccessMsg('')
  }, [entityType])

  // Live Before & After Transformation Stats
  const mergePreviewStats = useMemo(() => {
    if (!srcName || !targetName || srcName.trim().toLowerCase() === targetName.trim().toLowerCase()) return null

    const src = srcName.trim()
    const tgt = targetName.trim()

    if (entityType === 'bank') {
      const srcBank = allBankRecords.filter((b) => b.bank?.trim() === src)
      const tgtBank = allBankRecords.filter((b) => b.bank?.trim() === tgt)
      return {
        srcName: src,
        targetName: tgt,
        srcExpensesCount: srcBank.length,
        srcLendingCount: 0,
        srcTotalCount: srcBank.length,
        srcSum: 0,
        tgtExpensesCount: tgtBank.length,
        tgtLendingCount: 0,
        tgtTotalCount: tgtBank.length,
        finalExpensesCount: tgtBank.length + srcBank.length,
        finalLendingCount: 0,
        finalTotalCount: tgtBank.length + srcBank.length,
      }
    }

    if (entityType === 'category') {
      const srcExpenses = allExpenses.filter((e) => e.category?.trim() === src)
      const tgtExpenses = allExpenses.filter((e) => e.category?.trim() === tgt)
      const srcSum = srcExpenses.reduce((sum, e) => sum + (e.amount || 0), 0)
      return {
        srcName: src,
        targetName: tgt,
        srcExpensesCount: srcExpenses.length,
        srcLendingCount: 0,
        srcTotalCount: srcExpenses.length,
        srcSum,
        tgtExpensesCount: tgtExpenses.length,
        tgtLendingCount: 0,
        tgtTotalCount: tgtExpenses.length,
        finalExpensesCount: tgtExpenses.length + srcExpenses.length,
        finalLendingCount: 0,
        finalTotalCount: tgtExpenses.length + srcExpenses.length,
      }
    }

    const srcExpenses = allExpenses.filter((e) => e.forWhom?.trim() === src)
    const srcLending = allLending.filter((l) => l.person?.trim() === src)
    const srcTotalCount = srcExpenses.length + srcLending.length
    const srcSum = srcExpenses.reduce((sum, e) => sum + (e.amount || 0), 0) + srcLending.reduce((sum, l) => sum + (l.amount || 0), 0)

    const tgtExpenses = allExpenses.filter((e) => e.forWhom?.trim() === tgt)
    const tgtLending = allLending.filter((l) => l.person?.trim() === tgt)
    const tgtTotalCount = tgtExpenses.length + tgtLending.length

    const finalExpensesCount = tgtExpenses.length + srcExpenses.length
    const finalLendingCount = tgtLending.length + srcLending.length
    const finalTotalCount = finalExpensesCount + finalLendingCount

    return {
      srcName: src,
      targetName: tgt,
      srcExpensesCount: srcExpenses.length,
      srcLendingCount: srcLending.length,
      srcTotalCount,
      srcSum,
      tgtExpensesCount: tgtExpenses.length,
      tgtLendingCount: tgtLending.length,
      tgtTotalCount,
      finalExpensesCount,
      finalLendingCount,
      finalTotalCount,
    }
  }, [srcName, targetName, allExpenses, allLending, allBankRecords, entityType])

  // Alias Rules List
  const [aliasRules, setAliasRules] = useState(() =>
    entityType === 'bank' ? getBankAliases() : entityType === 'category' ? getCategoryAliases() : getPersonAliases()
  )

  useEffect(() => {
    refreshAliasRules()
  }, [entityType])

  function refreshAliasRules() {
    setAliasRules(entityType === 'bank' ? getBankAliases() : entityType === 'category' ? getCategoryAliases() : getPersonAliases())
  }

  // Get all unique names/categories/banks in current dataset
  const allUniqueNames = useMemo(() => {
    const set = new Set()
    if (entityType === 'bank') {
      allBankRecords.forEach((b) => {
        if (b.bank?.trim()) set.add(b.bank.trim())
      })
    } else if (entityType === 'category') {
      allExpenses.forEach((e) => {
        if (e.category?.trim()) set.add(e.category.trim())
      })
    } else {
      allExpenses.forEach((e) => {
        if (e.forWhom?.trim()) set.add(e.forWhom.trim())
      })
      allLending.forEach((l) => {
        if (l.person?.trim()) set.add(l.person.trim())
      })
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [allExpenses, allLending, allBankRecords, entityType])

  // Detect duplicate candidates
  const suggestedClusters = useMemo(() => {
    if (entityType === 'bank') {
      return findDuplicateBankCandidates(allBankRecords)
    }
    if (entityType === 'category') {
      return findDuplicateCategoryCandidates(allExpenses)
    }
    return findDuplicatePersonCandidates(allExpenses, allLending)
  }, [allExpenses, allLending, allBankRecords, entityType])

  async function executeMerge(source, target) {
    const src = (source || '').trim()
    const tgt = (target || '').trim()

    if (!src) {
      setError(`Please select or type a source ${entityType === 'category' ? 'category' : 'name'} to merge.`)
      return
    }
    if (!tgt) {
      setError(`Please select or type a target canonical ${entityType === 'category' ? 'category' : 'name'}.`)
      return
    }
    if (src === tgt) {
      setError(`Source and target ${entityType === 'category' ? 'categories' : 'names'} cannot be identical.`)
      return
    }

    setMerging(true)
    setError('')
    setSuccessMsg('')

    const currentUid = uid || auth?.currentUser?.uid || ''
    const editorEmail = auth?.currentUser?.email || ''
    const mergeAt = new Date().toISOString()
    const buildMergePayload = (mode, prevData, patch) => {
      const hist = appendTransactionHistory(mode, prevData, patch, {
        at: mergeAt,
        by: editorEmail,
        source: 'merge',
        action: 'updated',
      })
      return {
        ...patch,
        createdAt: hist.createdAt,
        updatedAt: hist.updatedAt,
        editCount: hist.editCount,
        editHistory: hist.editHistory,
      }
    }

    try {
      let updatedExpensesCount = 0
      let updatedLendingCount = 0

      let updatedBankCount = 0

      if (entityType === 'bank') {
        if (currentUid) {
          // Query by 'userId' field in bankTransactions
          const bankQ = query(
            collection(db, 'bankTransactions'),
            where('userId', '==', currentUid),
            where('bank', '==', src)
          )
          const bankSnap = await getDocs(bankQ)
          if (!bankSnap.empty) {
            const batchSize = 400
            for (let i = 0; i < bankSnap.docs.length; i += batchSize) {
              const batch = writeBatch(db)
              const chunk = bankSnap.docs.slice(i, i + batchSize)
              chunk.forEach((d) => batch.update(d.ref, buildMergePayload('bank', d.data(), { bank: tgt })))
              await batch.commit()
            }
            updatedBankCount = bankSnap.size
          }

          // Query by 'uid' field (legacy documents) in bankTransactions
          const bankQ_uid = query(
            collection(db, 'bankTransactions'),
            where('uid', '==', currentUid),
            where('bank', '==', src)
          )
          const bankSnap_uid = await getDocs(bankQ_uid)
          if (!bankSnap_uid.empty) {
            const batchSize = 400
            for (let i = 0; i < bankSnap_uid.docs.length; i += batchSize) {
              const batch = writeBatch(db)
              const chunk = bankSnap_uid.docs.slice(i, i + batchSize)
              chunk.forEach((d) => batch.update(d.ref, buildMergePayload('bank', d.data(), { bank: tgt })))
              await batch.commit()
            }
            updatedBankCount += bankSnap_uid.size
          }

          if (src.toLowerCase() !== src) {
            const bankQ2 = query(
              collection(db, 'bankTransactions'),
              where('userId', '==', currentUid),
              where('bank', '==', src.toLowerCase())
            )
            const bankSnap2 = await getDocs(bankQ2)
            if (!bankSnap2.empty) {
              const batchSize = 400
              for (let i = 0; i < bankSnap2.docs.length; i += batchSize) {
                const batch = writeBatch(db)
                const chunk = bankSnap2.docs.slice(i, i + batchSize)
                chunk.forEach((d) => batch.update(d.ref, buildMergePayload('bank', d.data(), { bank: tgt })))
                await batch.commit()
              }
              updatedBankCount += bankSnap2.size
            }
          }
        }

        if (autoSaveAlias) {
          saveBankAlias(src, tgt)
          refreshAliasRules()
        }

        const newBank = allBankRecords.map((b) =>
          b.bank?.toLowerCase() === src.toLowerCase() ? { ...b, ...buildMergePayload('bank', b, { bank: tgt }) } : b
        )
        saveSnapshot('bank', newBank, currentUid)

        setSuccessMsg(
          `🎉 Successfully merged Bank Name "${src}" → "${tgt}" (${updatedBankCount} bank transaction records updated in database)!`
        )
      } else if (entityType === 'category') {
        // Update Category in Firestore Expenses
        if (currentUid) {
          const expQ = query(
            collection(db, 'expenses'),
            where('userId', '==', currentUid),
            where('category', '==', src)
          )
          const expSnap = await getDocs(expQ)
          if (!expSnap.empty) {
            const batchSize = 400
            for (let i = 0; i < expSnap.docs.length; i += batchSize) {
              const batch = writeBatch(db)
              const chunk = expSnap.docs.slice(i, i + batchSize)
              chunk.forEach((d) => batch.update(d.ref, buildMergePayload('expense', d.data(), { category: tgt })))
              await batch.commit()
            }
            updatedExpensesCount = expSnap.size
          }

          if (src.toLowerCase() !== src) {
            const expQ2 = query(
              collection(db, 'expenses'),
              where('userId', '==', currentUid),
              where('category', '==', src.toLowerCase())
            )
            const expSnap2 = await getDocs(expQ2)
            if (!expSnap2.empty) {
              const batchSize = 400
              for (let i = 0; i < expSnap2.docs.length; i += batchSize) {
                const batch = writeBatch(db)
                const chunk = expSnap2.docs.slice(i, i + batchSize)
                chunk.forEach((d) => batch.update(d.ref, buildMergePayload('expense', d.data(), { category: tgt })))
                await batch.commit()
              }
              updatedExpensesCount += expSnap2.size
            }
          }
        }

        if (autoSaveAlias) {
          saveCategoryAlias(src, tgt)
          refreshAliasRules()
        }

        const newExpenses = allExpenses.map((e) =>
          e.category?.toLowerCase() === src.toLowerCase() ? { ...e, ...buildMergePayload('expense', e, { category: tgt }) } : e
        )
        saveSnapshot('expenses', newExpenses, currentUid)

        setSuccessMsg(
          `🎉 Successfully merged Category "${src}" → "${tgt}" (${updatedExpensesCount} expense records updated in database)!`
        )
      } else {
        // 1. Update Firestore Expenses
        if (currentUid) {
          const expQ = query(
            collection(db, 'expenses'),
            where('userId', '==', currentUid),
            where('forWhom', '==', src)
          )
          const expSnap = await getDocs(expQ)
          if (!expSnap.empty) {
            const batchSize = 400
            for (let i = 0; i < expSnap.docs.length; i += batchSize) {
              const batch = writeBatch(db)
              const chunk = expSnap.docs.slice(i, i + batchSize)
              chunk.forEach((d) => batch.update(d.ref, buildMergePayload('expense', d.data(), { forWhom: tgt })))
              await batch.commit()
            }
            updatedExpensesCount = expSnap.size
          }

          if (src.toLowerCase() !== src) {
            const expQ2 = query(
              collection(db, 'expenses'),
              where('userId', '==', currentUid),
              where('forWhom', '==', src.toLowerCase())
            )
            const expSnap2 = await getDocs(expQ2)
            if (!expSnap2.empty) {
              const batchSize = 400
              for (let i = 0; i < expSnap2.docs.length; i += batchSize) {
                const batch = writeBatch(db)
                const chunk = expSnap2.docs.slice(i, i + batchSize)
                chunk.forEach((d) => batch.update(d.ref, buildMergePayload('expense', d.data(), { forWhom: tgt })))
                await batch.commit()
              }
              updatedExpensesCount += expSnap2.size
            }
          }
        }

        // 2. Update Firestore Lending
        if (currentUid) {
          const lendQ = query(
            collection(db, 'lending'),
            where('userId', '==', currentUid),
            where('person', '==', src)
          )
          const lendSnap = await getDocs(lendQ)
          if (!lendSnap.empty) {
            const batchSize = 400
            for (let i = 0; i < lendSnap.docs.length; i += batchSize) {
              const batch = writeBatch(db)
              const chunk = lendSnap.docs.slice(i, i + batchSize)
              chunk.forEach((d) => batch.update(d.ref, buildMergePayload('lending', d.data(), { person: tgt })))
              await batch.commit()
            }
            updatedLendingCount = lendSnap.size
          }

          if (src.toLowerCase() !== src) {
            const lendQ2 = query(
              collection(db, 'lending'),
              where('userId', '==', currentUid),
              where('person', '==', src.toLowerCase())
            )
            const lendSnap2 = await getDocs(lendQ2)
            if (!lendSnap2.empty) {
              const batchSize = 400
              for (let i = 0; i < lendSnap2.docs.length; i += batchSize) {
                const batch = writeBatch(db)
                const chunk = lendSnap2.docs.slice(i, i + batchSize)
                chunk.forEach((d) => batch.update(d.ref, buildMergePayload('lending', d.data(), { person: tgt })))
                await batch.commit()
              }
              updatedLendingCount += lendSnap2.size
            }
          }
        }

        if (autoSaveAlias) {
          savePersonAlias(src, tgt)
          refreshAliasRules()
        }

        const newExpenses = allExpenses.map((e) =>
          e.forWhom?.toLowerCase() === src.toLowerCase() ? { ...e, ...buildMergePayload('expense', e, { forWhom: tgt }) } : e
        )
        const newLending = allLending.map((l) =>
          l.person?.toLowerCase() === src.toLowerCase() ? { ...l, ...buildMergePayload('lending', l, { person: tgt }) } : l
        )

        saveSnapshot('expenses', newExpenses, currentUid)
        saveSnapshot('lending', newLending, currentUid)

        const totalUpdated = updatedExpensesCount + updatedLendingCount
        setSuccessMsg(
          `🎉 Successfully merged Person "${src}" → "${tgt}" (${totalUpdated} records updated in database)!`
        )
      }

      invalidateSnapshot('expenses', currentUid)
      invalidateSnapshot('lending', currentUid)
      invalidateSnapshot('bank', currentUid)

      setSrcName('')
      setTargetName('')
      onMergeComplete?.()
    } catch (err) {
      setError(formatUserFriendlyError(err, 'Could not complete merge operation. Please try again.'))
    } finally {
      setMerging(false)
    }
  }

  // Merge full suggested cluster
  async function handleClusterMerge(cluster) {
    const target = cluster.canonical
    let sourcesToMerge = cluster.names.filter((n) => n !== target)

    if (sourcesToMerge.length === 0) {
      sourcesToMerge = cluster.names.filter((n) => n.toLowerCase() !== target.toLowerCase())
    }

    if (sourcesToMerge.length === 0) return

    setMerging(true)
    setError('')
    setSuccessMsg('')

    try {
      for (const src of sourcesToMerge) {
        if (entityType === 'bank') saveBankAlias(src, target)
        else if (entityType === 'category') saveCategoryAlias(src, target)
        else savePersonAlias(src, target)
      }
      refreshAliasRules()

      for (const src of sourcesToMerge) {
        await executeMerge(src, target)
      }
    } catch (err) {
      setError(formatUserFriendlyError(err, 'Could not complete cluster merge. Please try again.'))
    } finally {
      setMerging(false)
    }
  }

  function handleRemoveAlias(key) {
    if (entityType === 'bank') removeBankAlias(key)
    else if (entityType === 'category') removeCategoryAlias(key)
    else removePersonAlias(key)
    refreshAliasRules()
    setSuccessMsg(`Removed rule for "${key}".`)
    setTimeout(() => setSuccessMsg(''), 3000)
  }

  return createPortal(
    <div className="export-sheet-overlay merge-sheet-overlay">
      <div className="export-sheet-backdrop" onClick={onClose} />
      <div
        ref={dialogRef} tabIndex={-1}
        className="export-sheet merge-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-modal-title"
        {...swipeHandlers}
      >
        {/* Clean Cohesive Header */}
        <div className="export-sheet-header">
          <div>
            <h4 id="merge-modal-title">
              {entityType === 'bank' ? 'Merge Bank Names' : entityType === 'category' ? 'Merge Categories' : 'Merge Person Names'}
            </h4>
            <p>Unify duplicate entries and keep records consistent</p>
          </div>
          <button
            type="button"
            className="export-sheet-close"
            aria-label="Close merge dialog"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {/* Entity Switcher */}
        <div className="merge-entity-bar">
          <div className="merge-entity-switcher" role="tablist" aria-label="Entity type">
            {[
              ['person', 'People'],
              ['category', 'Categories'],
              ['bank', 'Banks'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={entityType === id}
                className={entityType === id ? 'is-active' : undefined}
                onClick={() => setEntityType(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Underline Mode Tabs (matches Administration modal) */}
        <nav className="admin-tabs merge-mode-tabs" aria-label="Merge mode">
          {[
            ['suggestions', 'Auto detected', suggestedClusters.length],
            ['manual', 'Manual merge', null],
            ['rules', 'Saved rules', Object.keys(aliasRules).length],
          ].map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => setActiveTab(id)}
            >
              {label}
              {count !== null && <span>{count}</span>}
            </button>
          ))}
        </nav>

        {/* Modal Body */}
        <div className="export-sheet-body custom-scrollbar merge-modal-body">
          {error && (
            <div className="merge-notice is-error" role="alert">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="merge-notice is-success" role="status">
              {successMsg.replace(/^🎉\s*|^✔\s*/, '')}
            </div>
          )}

          {/* TAB 1: Auto Suggestions */}
          {activeTab === 'suggestions' && (
            <div>
              {suggestedClusters.length === 0 ? (
                <div className="merge-empty-state">
                  <span className="merge-empty-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                      <path d="m9 11 3 3L22 4" />
                    </svg>
                  </span>
                  <h4>No duplicates found</h4>
                  <p>
                    All {entityType === 'bank' ? 'bank' : entityType === 'category' ? 'category' : 'person'} labels across your records appear clean and unified.
                  </p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <p className="merge-helper-text">
                    Duplicate {entityType === 'bank' ? 'bank name' : entityType === 'category' ? 'category' : 'name'} clusters detected across your history:
                  </p>

                  {suggestedClusters.map((cluster, idx) => (
                    <div key={idx} className="merge-cluster-card">
                      <div className="merge-cluster-top">
                        <div className="merge-cluster-title">
                          Target: <strong>{cluster.canonical}</strong>
                        </div>
                        <span className="export-module-count">
                          {cluster.totalRecords.toLocaleString('en-IN')} records
                        </span>
                      </div>

                      <div className="merge-chip-row">
                        {cluster.names.map((name, i) => {
                          const isTarget = name.toLowerCase() === cluster.canonical.toLowerCase()
                          return (
                            <span key={i} className={`merge-name-chip ${isTarget ? 'is-target' : 'is-source'}`}>
                              {name}{isTarget ? ' (target)' : ''}
                            </span>
                          )
                        })}
                      </div>

                      <button
                        type="button"
                        className="merge-primary-btn"
                        onClick={() => handleClusterMerge(cluster)}
                        disabled={merging}
                      >
                        {merging ? 'Merging…' : `Merge variations into "${cluster.canonical}"`}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Manual Merge */}
          {activeTab === 'manual' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="merge-field">
                <span>Source {entityType === 'bank' ? 'bank name' : entityType === 'category' ? 'category' : 'name'} to replace</span>
                <AppSelect
                  ariaLabel={`Source ${entityType}`}
                  value={srcName}
                  onChange={setSrcName}
                  minWidth={220}
                  searchable={allUniqueNames.length > 6}
                  placeholder={`Select source ${entityType === 'bank' ? 'bank' : entityType === 'category' ? 'category' : 'name'}`}
                >
                  <option value="">Select source {entityType === 'bank' ? 'bank' : entityType === 'category' ? 'category' : 'name'}</option>
                  {allUniqueNames.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </AppSelect>
              </div>

              <div className="merge-field">
                <label htmlFor="merge-target-input">Target {entityType === 'bank' ? 'bank name' : entityType === 'category' ? 'category' : 'name'}</label>
                <input
                  id="merge-target-input"
                  type="text"
                  placeholder={`Type target ${entityType === 'bank' ? 'bank' : entityType === 'category' ? 'category' : 'name'} or choose below`}
                  value={targetName}
                  onChange={(e) => setTargetName(e.target.value)}
                />
                <AppSelect
                  ariaLabel={`Choose existing ${entityType}`}
                  value={targetName}
                  onChange={setTargetName}
                  minWidth={220}
                  searchable={allUniqueNames.length > 6}
                  placeholder={`Or pick an existing ${entityType === 'bank' ? 'bank' : entityType === 'category' ? 'category' : 'name'}`}
                >
                  <option value="">Or pick an existing {entityType === 'bank' ? 'bank' : entityType === 'category' ? 'category' : 'name'}</option>
                  {allUniqueNames.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </AppSelect>
              </div>

              {/* Live Preview Card */}
              {mergePreviewStats && (
                <div className="merge-preview-card">
                  <div className="export-section-label" style={{ marginBottom: 2 }}>Preview</div>
                  <div className="merge-preview-grid">
                    <div className="merge-preview-box is-before">
                      <span className="merge-preview-tag">Before</span>
                      <strong>{mergePreviewStats.srcName}</strong>
                      <small>
                        {entityType === 'bank'
                          ? `${mergePreviewStats.srcExpensesCount.toLocaleString('en-IN')} bank entries`
                          : entityType === 'category'
                          ? `${mergePreviewStats.srcExpensesCount.toLocaleString('en-IN')} expenses`
                          : `${mergePreviewStats.srcExpensesCount} expenses · ${mergePreviewStats.srcLendingCount} lending`}
                      </small>
                    </div>
                    <div className="merge-preview-box is-after">
                      <span className="merge-preview-tag">After</span>
                      <strong>{mergePreviewStats.targetName}</strong>
                      <small>
                        {mergePreviewStats.finalTotalCount.toLocaleString('en-IN')} unified records
                      </small>
                    </div>
                  </div>
                </div>
              )}

              <label className="export-pref-check">
                <input
                  type="checkbox"
                  checked={autoSaveAlias}
                  onChange={(e) => setAutoSaveAlias(e.target.checked)}
                />
                <span>Remember rule for future entries &amp; imports</span>
              </label>

              <button
                type="button"
                className="merge-primary-btn"
                onClick={() => executeMerge(srcName, targetName)}
                disabled={merging || !srcName || !targetName}
              >
                {merging ? 'Merging records…' : 'Confirm & merge records'}
              </button>
            </div>
          )}

          {/* TAB 3: Saved Alias Rules */}
          {activeTab === 'rules' && (
            <div>
              <p className="merge-helper-text">
                Saved auto-normalization rules apply to future entries and CSV/PDF imports.
              </p>

              {Object.keys(aliasRules).length === 0 ? (
                <div className="merge-empty-state">
                  <h4>No saved rules yet</h4>
                  <p>Merge labels to automatically create reusable mapping rules.</p>
                </div>
              ) : (
                <div className="merge-rules-list">
                  {Object.entries(aliasRules).map(([raw, target]) => (
                    <div key={raw} className="merge-rule-row">
                      <div className="merge-rule-copy">
                        <span className="merge-rule-src">{raw}</span>
                        <span aria-hidden="true" className="merge-rule-arrow">→</span>
                        <span className="merge-rule-tgt">{target}</span>
                      </div>
                      <button
                        type="button"
                        className="merge-rule-remove"
                        onClick={() => handleRemoveAlias(raw)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
