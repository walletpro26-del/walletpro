import { handleOptions, corsHeaders } from './_shared/cors.js'
import { verifyAuthToken } from './_shared/firebase-admin.js'
import {
  FIRESTORE_METRICS,
  MONITORING_SCOPE,
  buildGcpUsageResponse,
  createServiceAccountJwt,
  isVerifiedAdmin,
} from './_shared/gcp-monitoring.js'

const RESPONSE_CACHE_TTL_MS = 60 * 1000
const STORAGE_LOOKBACK_MS = 48 * 60 * 60 * 1000
const OPS_LOOKBACK_MS = 24 * 60 * 60 * 1000

let cachedToken = null // { token: string, expiresAtMs: number }
let cachedUsage = null // { data: object, fetchedAtMs: number }

function json(statusCode, body) {
  return {
    statusCode,
    headers: { ...corsHeaders, 'Cache-Control': 'private, no-store' },
    body: JSON.stringify(body),
  }
}

function loadServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed?.client_email || !parsed?.private_key) return null
    return parsed
  } catch {
    return null
  }
}

async function getMonitoringAccessToken(serviceAccount) {
  const nowMs = Date.now()
  if (cachedToken && cachedToken.expiresAtMs - 60_000 > nowMs) {
    return cachedToken.token
  }
  const assertion = createServiceAccountJwt(serviceAccount, MONITORING_SCOPE, Math.floor(nowMs / 1000))
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    const errText = await res.text()
    const err = new Error(`Google OAuth failed (${res.status})`)
    err.status = res.status
    err.detail = errText.slice(0, 240)
    throw err
  }
  const data = await res.json()
  cachedToken = {
    token: data.access_token,
    expiresAtMs: nowMs + Number(data.expires_in || 3600) * 1000,
  }
  return cachedToken.token
}

async function fetchTimeSeries({ projectId, accessToken, metricType, startIso, endIso, aggregateSum = false }) {
  const params = new URLSearchParams({
    filter: `metric.type="${metricType}"`,
    'interval.startTime': startIso,
    'interval.endTime': endIso,
    pageSize: '100',
  })
  if (aggregateSum) {
    params.set('aggregation.alignmentPeriod', '86400s')
    params.set('aggregation.perSeriesAligner', 'ALIGN_SUM')
    params.set('aggregation.crossSeriesReducer', 'REDUCE_SUM')
  }
  const url = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries?${params.toString()}`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    const errText = await res.text()
    const err = new Error(`Cloud Monitoring query failed (${res.status})`)
    err.status = res.status
    err.detail = errText.slice(0, 300)
    throw err
  }
  const data = await res.json()
  return Array.isArray(data?.timeSeries) ? data.timeSeries : []
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return handleOptions()
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method Not Allowed' })
  }

  let user
  try {
    user = await verifyAuthToken(event)
  } catch (err) {
    return json(401, { error: 'Authentication required.' })
  }

  if (!isVerifiedAdmin(user)) {
    return json(403, { error: 'Administrator access required.' })
  }

  const forceRefresh = event.queryStringParameters?.force === '1'
  const nowMs = Date.now()
  if (!forceRefresh && cachedUsage && nowMs - cachedUsage.fetchedAtMs < RESPONSE_CACHE_TTL_MS) {
    return json(200, { ...cachedUsage.data, cached: true })
  }

  const serviceAccount = loadServiceAccount()
  if (!serviceAccount) {
    return json(503, {
      code: 'MISSING_SERVICE_ACCOUNT',
      error: 'FIREBASE_SERVICE_ACCOUNT is not configured in Netlify environment variables.',
    })
  }

  const projectId = process.env.VITE_FIREBASE_PROJECT_ID || serviceAccount.project_id || 'walletpro-aa1f3'

  try {
    const accessToken = await getMonitoringAccessToken(serviceAccount)
    const endIso = new Date(nowMs).toISOString()
    const storageStartIso = new Date(nowMs - STORAGE_LOOKBACK_MS).toISOString()
    const opsStartIso = new Date(nowMs - OPS_LOOKBACK_MS).toISOString()

    const [storage, reads, writes, deletes] = await Promise.allSettled([
      fetchTimeSeries({ projectId, accessToken, metricType: FIRESTORE_METRICS.storageBytes, startIso: storageStartIso, endIso }),
      fetchTimeSeries({ projectId, accessToken, metricType: FIRESTORE_METRICS.reads, startIso: opsStartIso, endIso, aggregateSum: true }),
      fetchTimeSeries({ projectId, accessToken, metricType: FIRESTORE_METRICS.writes, startIso: opsStartIso, endIso, aggregateSum: true }),
      fetchTimeSeries({ projectId, accessToken, metricType: FIRESTORE_METRICS.deletes, startIso: opsStartIso, endIso, aggregateSum: true }),
    ])
    if (storage.status === 'rejected') throw storage.reason

    const payload = buildGcpUsageResponse({
      projectId,
      storageSeries: storage.value,
      readsSeries: reads.value,
      writesSeries: writes.value,
      deletesSeries: deletes.value,
      nowIso: endIso,
    })

    cachedUsage = { data: payload, fetchedAtMs: nowMs }
    return json(200, { ...payload, cached: false })
  } catch (err) {
    console.error('[firestore-usage] Error:', err?.message, err?.detail || '')
    if (err?.status === 403) {
      return json(403, {
        code: 'MISSING_IAM_ROLE',
        error: 'Service account needs the Monitoring Viewer role (roles/monitoring.viewer) and Cloud Monitoring API enabled in Google Cloud.',
      })
    }
    return json(502, {
      code: 'MONITORING_FETCH_FAILED',
      error: 'Could not read Firestore metrics from Google Cloud Monitoring right now.',
    })
  }
}
