const LOCK_KEY_PREFIX = 'wv_app_lock_'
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
  credentialIdB64: '',
  rpId: '',
  failedAttempts: 0,
  lockedUntil: 0,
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
    return { ...DEFAULT_LOCK_CONFIG, ...parsed }
  } catch {
    return null
  }
}

function writeAppLockConfig(uid, config, storage) {
  if (!uid) return
  const store = getStorage(storage)
  if (!store) return
  store.setItem(keyForUid(uid), JSON.stringify(config))
}

export function isAppLockEnabled(uid, storage) {
  return Boolean(readAppLockConfig(uid, storage)?.enabled)
}

export async function setupAppLockPin({
  uid,
  pin,
  autoLockMs = DEFAULT_AUTO_LOCK_MS,
  biometricEnabled = false,
  credentialIdB64 = '',
  rpId = '',
  storage,
  cryptoApi,
  iterations = DEFAULT_ITERATIONS,
}) {
  if (!uid) throw new Error('Sign in before enabling App Lock.')
  if (!isValidPinFormat(pin)) throw new Error('Choose a 4-digit or 6-digit numeric PIN.')
  const api = getCrypto(cryptoApi)
  if (!api?.getRandomValues || !api?.subtle) throw new Error('Secure cryptography is unavailable in this browser.')

  const salt = new Uint8Array(16)
  api.getRandomValues(salt)
  const hash = await derivePinHash(pin, salt, iterations, api)
  const existing = readAppLockConfig(uid, storage)
  const config = {
    version: 1,
    enabled: true,
    pinLength: String(pin).length,
    iterations,
    saltB64: bytesToBase64(salt),
    hashB64: bytesToBase64(hash),
    autoLockMs: AUTO_LOCK_OPTIONS.some((opt) => opt.value === Number(autoLockMs)) ? Number(autoLockMs) : DEFAULT_AUTO_LOCK_MS,
    biometricEnabled: Boolean(biometricEnabled && (credentialIdB64 || existing?.credentialIdB64)),
    credentialIdB64: credentialIdB64 || (biometricEnabled ? existing?.credentialIdB64 || '' : ''),
    rpId: rpId || (typeof window !== 'undefined' ? window.location.hostname : existing?.rpId || ''),
    failedAttempts: 0,
    lockedUntil: 0,
  }
  writeAppLockConfig(uid, config, storage)
  return config
}

export function updateAppLockPreferences(uid, patch, storage) {
  const current = readAppLockConfig(uid, storage)
  if (!current) return null
  const next = { ...current }
  if (patch.enabled !== undefined) {
    next.enabled = Boolean(patch.enabled)
  }
  if (patch.autoLockMs !== undefined && AUTO_LOCK_OPTIONS.some((opt) => opt.value === Number(patch.autoLockMs))) {
    next.autoLockMs = Number(patch.autoLockMs)
  }
  if (patch.biometricEnabled !== undefined) {
    next.biometricEnabled = Boolean(patch.biometricEnabled && (patch.credentialIdB64 || next.credentialIdB64))
  }
  if (patch.credentialIdB64 !== undefined) {
    next.credentialIdB64 = patch.credentialIdB64
    if (!patch.credentialIdB64) next.biometricEnabled = false
  }
  if (patch.rpId !== undefined) next.rpId = patch.rpId
  writeAppLockConfig(uid, next, storage)
  return next
}

export function setAppLockEnabled(uid, enabled, storage) {
  const current = readAppLockConfig(uid, storage)
  if (!current) return null
  const next = { ...current, enabled: Boolean(enabled) }
  writeAppLockConfig(uid, next, storage)
  return next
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
  const config = readAppLockConfig(uid, storage)
  if (!config?.enabled) return { ok: true, skipped: true }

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

export function shouldLockAfterResume(uid, now = Date.now(), localStore, sessionStore) {
  const config = readAppLockConfig(uid, localStore)
  if (!config?.enabled) return false
  try {
    const raw = getSessionStorage(sessionStore)?.getItem(SESSION_HIDDEN_KEY)
    if (!raw) return false
    const hiddenAt = Number(raw)
    if (!Number.isFinite(hiddenAt) || hiddenAt <= 0) return false
    const elapsed = Math.max(0, now - hiddenAt)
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

export async function registerBiometricUnlock(user) {
  if (!user?.uid || typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials?.create) {
    throw new Error('Biometric unlock is not supported on this device.')
  }
  const available = await isPlatformBiometricAvailable()
  if (!available) {
    throw new Error('No fingerprint, face unlock, or screen lock authenticator is configured on this device.')
  }
  const challenge = new Uint8Array(32)
  crypto.getRandomValues(challenge)
  const userHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(user.uid)))
  const credential = await navigator.credentials.create({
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
        residentKey: 'preferred',
      },
      timeout: 60000,
      attestation: 'none',
    },
  })
  if (!credential?.rawId) throw new Error('Biometric setup was cancelled.')
  return {
    credentialIdB64: bytesToBase64Url(new Uint8Array(credential.rawId)),
    rpId: window.location.hostname,
  }
}

export async function verifyBiometricUnlock(uid) {
  const config = readAppLockConfig(uid)
  if (!config?.biometricEnabled || !config.credentialIdB64) {
    return { ok: false, unavailable: true }
  }
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials?.get) {
    return { ok: false, unavailable: true }
  }
  if (config.rpId && window.location.hostname !== config.rpId) {
    return { ok: false, unavailable: true }
  }
  const challenge = new Uint8Array(32)
  crypto.getRandomValues(challenge)
  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: config.rpId || window.location.hostname,
        allowCredentials: [
          { type: 'public-key', id: base64UrlToBytes(config.credentialIdB64) },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    })
    if (assertion?.response?.authenticatorData && assertion?.response?.signature) {
      if (config.failedAttempts || config.lockedUntil) {
        writeAppLockConfig(uid, { ...config, failedAttempts: 0, lockedUntil: 0 })
      }
      return { ok: true }
    }
    return { ok: false, cancelled: true }
  } catch (err) {
    return { ok: false, cancelled: err?.name === 'NotAllowedError' || err?.name === 'AbortError', error: err }
  }
}
