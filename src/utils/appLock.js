const LOCK_KEY_PREFIX = 'wv_app_lock_'
const LOCK_NONE_KEY_PREFIX = 'wv_app_lock_none_'
const SESSION_HIDDEN_KEY = 'wv_app_lock_hidden_at'
const DEFAULT_ITERATIONS = 210000
const DEFAULT_AUTO_LOCK_MS = 5 * 60 * 1000

export const AUTO_LOCK_OPTIONS = [
  { value: 0, label: 'Immediately' },
  { value: 60_000, label: 'After 1 minute' },
  { value: 300_000, label: 'After 5 minutes' },
  { value: 900_000, label: 'After 15 minutes' },
]

export const DEFAULT_LOCK_CONFIG = {
  version: 1,
  enabled: false,
  pinLength: 4,
  iterations: DEFAULT_ITERATIONS,
  saltB64: '',
  hashB64: '',
  autoLockMs: DEFAULT_AUTO_LOCK_MS,
  biometricEnabled: false,
  biometricDisabled: false,
  fingerprintDisabled: false,
  faceLockDisabled: false,
  credentialIdB64: '',
  credentialTransports: [],
  rpId: '',
  failedAttempts: 0,
  lockedUntil: 0,
  updatedAt: 0,
  syncedToCloud: false,
}

function getStorage(storage) {
  if (storage) return storage
  return typeof localStorage !== 'undefined' ? localStorage : null
}

function getSessionStorage(storage) {
  if (storage) return storage
  return typeof sessionStorage !== 'undefined' ? sessionStorage : null
}

function getCrypto(cryptoApi) {
  if (cryptoApi) return cryptoApi
  return typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
}

function keyForUid(uid) {
  return `${LOCK_KEY_PREFIX}${uid}`
}

function noneKeyForUid(uid) {
  return `${LOCK_NONE_KEY_PREFIX}${uid}`
}

export function hasConfirmedNoCloudAppLock(uid, storage) {
  if (!uid) return false
  try {
    return getStorage(storage)?.getItem(noneKeyForUid(uid)) === '1'
  } catch {
    return false
  }
}

export function markNoCloudAppLockConfirmed(uid, storage) {
  if (!uid) return
  try {
    getStorage(storage)?.setItem(noneKeyForUid(uid), '1')
  } catch {}
}

export function clearNoCloudAppLockConfirmed(uid, storage) {
  if (!uid) return
  try {
    getStorage(storage)?.removeItem(noneKeyForUid(uid))
  } catch {}
}

export function isValidPinFormat(pin, requiredLength) {
  const value = String(pin ?? '')
  if (!/^\d+$/.test(value)) return false
  if (requiredLength) return value.length === requiredLength
  return value.length === 4 || value.length === 6
}

export function bytesToBase64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

export function base64ToBytes(b64) {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(b64url) {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4)
  return base64ToBytes(padded)
}

export function constantTimeEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export async function derivePinHash(pin, saltBytes, iterations = DEFAULT_ITERATIONS, cryptoApi) {
  const api = getCrypto(cryptoApi)
  if (!api?.subtle) throw new Error('Secure cryptography is unavailable in this browser.')
  const encoder = new TextEncoder()
  const keyMaterial = await api.subtle.importKey('raw', encoder.encode(String(pin)), 'PBKDF2', false, ['deriveBits'])
  const bits = await api.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  )
  return new Uint8Array(bits)
}

export function getLockoutDurationMs(failedAttempts) {
  if (failedAttempts >= 10) return 5 * 60 * 1000
  if (failedAttempts >= 8) return 2 * 60 * 1000
  if (failedAttempts >= 5) return 30 * 1000
  return 0
}

export function readAppLockConfig(uid, storage) {
  if (!uid) return null
  const store = getStorage(storage)
  if (!store) return null
  try {
    const raw = store.getItem(keyForUid(uid))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.version !== 1 || !parsed.saltB64 || !parsed.hashB64) return null
    const hasSplitFlags = parsed.fingerprintDisabled !== undefined || parsed.faceLockDisabled !== undefined
    const fingerprintDisabled = hasSplitFlags
      ? Boolean(parsed.fingerprintDisabled)
      : Boolean(parsed.biometricDisabled)
    const faceLockDisabled = hasSplitFlags
      ? Boolean(parsed.faceLockDisabled)
      : Boolean(parsed.biometricDisabled)
    return {
      ...DEFAULT_LOCK_CONFIG,
      ...parsed,
      fingerprintDisabled,
      faceLockDisabled,
      biometricDisabled: fingerprintDisabled && faceLockDisabled,
    }
  } catch {
    return null
  }
}

function writeAppLockConfig(uid, config, storage) {
  if (!uid) return
  const store = getStorage(storage)
  if (!store) return
  store.setItem(keyForUid(uid), JSON.stringify(config))
  clearNoCloudAppLockConfirmed(uid, store)
}

export function isAppLockEnabled(uid, storage) {
  return Boolean(readAppLockConfig(uid, storage)?.enabled)
}

export function isFingerprintAllowedForConfig(config) {
  if (!config?.enabled) return false
  const hasSplitFlags = config.fingerprintDisabled !== undefined || config.faceLockDisabled !== undefined
  return hasSplitFlags ? !config.fingerprintDisabled : !config.biometricDisabled
}

export function isFaceLockAllowedForConfig(config) {
  if (!config?.enabled) return false
  const hasSplitFlags = config.fingerprintDisabled !== undefined || config.faceLockDisabled !== undefined
  return hasSplitFlags ? !config.faceLockDisabled : !config.biometricDisabled
}

export function getBiometricModeForConfig(config) {
  const fp = isFingerprintAllowedForConfig(config)
  const face = isFaceLockAllowedForConfig(config)
  if (fp && face) return 'both'
  if (fp) return 'fingerprint'
  if (face) return 'face'
  return 'none'
}

export function isBiometricAllowedForConfig(config) {
  return getBiometricModeForConfig(config) !== 'none'
}

export function hasRegisteredBiometricCredential(config, hostname) {
  if (!isBiometricAllowedForConfig(config) || !config?.credentialIdB64) return false
  const host = hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')
  if (config.rpId && host && config.rpId !== host) return false
  return true
}

function normalizeTransports(transports) {
  if (!Array.isArray(transports)) return []
  return [...new Set(transports.map((t) => String(t || '').trim()).filter(Boolean))]
}

export function saveBiometricCredential(uid, { credentialIdB64 = '', rpId = '', transports = [] } = {}, storage, now = Date.now()) {
  const current = readAppLockConfig(uid, storage)
  if (!current || !credentialIdB64) return null
  const wasDisabled = !isBiometricAllowedForConfig(current)
  const resolvedTransports = normalizeTransports(transports)
  const next = {
    ...current,
    biometricEnabled: true,
    biometricDisabled: false,
    fingerprintDisabled: wasDisabled ? false : Boolean(current.fingerprintDisabled),
    faceLockDisabled: wasDisabled ? false : Boolean(current.faceLockDisabled),
    credentialIdB64,
    credentialTransports: resolvedTransports.length > 0 ? resolvedTransports : ['internal'],
    rpId: rpId || (typeof window !== 'undefined' ? window.location.hostname : current.rpId || ''),
    failedAttempts: 0,
    lockedUntil: 0,
    updatedAt: wasDisabled ? Number(now) : Number(current.updatedAt || 0),
    syncedToCloud: wasDisabled ? false : Boolean(current.syncedToCloud),
  }
  writeAppLockConfig(uid, next, storage)
  return next
}

export async function setupAppLockPin({
  uid,
  pin,
  autoLockMs = DEFAULT_AUTO_LOCK_MS,
  biometricEnabled = false,
  biometricDisabled,
  credentialIdB64 = '',
  rpId = '',
  storage,
  cryptoApi,
  iterations = DEFAULT_ITERATIONS,
  now = Date.now(),
}) {
  if (!uid) throw new Error('Sign in before enabling App Lock.')
  if (!isValidPinFormat(pin)) throw new Error('Choose a 4-digit or 6-digit numeric PIN.')
  const api = getCrypto(cryptoApi)
  if (!api?.getRandomValues || !api?.subtle) throw new Error('Secure cryptography is unavailable in this browser.')

  const salt = new Uint8Array(16)
  api.getRandomValues(salt)
  const hash = await derivePinHash(pin, salt, iterations, api)
  const existing = readAppLockConfig(uid, storage)
  const resolvedBiometricDisabled = biometricDisabled !== undefined
    ? Boolean(biometricDisabled)
    : Boolean(existing?.biometricDisabled)
  const resolvedFingerprintDisabled = biometricDisabled !== undefined
    ? Boolean(biometricDisabled)
    : Boolean(existing?.fingerprintDisabled)
  const resolvedFaceLockDisabled = biometricDisabled !== undefined
    ? Boolean(biometricDisabled)
    : Boolean(existing?.faceLockDisabled)
  const resolvedCredentialId = resolvedBiometricDisabled
    ? ''
    : (credentialIdB64 || existing?.credentialIdB64 || '')
  const config = {
    version: 1,
    enabled: true,
    pinLength: String(pin).length,
    iterations,
    saltB64: bytesToBase64(salt),
    hashB64: bytesToBase64(hash),
    autoLockMs: AUTO_LOCK_OPTIONS.some((opt) => opt.value === Number(autoLockMs)) ? Number(autoLockMs) : DEFAULT_AUTO_LOCK_MS,
    biometricEnabled: Boolean(!resolvedBiometricDisabled && resolvedCredentialId && (biometricEnabled || existing?.biometricEnabled || credentialIdB64)),
    biometricDisabled: resolvedBiometricDisabled,
    fingerprintDisabled: resolvedFingerprintDisabled,
    faceLockDisabled: resolvedFaceLockDisabled,
    credentialIdB64: resolvedCredentialId,
    credentialTransports: resolvedCredentialId
      ? normalizeTransports(existing?.credentialTransports).length > 0
        ? normalizeTransports(existing?.credentialTransports)
        : ['internal']
      : [],
    rpId: rpId || (typeof window !== 'undefined' ? window.location.hostname : existing?.rpId || ''),
    failedAttempts: 0,
    lockedUntil: 0,
    updatedAt: Number(now),
    syncedToCloud: false,
  }
  writeAppLockConfig(uid, config, storage)
  return config
}

export function updateAppLockPreferences(uid, patch, storage, now = Date.now()) {
  const current = readAppLockConfig(uid, storage)
  if (!current) return null
  const next = { ...current }
  let portableChanged = false
  if (patch.enabled !== undefined) {
    next.enabled = Boolean(patch.enabled)
    portableChanged = true
  }
  if (patch.autoLockMs !== undefined && AUTO_LOCK_OPTIONS.some((opt) => opt.value === Number(patch.autoLockMs))) {
    next.autoLockMs = Number(patch.autoLockMs)
    portableChanged = true
  }
  const hasSplitPatch = patch.fingerprintDisabled !== undefined || patch.faceLockDisabled !== undefined
  if (hasSplitPatch) {
    if (patch.fingerprintDisabled !== undefined) next.fingerprintDisabled = Boolean(patch.fingerprintDisabled)
    if (patch.faceLockDisabled !== undefined) next.faceLockDisabled = Boolean(patch.faceLockDisabled)
    next.biometricDisabled = Boolean(next.fingerprintDisabled && next.faceLockDisabled)
    portableChanged = true
  } else if (patch.biometricDisabled !== undefined) {
    next.biometricDisabled = Boolean(patch.biometricDisabled)
    next.fingerprintDisabled = next.biometricDisabled
    next.faceLockDisabled = next.biometricDisabled
    portableChanged = true
  }
  if (hasSplitPatch || patch.biometricDisabled !== undefined) {
    if (next.biometricDisabled) {
      next.biometricEnabled = false
      next.credentialIdB64 = ''
      next.credentialTransports = []
    } else {
      next.biometricEnabled = Boolean(patch.credentialIdB64 || next.credentialIdB64)
    }
  }
  if (patch.credentialIdB64 !== undefined) {
    next.credentialIdB64 = next.biometricDisabled ? '' : patch.credentialIdB64
    if (!next.credentialIdB64) {
      next.biometricEnabled = false
      next.credentialTransports = []
    }
  }
  if (patch.biometricEnabled !== undefined) {
    next.biometricEnabled = Boolean(!next.biometricDisabled && patch.biometricEnabled && next.credentialIdB64)
  }
  if (patch.rpId !== undefined) next.rpId = patch.rpId
  if (portableChanged) {
    next.updatedAt = Number(now)
    next.syncedToCloud = false
  }
  writeAppLockConfig(uid, next, storage)
  return next
}

export function setAppLockEnabled(uid, enabled, storage, now = Date.now()) {
  const current = readAppLockConfig(uid, storage)
  if (!current) return null
  const next = {
    ...current,
    enabled: Boolean(enabled),
    updatedAt: Number(now),
    syncedToCloud: false,
  }
  writeAppLockConfig(uid, next, storage)
  return next
}

export function markAppLockSynced(uid, updatedAt, storage) {
  const current = readAppLockConfig(uid, storage)
  if (!current) return null
  if (updatedAt !== undefined && Number(current.updatedAt || 0) !== Number(updatedAt)) {
    return current
  }
  const next = { ...current, syncedToCloud: true }
  writeAppLockConfig(uid, next, storage)
  return next
}

export function toCloudAppLockPayload(config) {
  if (!config || !config.saltB64 || !config.hashB64) return null
  return {
    version: 1,
    enabled: Boolean(config.enabled),
    pinLength: config.pinLength === 6 ? 6 : 4,
    iterations: Number(config.iterations || DEFAULT_ITERATIONS),
    saltB64: String(config.saltB64),
    hashB64: String(config.hashB64),
    autoLockMs: AUTO_LOCK_OPTIONS.some((opt) => opt.value === Number(config.autoLockMs))
      ? Number(config.autoLockMs)
      : DEFAULT_AUTO_LOCK_MS,
    biometricDisabled: Boolean(config.biometricDisabled),
    fingerprintDisabled: Boolean(config.fingerprintDisabled),
    faceLockDisabled: Boolean(config.faceLockDisabled),
    deleted: false,
    updatedAt: Number(config.updatedAt || Date.now()),
  }
}

export function toCloudAppLockResetPayload(now = Date.now()) {
  return {
    version: 1,
    enabled: false,
    pinLength: 4,
    iterations: DEFAULT_ITERATIONS,
    saltB64: '',
    hashB64: '',
    autoLockMs: DEFAULT_AUTO_LOCK_MS,
    biometricDisabled: false,
    fingerprintDisabled: false,
    faceLockDisabled: false,
    deleted: true,
    updatedAt: Number(now),
  }
}

export function reconcileAppLockState({ local, cloud, cloudExists, fromCache = false, now = Date.now() }) {
  const hasValidCloud = Boolean(cloudExists && cloud && cloud.version === 1 && !cloud.deleted && cloud.saltB64 && cloud.hashB64)
  const isCloudDeleted = Boolean(cloudExists && cloud && cloud.deleted)

  if (isCloudDeleted) {
    const cloudTime = Number(cloud.updatedAt || 0)
    const localTime = Number(local?.updatedAt || 0)
    if (!local) return { action: 'noop', config: null }
    if (cloudTime >= localTime) return { action: 'clear-local', config: null }
    return { action: 'push-local', config: local }
  }

  if (!hasValidCloud) {
    if (!local) return { action: 'noop', config: null }
    if (fromCache) return { action: 'noop', config: local }
    if (!local.syncedToCloud) {
      const stamped = local.updatedAt ? local : { ...local, updatedAt: Number(now) }
      return { action: 'push-local', config: stamped }
    }
    return { action: 'noop', config: local }
  }

  const cloudTime = Number(cloud.updatedAt || 0)
  const localTime = Number(local?.updatedAt || 0)

  if (!local || cloudTime > localTime) {
    const hashChanged = !local || local.saltB64 !== cloud.saltB64 || local.hashB64 !== cloud.hashB64
    const hasSplitCloud = cloud.fingerprintDisabled !== undefined || cloud.faceLockDisabled !== undefined
    const fingerprintDisabled = hasSplitCloud ? Boolean(cloud.fingerprintDisabled) : Boolean(cloud.biometricDisabled)
    const faceLockDisabled = hasSplitCloud ? Boolean(cloud.faceLockDisabled) : Boolean(cloud.biometricDisabled)
    const biometricDisabled = fingerprintDisabled && faceLockDisabled
    const keepCredential = !biometricDisabled && Boolean(local?.credentialIdB64)
    const merged = {
      ...DEFAULT_LOCK_CONFIG,
      version: 1,
      enabled: Boolean(cloud.enabled),
      pinLength: cloud.pinLength === 6 ? 6 : 4,
      iterations: Number(cloud.iterations || DEFAULT_ITERATIONS),
      saltB64: String(cloud.saltB64),
      hashB64: String(cloud.hashB64),
      autoLockMs: AUTO_LOCK_OPTIONS.some((opt) => opt.value === Number(cloud.autoLockMs))
        ? Number(cloud.autoLockMs)
        : DEFAULT_AUTO_LOCK_MS,
      biometricDisabled,
      fingerprintDisabled,
      faceLockDisabled,
      biometricEnabled: keepCredential ? Boolean(local?.biometricEnabled) : false,
      credentialIdB64: keepCredential ? String(local.credentialIdB64) : '',
      credentialTransports: keepCredential ? normalizeTransports(local?.credentialTransports) : [],
      rpId: keepCredential ? String(local?.rpId || '') : '',
      failedAttempts: hashChanged ? 0 : Number(local?.failedAttempts || 0),
      lockedUntil: hashChanged ? 0 : Number(local?.lockedUntil || 0),
      updatedAt: cloudTime,
      syncedToCloud: true,
    }
    return { action: 'apply-cloud', config: merged }
  }

  if (localTime > cloudTime) {
    return { action: 'push-local', config: local }
  }

  if (!local.syncedToCloud) {
    return { action: 'mark-synced', config: { ...local, syncedToCloud: true } }
  }
  return { action: 'noop', config: local }
}

export function applyCloudAppLockUpdate(uid, snapshot, storage, now = Date.now()) {
  if (!uid) return { action: 'noop', config: null }
  const local = readAppLockConfig(uid, storage)
  const result = reconcileAppLockState({
    local,
    cloud: snapshot?.data || null,
    cloudExists: Boolean(snapshot?.exists),
    fromCache: Boolean(snapshot?.fromCache),
    now,
  })
  if (result.action === 'apply-cloud' && result.config) {
    writeAppLockConfig(uid, result.config, storage)
  } else if (result.action === 'clear-local') {
    clearAppLock(uid, storage)
  } else if (result.action === 'push-local' && result.config) {
    writeAppLockConfig(uid, result.config, storage)
  } else if (result.action === 'mark-synced' && result.config) {
    writeAppLockConfig(uid, result.config, storage)
  }
  return { ...result, prevConfig: local }
}

export function clearAppLock(uid, storage) {
  if (!uid) return
  const store = getStorage(storage)
  try {
    store?.removeItem(keyForUid(uid))
  } catch {}
}

export function getRemainingLockoutMs(uid, now = Date.now(), storage) {
  const config = readAppLockConfig(uid, storage)
  if (!config?.lockedUntil) return 0
  return Math.max(0, Number(config.lockedUntil) - now)
}

export async function verifyAppLockPin(uid, pin, { storage, cryptoApi, now = Date.now() } = {}) {
  let config = readAppLockConfig(uid, storage)
  if (!config?.hashB64) return { ok: true, skipped: true }

  const remainingMs = Math.max(0, Number(config.lockedUntil || 0) - now)
  if (remainingMs > 0) {
    return { ok: false, lockedOut: true, remainingMs, failedAttempts: config.failedAttempts || 0 }
  }

  if (!isValidPinFormat(pin, config.pinLength)) {
    return { ok: false, invalidFormat: true, remainingMs: 0, failedAttempts: config.failedAttempts || 0 }
  }

  const salt = base64ToBytes(config.saltB64)
  const expected = base64ToBytes(config.hashB64)
  const actual = await derivePinHash(pin, salt, config.iterations || DEFAULT_ITERATIONS, cryptoApi)
  const current = readAppLockConfig(uid, storage)
  if (!current || current.enabled !== config.enabled || current.hashB64 !== config.hashB64 || current.saltB64 !== config.saltB64) {
    return { ok: false, configChanged: true }
  }
  if (current.lockedUntil > now) {
    return { ok: false, lockedOut: true, remainingMs: current.lockedUntil - now, failedAttempts: current.failedAttempts }
  }
  config = current

  if (constantTimeEqual(actual, expected)) {
    if (config.failedAttempts || config.lockedUntil) {
      writeAppLockConfig(uid, { ...config, failedAttempts: 0, lockedUntil: 0 }, storage)
    }
    return { ok: true, failedAttempts: 0, remainingMs: 0 }
  }

  const failedAttempts = (config.failedAttempts || 0) + 1
  const penaltyMs = getLockoutDurationMs(failedAttempts)
  const lockedUntil = penaltyMs > 0 ? now + penaltyMs : 0
  writeAppLockConfig(uid, { ...config, failedAttempts, lockedUntil }, storage)
  return {
    ok: false,
    lockedOut: penaltyMs > 0,
    remainingMs: penaltyMs,
    failedAttempts,
  }
}

export function recordAppHidden(now = Date.now(), storage) {
  try {
    getSessionStorage(storage)?.setItem(SESSION_HIDDEN_KEY, String(now))
  } catch {}
}

export function clearAppHidden(storage) {
  try {
    getSessionStorage(storage)?.removeItem(SESSION_HIDDEN_KEY)
  } catch {}
}

export function shouldLockAfterResume(uid, now = Date.now(), localStore, sessionStore, devicePromptHiddenAt = 0) {
  const config = readAppLockConfig(uid, localStore)
  if (!config?.enabled) return false
  try {
    const raw = getSessionStorage(sessionStore)?.getItem(SESSION_HIDDEN_KEY)
    if (!raw) return false
    const hiddenAt = Number(raw)
    if (!Number.isFinite(hiddenAt) || hiddenAt <= 0) return false
    const elapsed = Math.max(0, now - hiddenAt)
    if (hiddenAt === devicePromptHiddenAt && elapsed < 4000) return false
    return elapsed >= Number(config.autoLockMs ?? DEFAULT_AUTO_LOCK_MS)
  } catch {
    return false
  }
}

export async function isPlatformBiometricAvailable() {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return false
  try {
    return Boolean(await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.())
  } catch {
    return false
  }
}

export async function registerBiometricUnlock(user, { skipAvailabilityCheck = false, signal } = {}) {
  if (!user?.uid || typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials?.create) {
    throw new Error('Biometric unlock is not supported on this device.')
  }
  if (!skipAvailabilityCheck) {
    const available = await isPlatformBiometricAvailable()
    if (!available) {
      throw new Error('No fingerprint, face unlock, or screen lock authenticator is configured on this device.')
    }
  }
  const challenge = new Uint8Array(32)
  crypto.getRandomValues(challenge)
  const userHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(user.uid)))
  const credential = await navigator.credentials.create({
    signal,
    publicKey: {
      challenge,
      rp: { name: 'WalletVibe', id: window.location.hostname },
      user: {
        id: userHash,
        name: user.email || user.uid,
        displayName: user.name || user.email || 'WalletVibe User',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'discouraged',
      },
      hints: ['client-device'],
      timeout: 60000,
      attestation: 'none',
    },
  })
  if (!credential?.rawId) throw new Error('Biometric setup was cancelled.')
  const rawTransports = typeof credential.response?.getTransports === 'function'
    ? credential.response.getTransports()
    : []
  const transports = normalizeTransports(rawTransports)
  return {
    credentialIdB64: bytesToBase64Url(new Uint8Array(credential.rawId)),
    rpId: window.location.hostname,
    transports: transports.length > 0 ? transports : ['internal'],
  }
}

export async function verifyBiometricUnlock(uid, { storage, signal } = {}) {
  const config = readAppLockConfig(uid, storage)
  if (!hasRegisteredBiometricCredential(config)) {
    return { ok: false, unavailable: true }
  }
  if (signal?.aborted) return { ok: false, cancelled: true }
  if (getRemainingLockoutMs(uid, Date.now(), storage) > 0) return { ok: false, lockedOut: true }
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials?.get) {
    return { ok: false, unavailable: true }
  }
  const challenge = new Uint8Array(32)
  crypto.getRandomValues(challenge)
  const savedTransports = normalizeTransports(config.credentialTransports)
  const transports = savedTransports.length > 0 ? savedTransports : ['internal']
  try {
    const assertion = await navigator.credentials.get({
      signal,
      publicKey: {
        challenge,
        rpId: config.rpId || window.location.hostname,
        allowCredentials: [
          { type: 'public-key', id: base64UrlToBytes(config.credentialIdB64), transports },
        ],
        userVerification: 'required',
        hints: ['client-device'],
        timeout: 60000,
      },
    })
    if (signal?.aborted) return { ok: false, cancelled: true }
    const current = readAppLockConfig(uid, storage)
    if (!hasRegisteredBiometricCredential(current) || current.credentialIdB64 !== config.credentialIdB64) {
      return { ok: false, unavailable: true }
    }
    if (getRemainingLockoutMs(uid, Date.now(), storage) > 0) return { ok: false, lockedOut: true }
    if (assertion?.rawId && bytesToBase64Url(new Uint8Array(assertion.rawId)) === config.credentialIdB64 &&
        assertion.response?.authenticatorData && assertion.response?.signature) {
      if (current.failedAttempts || current.lockedUntil) {
        writeAppLockConfig(uid, { ...current, failedAttempts: 0, lockedUntil: 0 }, storage)
      }
      return { ok: true }
    }
    return { ok: false, cancelled: true }
  } catch (err) {
    const name = err?.name || ''
    const cancelled = name === 'NotAllowedError' || name === 'AbortError'
    // Keep saved credentials on transient UnknownError (e.g., sensor busy during resume).
    const stale = name === 'InvalidStateError' || name === 'NotFoundError'
    if (stale && !signal?.aborted && readAppLockConfig(uid, storage)?.credentialIdB64 === config.credentialIdB64) {
      updateAppLockPreferences(uid, { credentialIdB64: '', biometricEnabled: false }, storage)
    }
    const transient = name === 'UnknownError'
    return { ok: false, cancelled, stale, transient, errorName: name, error: err }
  }
}
