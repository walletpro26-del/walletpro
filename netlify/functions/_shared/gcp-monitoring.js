import crypto from 'node:crypto'

export const ADMIN_EMAIL = 'walletpro26@gmail.com'
export const MONITORING_SCOPE = 'https://www.googleapis.com/auth/monitoring.read'

export const FIRESTORE_METRICS = {
  storageBytes: 'firestore.googleapis.com/storage/data_and_index_storage_bytes',
  reads: 'firestore.googleapis.com/document/read_count',
  writes: 'firestore.googleapis.com/document/write_count',
  deletes: 'firestore.googleapis.com/document/delete_count',
}

export const SPARK_QUOTAS = {
  storageMiB: 1024,
  dailyReads: 50000,
  dailyWrites: 20000,
  dailyDeletes: 20000,
}

export function base64UrlEncode(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

export function createServiceAccountJwt(serviceAccount, scope = MONITORING_SCOPE, nowSec = Math.floor(Date.now() / 1000)) {
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    throw new Error('Service account credentials are missing client_email or private_key.')
  }
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64UrlEncode(JSON.stringify({
    iss: serviceAccount.client_email,
    sub: serviceAccount.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    scope,
    iat: nowSec,
    exp: nowSec + 3600,
  }))
  const unsigned = `${header}.${payload}`
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(unsigned)
  signer.end()
  const signature = base64UrlEncode(signer.sign(serviceAccount.private_key))
  return `${unsigned}.${signature}`
}

function readPointNumericValue(point) {
  const v = point?.value
  if (!v) return null
  if (v.int64Value !== undefined) {
    const n = Number(v.int64Value)
    return Number.isFinite(n) ? n : null
  }
  if (v.doubleValue !== undefined) {
    const n = Number(v.doubleValue)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * Sums the latest gauge sample from each database time series (in bytes).
 * Returns { value: number|null, sampledAt: string|null }.
 */
export function extractLatestGaugeSum(timeSeriesList) {
  if (!Array.isArray(timeSeriesList) || !timeSeriesList.length) {
    return { value: null, sampledAt: null }
  }
  let total = 0
  let found = false
  let latestMs = -1
  let latestIso = null

  for (const series of timeSeriesList) {
    const points = Array.isArray(series?.points) ? series.points : []
    if (!points.length) continue
    let newestPoint = null
    let newestPointMs = -1
    for (const point of points) {
      const endIso = point?.interval?.endTime || point?.interval?.startTime || ''
      const ms = endIso ? Date.parse(endIso) : 0
      if (newestPoint === null || ms >= newestPointMs) {
        newestPoint = point
        newestPointMs = ms
      }
    }
    const num = readPointNumericValue(newestPoint)
    if (num !== null) {
      total += num
      found = true
      const endIso = newestPoint?.interval?.endTime || newestPoint?.interval?.startTime || null
      if (newestPointMs >= latestMs && endIso) {
        latestMs = newestPointMs
        latestIso = endIso
      }
    }
  }

  return {
    value: found ? total : null,
    sampledAt: found ? latestIso : null,
  }
}

/**
 * Sums delta metric values across all returned time series points.
 * Returns number|null (null when no points are returned).
 */
export function extractDeltaSum(timeSeriesList) {
  if (!Array.isArray(timeSeriesList) || !timeSeriesList.length) {
    return null
  }
  let total = 0
  let found = false
  for (const series of timeSeriesList) {
    const points = Array.isArray(series?.points) ? series.points : []
    for (const point of points) {
      const num = readPointNumericValue(point)
      if (num !== null) {
        total += num
        found = true
      }
    }
  }
  return found ? Math.round(total) : null
}

export function bytesToMiB(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes))) return null
  return Number((Number(bytes) / (1024 * 1024)).toFixed(2))
}

export function buildGcpUsageResponse({
  projectId,
  storageSeries = [],
  readsSeries = [],
  writesSeries = [],
  deletesSeries = [],
  nowIso = new Date().toISOString(),
}) {
  const storage = extractLatestGaugeSum(storageSeries)
  const reads = extractDeltaSum(readsSeries)
  const writes = extractDeltaSum(writesSeries)
  const deletes = extractDeltaSum(deletesSeries)

  return {
    projectId,
    storageBytes: storage.value,
    storageMiB: bytesToMiB(storage.value),
    storageSampledAt: storage.sampledAt,
    quotaMiB: SPARK_QUOTAS.storageMiB,
    dailyOps: {
      reads: reads ?? 0,
      writes: writes ?? 0,
      deletes: deletes ?? 0,
      hasData: reads !== null || writes !== null || deletes !== null,
      readQuota: SPARK_QUOTAS.dailyReads,
      writeQuota: SPARK_QUOTAS.dailyWrites,
      deleteQuota: SPARK_QUOTAS.dailyDeletes,
      windowHours: 24,
    },
    fetchedAt: nowIso,
    source: 'gcp-monitoring',
  }
}

export function isVerifiedAdmin(user) {
  return Boolean(
    user &&
    user.email_verified === true &&
    String(user.email || '').toLowerCase().trim() === ADMIN_EMAIL
  )
}
