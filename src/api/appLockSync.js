/**
 * appLockSync.js — Cross-device Firestore sync for WalletVibe App Lock.
 *
 * Syncs only the portable lock settings (enabled state, salted PBKDF2-SHA256
 * PIN hash, pinLength, autoLockMs, biometricDisabled, fingerprintDisabled,
 * faceLockDisabled, updatedAt) under the strictly owner-only collection
 * `userAppLock/{uid}`.
 *
 * Device-bound WebAuthn credential IDs (`credentialIdB64`, `rpId`) and
 * brute-force cooldown counters remain local to each device so every phone,
 * tablet, or desktop uses its own platform biometric alongside the shared PIN.
 */

import { doc, onSnapshot, setDoc } from 'firebase/firestore'
import { db } from '../firebase'
import {
  applyCloudAppLockUpdate,
  markAppLockSynced,
  markNoCloudAppLockConfirmed,
  toCloudAppLockPayload,
  toCloudAppLockResetPayload,
} from '../utils/appLock'

const COLLECTION = 'userAppLock'

function raceTimeout(promise, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return promise
  let timer
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs)
    }),
  ])
}

export async function pushCloudAppLock(uid, config, { timeoutMs = 0 } = {}) {
  const payload = toCloudAppLockPayload(config)
  if (!uid || !payload) return { ok: false, skipped: true }
  const writePromise = setDoc(doc(db, COLLECTION, uid), payload)
    .then(() => {
      markAppLockSynced(uid, payload.updatedAt)
      return { ok: true }
    })
    .catch((err) => {
      console.warn('[appLockSync] Failed to sync App Lock to cloud:', err?.code || err?.message)
      return { ok: false, error: err }
    })
  return raceTimeout(writePromise, timeoutMs)
}

export async function resetCloudAppLock(uid, { timeoutMs = 2000 } = {}) {
  if (!uid) return { ok: false, skipped: true }
  const payload = toCloudAppLockResetPayload(Date.now())
  const writePromise = setDoc(doc(db, COLLECTION, uid), payload)
    .then(() => ({ ok: true }))
    .catch((err) => {
      console.warn('[appLockSync] Failed to reset cloud App Lock:', err?.code || err?.message)
      return { ok: false, error: err }
    })
  return raceTimeout(writePromise, timeoutMs)
}

export function listenCloudAppLock(uid, { onUpdate, onSettled } = {}) {
  if (!uid) {
    onSettled?.()
    return () => {}
  }

  let settled = false
  const settle = () => {
    if (settled) return
    settled = true
    onSettled?.()
  }

  const ref = doc(db, COLLECTION, uid)
  const unsub = onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      const exists = snap.exists()
      const fromCache = Boolean(snap.metadata?.fromCache)
      const data = exists ? snap.data() : null
      const result = applyCloudAppLockUpdate(uid, { exists, data, fromCache })

      if (!fromCache && (!exists || data?.deleted)) {
        markNoCloudAppLockConfirmed(uid)
      }

      if (result.action === 'push-local' && result.config) {
        pushCloudAppLock(uid, result.config).catch(() => {})
      }

      if (result.action === 'apply-cloud' || result.action === 'clear-local' || result.action === 'mark-synced') {
        onUpdate?.(result)
      }

      // Resolve startup gate immediately if a lock doc exists (cache or server)
      // or once the server confirms no lock doc exists.
      if (exists || !fromCache) {
        settle()
      }
    },
    (err) => {
      console.warn('[appLockSync] Cloud App Lock listener error:', err?.code || err?.message)
      settle()
    }
  )

  return unsub
}
