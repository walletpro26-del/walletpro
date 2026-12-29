import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import {
  applyCloudAppLockUpdate,
  clearAppHidden,
  clearAppLock,
  clearNoCloudAppLockConfirmed,
  constantTimeEqual,
  getBiometricModeForConfig,
  getLockoutDurationMs,
  getRemainingLockoutMs,
  hasConfirmedNoCloudAppLock,
  hasRegisteredBiometricCredential,
  isAppLockEnabled,
  isBiometricAllowedForConfig,
  isFaceLockAllowedForConfig,
  isFingerprintAllowedForConfig,
  isValidPinFormat,
  markAppLockSynced,
  markNoCloudAppLockConfirmed,
  readAppLockConfig,
  reconcileAppLockState,
  recordAppHidden,
  saveBiometricCredential,
  setAppLockEnabled,
  setupAppLockPin,
  shouldLockAfterResume,
  toCloudAppLockPayload,
  toCloudAppLockResetPayload,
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

test('a PIN change preserves existing device-unlock preferences and verifies a saved disabled PIN', async () => {
  const storage = memoryStorage()
  await setupAppLockPin({ uid: 'alice', pin: '2468', storage, iterations: 1000 })
  updateAppLockPreferences('alice', { fingerprintDisabled: true }, storage)
  saveBiometricCredential('alice', { credentialIdB64: 'device-id', rpId: 'walletvibe.example' }, storage)

  const changed = await setupAppLockPin({ uid: 'alice', pin: '8642', storage, iterations: 1000 })
  assert.equal(getBiometricModeForConfig(changed), 'face')
  assert.equal(changed.credentialIdB64, 'device-id')
  setAppLockEnabled('alice', false, storage)
  assert.equal((await verifyAppLockPin('alice', '2468', { storage })).ok, false)
  assert.equal((await verifyAppLockPin('alice', '8642', { storage })).ok, true)
})

test('immediate auto-lock only ignores a short hide caused by that device prompt', async () => {
  const local = memoryStorage()
  const session = memoryStorage()
  await setupAppLockPin({ uid: 'alice', pin: '2468', autoLockMs: 0, storage: local, iterations: 1000 })
  recordAppHidden(10_000, session)
  assert.equal(shouldLockAfterResume('alice', 11_000, local, session, 10_000), false)
  assert.equal(shouldLockAfterResume('alice', 14_000, local, session, 10_000), true)
  recordAppHidden(11_000, session)
  assert.equal(shouldLockAfterResume('alice', 11_050, local, session, 10_000), true)
})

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

test('PIN and fingerprint are allowed together by default, including legacy configs', async () => {
  const local = memoryStorage()
  // Simulate a legacy saved config created before fingerprint was enabled together
  await setupAppLockPin({
    uid: 'alice',
    pin: '1122',
    biometricEnabled: false,
    credentialIdB64: '',
    rpId: 'walletvibe.netlify.app',
    storage: local,
    cryptoApi: webcrypto,
    iterations: 1000,
  })
  const legacy = readAppLockConfig('alice', local)
  assert.equal(isBiometricAllowedForConfig(legacy), true)
  assert.equal(hasRegisteredBiometricCredential(legacy, 'walletvibe.netlify.app'), false)

  // First-time fingerprint registration persists credential and resets failed attempts
  await verifyAppLockPin('alice', '9999', { storage: local, cryptoApi: webcrypto })
  assert.equal(readAppLockConfig('alice', local).failedAttempts, 1)
  const enrolled = saveBiometricCredential('alice', {
    credentialIdB64: 'cred-123',
    rpId: 'walletvibe.netlify.app',
  }, local)
  assert.equal(enrolled.biometricEnabled, true)
  assert.equal(enrolled.biometricDisabled, false)
  assert.equal(enrolled.failedAttempts, 0)
  assert.equal(hasRegisteredBiometricCredential(enrolled, 'walletvibe.netlify.app'), true)
  assert.equal(hasRegisteredBiometricCredential(enrolled, 'other.example.com'), false)

  // Changing PIN preserves registered fingerprint credential
  const changed = await setupAppLockPin({
    uid: 'alice',
    pin: '3344',
    rpId: 'walletvibe.netlify.app',
    storage: local,
    cryptoApi: webcrypto,
    iterations: 1000,
  })
  assert.equal(changed.biometricEnabled, true)
  assert.equal(changed.credentialIdB64, 'cred-123')

  // Explicit opt-out clears credential and blocks biometric until re-enabled
  const optedOut = updateAppLockPreferences('alice', { biometricDisabled: true }, local)
  assert.equal(isBiometricAllowedForConfig(optedOut), false)
  assert.equal(optedOut.biometricEnabled, false)
  assert.equal(optedOut.credentialIdB64, '')

  // Changing PIN keeps explicit opt-out respected
  const changedOptedOut = await setupAppLockPin({
    uid: 'alice',
    pin: '5566',
    storage: local,
    cryptoApi: webcrypto,
    iterations: 1000,
  })
  assert.equal(isBiometricAllowedForConfig(changedOptedOut), false)

  // Re-allowing biometric makes the lock screen icon available again immediately
  const reAllowed = updateAppLockPreferences('alice', { biometricDisabled: false }, local)
  assert.equal(isBiometricAllowedForConfig(reAllowed), true)
  assert.equal(hasRegisteredBiometricCredential(reAllowed, 'walletvibe.netlify.app'), false)
})

test('cross-device sync strips device-bound biometrics and reconciles Android/web cleanly', async () => {
  const android = memoryStorage()
  const desktop = memoryStorage()

  // Android sets up PIN + local fingerprint credential
  const localAndroid = await setupAppLockPin({
    uid: 'alice',
    pin: '2468',
    autoLockMs: 60_000,
    biometricEnabled: true,
    credentialIdB64: 'android-cred-1',
    rpId: 'walletvibe.netlify.app',
    storage: android,
    cryptoApi: webcrypto,
    iterations: 1000,
    now: 1000,
  })

  // Cloud payload must NEVER include device-bound WebAuthn credential or lockout state
  const cloudPayload = toCloudAppLockPayload(localAndroid)
  assert.equal(cloudPayload.enabled, true)
  assert.equal(cloudPayload.pinLength, 4)
  assert.equal(cloudPayload.saltB64, localAndroid.saltB64)
  assert.equal(cloudPayload.hashB64, localAndroid.hashB64)
  assert.equal('credentialIdB64' in cloudPayload, false)
  assert.equal('rpId' in cloudPayload, false)
  assert.equal('biometricEnabled' in cloudPayload, false)
  assert.equal('failedAttempts' in cloudPayload, false)
  assert.equal('lockedUntil' in cloudPayload, false)

  // Fresh desktop browser receives Android's cloud lock and enforces the exact same PIN
  const desktopHydrate = applyCloudAppLockUpdate('alice', { exists: true, data: cloudPayload, fromCache: false }, desktop, 1100)
  assert.equal(desktopHydrate.action, 'apply-cloud')
  assert.equal(desktopHydrate.prevConfig, null)
  assert.equal(isAppLockEnabled('alice', desktop), true)
  assert.equal(readAppLockConfig('alice', desktop).credentialIdB64, '')
  assert.equal(isBiometricAllowedForConfig(readAppLockConfig('alice', desktop)), true)
  assert.equal((await verifyAppLockPin('alice', '2468', { storage: desktop, cryptoApi: webcrypto })).ok, true)

  // Desktop enrolls its own Windows Hello / Touch ID credential independently
  saveBiometricCredential('alice', { credentialIdB64: 'desktop-cred-9', rpId: 'walletvibe.netlify.app' }, desktop, 1200)
  assert.equal(readAppLockConfig('alice', desktop).credentialIdB64, 'desktop-cred-9')

  // Newer PIN change on Android propagates to Desktop, resets Desktop lockout, and preserves Desktop biometric credential
  await verifyAppLockPin('alice', '0000', { storage: desktop, cryptoApi: webcrypto })
  assert.equal(readAppLockConfig('alice', desktop).failedAttempts, 1)
  const androidChanged = await setupAppLockPin({
    uid: 'alice',
    pin: '135790',
    storage: android,
    cryptoApi: webcrypto,
    iterations: 1000,
    now: 2000,
  })
  const desktopUpdated = applyCloudAppLockUpdate('alice', {
    exists: true,
    data: toCloudAppLockPayload(androidChanged),
    fromCache: false,
  }, desktop, 2100)
  assert.equal(desktopUpdated.action, 'apply-cloud')
  const desktopCfg = readAppLockConfig('alice', desktop)
  assert.equal(desktopCfg.pinLength, 6)
  assert.equal(desktopCfg.failedAttempts, 0)
  assert.equal(desktopCfg.credentialIdB64, 'desktop-cred-9')
  assert.equal((await verifyAppLockPin('alice', '135790', { storage: desktop, cryptoApi: webcrypto })).ok, true)

  // Explicit biometric opt-out from Android clears Desktop credential too
  const androidOptOut = updateAppLockPreferences('alice', { biometricDisabled: true }, android, 3000)
  applyCloudAppLockUpdate('alice', { exists: true, data: toCloudAppLockPayload(androidOptOut), fromCache: false }, desktop, 3100)
  assert.equal(isBiometricAllowedForConfig(readAppLockConfig('alice', desktop)), false)
  assert.equal(readAppLockConfig('alice', desktop).credentialIdB64, '')

  // Re-enabling biometric on Desktop via credential registration bumps updatedAt for cloud sync
  const reEnrolled = saveBiometricCredential('alice', { credentialIdB64: 'desktop-cred-new', rpId: 'walletvibe.netlify.app' }, desktop, 3500)
  assert.equal(reEnrolled.biometricDisabled, false)
  assert.equal(reEnrolled.updatedAt, 3500)
  assert.equal(reEnrolled.syncedToCloud, false)

  // Reset tombstone (Forgot PIN / Remove PIN) clears older local lock everywhere
  const tombstone = toCloudAppLockResetPayload(4000)
  const cleared = applyCloudAppLockUpdate('alice', { exists: true, data: tombstone, fromCache: false }, android, 4100)
  assert.equal(cleared.action, 'clear-local')
  assert.equal(readAppLockConfig('alice', android), null)

  // Newer local PIN created after tombstone pushes up instead of being cleared
  const freshAfterReset = await setupAppLockPin({
    uid: 'alice',
    pin: '8888',
    storage: android,
    cryptoApi: webcrypto,
    iterations: 1000,
    now: 5000,
  })
  const pushAfterReset = reconcileAppLockState({ local: freshAfterReset, cloud: tombstone, cloudExists: true, fromCache: false, now: 5100 })
  assert.equal(pushAfterReset.action, 'push-local')
})

test('legacy unsynced local PIN migrates to cloud only on authoritative server snapshot', async () => {
  const local = memoryStorage()
  const cfg = await setupAppLockPin({ uid: 'alice', pin: '7777', storage: local, cryptoApi: webcrypto, iterations: 1000, now: 100 })
  // Cached miss must NOT migrate prematurely
  assert.equal(reconcileAppLockState({ local: cfg, cloud: null, cloudExists: false, fromCache: true, now: 200 }).action, 'noop')
  // Server-confirmed miss migrates legacy local PIN up to cloud
  assert.equal(reconcileAppLockState({ local: cfg, cloud: null, cloudExists: false, fromCache: false, now: 200 }).action, 'push-local')
  // Stale markAppLockSynced for an older timestamp must not clobber a newer unsynced edit
  markAppLockSynced('alice', 50, local)
  assert.equal(readAppLockConfig('alice', local).syncedToCloud, false)
  markAppLockSynced('alice', 100, local)
  assert.equal(readAppLockConfig('alice', local).syncedToCloud, true)
  // Once synced, server deletion does not resurrect it
  assert.equal(reconcileAppLockState({ local: readAppLockConfig('alice', local), cloud: null, cloudExists: false, fromCache: false, now: 300 }).action, 'noop')
})

test('known-no-cloud-lock flag clears when a lock is saved and credential transports stay local', async () => {
  const local = memoryStorage()
  assert.equal(hasConfirmedNoCloudAppLock('alice', local), false)
  markNoCloudAppLockConfirmed('alice', local)
  assert.equal(hasConfirmedNoCloudAppLock('alice', local), true)
  assert.equal(hasConfirmedNoCloudAppLock('bob', local), false)

  await setupAppLockPin({
    uid: 'alice',
    pin: '2468',
    storage: local,
    cryptoApi: webcrypto,
    iterations: 1000,
    now: 100,
  })
  assert.equal(hasConfirmedNoCloudAppLock('alice', local), false)

  const enrolled = saveBiometricCredential('alice', {
    credentialIdB64: 'cred-local',
    rpId: 'walletvibe.netlify.app',
    transports: ['internal'],
  }, local, 200)
  assert.deepEqual(enrolled.credentialTransports, ['internal'])
  const cloudPayload = toCloudAppLockPayload(enrolled)
  assert.equal('credentialTransports' in cloudPayload, false)

  // Preserved across cloud PIN updates, cleared on biometric opt-out
  const cloudUpdate = { ...cloudPayload, updatedAt: 300 }
  applyCloudAppLockUpdate('alice', { exists: true, data: cloudUpdate, fromCache: false }, local, 300)
  assert.deepEqual(readAppLockConfig('alice', local).credentialTransports, ['internal'])
  const optOut = updateAppLockPreferences('alice', { biometricDisabled: true }, local, 400)
  assert.deepEqual(optOut.credentialTransports, [])

  markNoCloudAppLockConfirmed('alice', local)
  clearNoCloudAppLockConfirmed('alice', local)
  assert.equal(hasConfirmedNoCloudAppLock('alice', local), false)
})

test('fingerprint and face lock toggles operate independently with legacy compatibility and cloud sync', async () => {
  const phone = memoryStorage()
  const laptop = memoryStorage()

  await setupAppLockPin({
    uid: 'alice',
    pin: '2468',
    storage: phone,
    cryptoApi: webcrypto,
    iterations: 1000,
    now: 100,
  })
  saveBiometricCredential('alice', { credentialIdB64: 'cred-1', rpId: 'walletvibe.netlify.app' }, phone, 150)

  let cfg = readAppLockConfig('alice', phone)
  assert.equal(isFingerprintAllowedForConfig(cfg), true)
  assert.equal(isFaceLockAllowedForConfig(cfg), true)
  assert.equal(getBiometricModeForConfig(cfg), 'both')

  // Disable face lock only — keeps credential & fingerprint active
  cfg = updateAppLockPreferences('alice', { faceLockDisabled: true }, phone, 200)
  assert.equal(isFingerprintAllowedForConfig(cfg), true)
  assert.equal(isFaceLockAllowedForConfig(cfg), false)
  assert.equal(isBiometricAllowedForConfig(cfg), true)
  assert.equal(getBiometricModeForConfig(cfg), 'fingerprint')
  assert.equal(cfg.biometricDisabled, false)
  assert.equal(cfg.credentialIdB64, 'cred-1')

  // Syncs split preferences to second device
  const payload = toCloudAppLockPayload(cfg)
  assert.equal(payload.fingerprintDisabled, false)
  assert.equal(payload.faceLockDisabled, true)
  assert.equal(payload.biometricDisabled, false)
  applyCloudAppLockUpdate('alice', { exists: true, data: payload, fromCache: false }, laptop, 250)
  assert.equal(getBiometricModeForConfig(readAppLockConfig('alice', laptop)), 'fingerprint')

  // Disable fingerprint too — turns biometrics fully off (PIN only) & clears credential
  cfg = updateAppLockPreferences('alice', { fingerprintDisabled: true }, phone, 300)
  assert.equal(isBiometricAllowedForConfig(cfg), false)
  assert.equal(getBiometricModeForConfig(cfg), 'none')
  assert.equal(cfg.biometricDisabled, true)
  assert.equal(cfg.credentialIdB64, '')

  // Re-enable face lock only
  cfg = updateAppLockPreferences('alice', { faceLockDisabled: false }, phone, 400)
  assert.equal(isFingerprintAllowedForConfig(cfg), false)
  assert.equal(isFaceLockAllowedForConfig(cfg), true)
  assert.equal(getBiometricModeForConfig(cfg), 'face')
  assert.equal(cfg.biometricDisabled, false)

  // Legacy saved JSON with only biometricDisabled: true migrates both flags off
  const legacyStore = memoryStorage()
  legacyStore.setItem('wv_app_lock_legacy', JSON.stringify({
    version: 1,
    enabled: true,
    pinLength: 4,
    saltB64: cfg.saltB64,
    hashB64: cfg.hashB64,
    biometricDisabled: true,
  }))
  const migrated = readAppLockConfig('legacy', legacyStore)
  assert.equal(migrated.fingerprintDisabled, true)
  assert.equal(migrated.faceLockDisabled, true)
  assert.equal(isBiometricAllowedForConfig(migrated), false)
})
