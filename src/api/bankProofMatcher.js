/**
 * bankProofMatcher.js
 * Loads cached bank transactions when not provided and delegates matching to the
 * pure `matchBankProofRecords` scorer.
 */

import { loadSnapshot } from './localCache'
import { matchBankProofRecords } from '../utils/bankProofMatch'

export { matchBankProofRecords }

export function findMatchingBankProof(item, customBankRecords = null) {
  if (!item || !item.amount) return []

  let bankRecords = customBankRecords
  if (!Array.isArray(bankRecords) || bankRecords.length === 0) {
    const userUid = item.userId || item.uid || ''
    bankRecords = loadSnapshot('bank', userUid) || loadSnapshot('bank') || []
  }

  // Dynamic localStorage key fallback scanner if snapshot is empty
  if (!Array.isArray(bankRecords) || bankRecords.length === 0) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && (k.includes('bank') || k.includes('wv_cache'))) {
          const val = localStorage.getItem(k)
          if (val && val.startsWith('[')) {
            const parsed = JSON.parse(val)
            if (Array.isArray(parsed) && parsed.length > 0 && (parsed[0].debit !== undefined || parsed[0].credit !== undefined || parsed[0].amount !== undefined)) {
              bankRecords = parsed
              break
            }
          }
        }
      }
    } catch {}
  }

  return matchBankProofRecords(item, bankRecords)
}
