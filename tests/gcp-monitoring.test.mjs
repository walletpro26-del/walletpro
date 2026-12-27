import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildGcpUsageResponse,
  bytesToMiB,
  extractDeltaSum,
  extractLatestGaugeSum,
  isVerifiedAdmin,
} from '../netlify/functions/_shared/gcp-monitoring.js'

test('isVerifiedAdmin allows only verified admin email', () => {
  assert.equal(isVerifiedAdmin({ email: 'walletpro26@gmail.com', email_verified: true }), true)
  assert.equal(isVerifiedAdmin({ email: 'WALLETPRO26@gmail.com', email_verified: true }), true)
  assert.equal(isVerifiedAdmin({ email: 'walletpro26@gmail.com', email_verified: false }), false)
  assert.equal(isVerifiedAdmin({ email: 'user@example.com', email_verified: true }), false)
  assert.equal(isVerifiedAdmin(null), false)
})

test('extractLatestGaugeSum picks newest point per database and sums across databases', () => {
  const result = extractLatestGaugeSum([
    {
      points: [
        { interval: { endTime: '2026-12-27T04:00:00Z' }, value: { int64Value: '10485760' } },
        { interval: { endTime: '2026-12-27T08:00:00Z' }, value: { int64Value: '16777216' } },
      ],
    },
    {
      points: [
        { interval: { endTime: '2026-12-27T07:30:00Z' }, value: { int64Value: '1048576' } },
      ],
    },
  ])
  assert.equal(result.value, 17825792)
  assert.equal(result.sampledAt, '2026-12-27T08:00:00Z')
  assert.equal(bytesToMiB(result.value), 17)
})

test('extractDeltaSum handles missing, string int64, and double values', () => {
  assert.equal(extractDeltaSum([]), null)
  assert.equal(
    extractDeltaSum([
      { points: [{ value: { int64Value: '1200' } }, { value: { int64Value: '300' } }] },
      { points: [{ value: { doubleValue: 49.6 } }] },
    ]),
    1550
  )
})

test('buildGcpUsageResponse returns MiB, quotas, and empty-safe dailyOps', () => {
  const payload = buildGcpUsageResponse({
    projectId: 'walletpro-aa1f3',
    storageSeries: [{
      points: [{ interval: { endTime: '2026-12-27T08:15:00Z' }, value: { int64Value: String(17.5 * 1024 * 1024) } }],
    }],
    readsSeries: [{ points: [{ value: { int64Value: '420' } }] }],
    writesSeries: [{ points: [{ value: { int64Value: '85' } }] }],
    deletesSeries: [],
    nowIso: '2026-12-27T09:00:00Z',
  })

  assert.equal(payload.projectId, 'walletpro-aa1f3')
  assert.equal(payload.storageMiB, 17.5)
  assert.equal(payload.storageSampledAt, '2026-12-27T08:15:00Z')
  assert.equal(payload.quotaMiB, 1024)
  assert.deepEqual(payload.dailyOps, {
    reads: 420,
    writes: 85,
    deletes: 0,
    hasData: true,
    readQuota: 50000,
    writeQuota: 20000,
    deleteQuota: 20000,
    windowHours: 24,
  })
  assert.equal(payload.source, 'gcp-monitoring')
})
