import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import {
  clearAppHidden,
  clearAppLock,
  constantTimeEqual,
  getLockoutDurationMs,
  getRemainingLockoutMs,
  isAppLockEnabled,
  isValidPinFormat,
  readAppLockConfig,
  recordAppHidden,
  setAppLockEnabled,
  setupAppLockPin,
  shouldLockAfterResume,
  updateAppLockPreferences,
  verifyAppLockPin,
} from '../src/utils/appLock.js'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    dump: () => Object.fromEntries(data.entries()),
  }
}

test('PIN validation accepts only 4 or 6 numeric digits', () => {
  assert.equal(isValidPinFormat('1234'), true)
  assert.equal(isValidPinFormat('123456'), true)
  assert.equal(isValidPinFormat('1234', 4), true)
  assert.equal(isValidPinFormat('1234', 6), false)
  assert.equal(isValidPinFormat('123'), false)
  assert.equal(isValidPinFormat('12345'), false)
  assert.equal(isValidPinFormat('12ab'), false)
  assert.equal(isValidPinFormat(''), false)
})

test('constantTimeEqual compares byte arrays accurately', () => {
  assert.equal(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true)
  assert.equal(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false)
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3])), false)
})

test('App Lock hashes PIN with PBKDF2 salt, isolates accounts, and never stores plaintext', async () => {
  const storage = memoryStorage()
  await setupAppLockPin({
    uid: 'alice',
    pin: '2580',
    autoLockMs: 60_000,
    storage,
    cryptoApi: webcrypto,
    iterations: 1000,
  })

  const rawDump = JSON.stringify(storage.dump())
  assert.equal(rawDump.includes('2580'), false)
  assert.equal(isAppLockEnabled('alice', storage), true)
  assert.equal(isAppLockEnabled('bob', storage), false)

  const ok = await verifyAppLockPin('alice', '2580', { storage, cryptoApi: webcrypto })
  assert.equal(ok.ok, true)

  const bad = await verifyAppLockPin('alice', '0000', { storage, cryptoApi: webcrypto })
  assert.equal(bad.ok, false)
  assert.equal(bad.failedAttempts, 1)

  const bobResult = await verifyAppLockPin('bob', '0000', { storage, cryptoApi: webcrypto })
  assert.equal(bobResult.ok, true)
  assert.equal(bobResult.skipped, true)

  const updated = updateAppLockPreferences('alice', { autoLockMs: 0 }, storage)
  assert.equal(updated.autoLockMs, 0)
  clearAppLock('alice', storage)
  assert.equal(readAppLockConfig('alice', storage), null)
})

test('progressive brute-force lockout persists across checks and resets on valid PIN', async () => {
  const storage = memoryStorage()
  await setupAppLockPin({ uid: 'alice', pin: '4321', storage, cryptoApi: webcrypto, iterations: 1000 })
  assert.equal(getLockoutDurationMs(4), 0)
  assert.equal(getLockoutDurationMs(5), 30_000)
  assert.equal(getLockoutDurationMs(8), 120_000)
  assert.equal(getLockoutDurationMs(10), 300_000)

  const baseNow = 1_700_000_000_000
  for (let i = 1; i <= 4; i++) {
    const res = await verifyAppLockPin('alice', '9999', { storage, cryptoApi: webcrypto, now: baseNow })
    assert.equal(res.ok, false)
    assert.equal(res.lockedOut, false)
  }
  const fifth = await verifyAppLockPin('alice', '9999', { storage, cryptoApi: webcrypto, now: baseNow })
  assert.equal(fifth.ok, false)
  assert.equal(fifth.lockedOut, true)
  assert.equal(fifth.remainingMs, 30_000)
  assert.equal(getRemainingLockoutMs('alice', baseNow + 10_000, storage), 20_000)

  // Even the right PIN is blocked until cooldown elapses
  const blocked = await verifyAppLockPin('alice', '4321', { storage, cryptoApi: webcrypto, now: baseNow + 10_000 })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.lockedOut, true)

  const unlocked = await verifyAppLockPin('alice', '4321', { storage, cryptoApi: webcrypto, now: baseNow + 31_000 })
  assert.equal(unlocked.ok, true)
  assert.equal(readAppLockConfig('alice', storage).failedAttempts, 0)
})

test('resume auto-lock respects configured timeout', async () => {
  const local = memoryStorage()
  const session = memoryStorage()
  await setupAppLockPin({ uid: 'alice', pin: '135790', autoLockMs: 60_000, storage: local, cryptoApi: webcrypto, iterations: 1000 })

  recordAppHidden(10_000, session)
  assert.equal(shouldLockAfterResume('alice', 45_000, local, session), false)
  assert.equal(shouldLockAfterResume('alice', 70_000, local, session), true)

  updateAppLockPreferences('alice', { autoLockMs: 0 }, local)
  assert.equal(shouldLockAfterResume('alice', 10_000, local, session), true)

  clearAppHidden(session)
  assert.equal(shouldLockAfterResume('alice', 999_999, local, session), false)
})

test('setAppLockEnabled disables and re-enables lock screen while preserving saved PIN', async () => {
  const local = memoryStorage()
  const session = memoryStorage()
  await setupAppLockPin({ uid: 'alice', pin: '6543', autoLockMs: 0, storage: local, cryptoApi: webcrypto, iterations: 1000 })

  const disabled = setAppLockEnabled('alice', false, local)
  assert.equal(disabled.enabled, false)
  assert.equal(isAppLockEnabled('alice', local), false)
  assert.ok(readAppLockConfig('alice', local)?.hashB64)

  recordAppHidden(10_000, session)
  assert.equal(shouldLockAfterResume('alice', 20_000, local, session), false)

  const reenabled = setAppLockEnabled('alice', true, local)
  assert.equal(reenabled.enabled, true)
  assert.equal(isAppLockEnabled('alice', local), true)
  assert.equal(shouldLockAfterResume('alice', 20_000, local, session), true)
  assert.equal((await verifyAppLockPin('alice', '6543', { storage: local, cryptoApi: webcrypto })).ok, true)
})
