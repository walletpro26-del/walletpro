import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  MAX_EDIT_HISTORY_ENTRIES,
  computeTransactionDiff,
  extractHistoryMeta,
  initTransactionHistory,
  appendTransactionHistory,
  formatTimelineTimestamp,
} from '../src/utils/transactionHistory.js'

test('initTransactionHistory sets createdAt === updatedAt, editCount 0, and 1 created event', () => {
  const ts = '2026-12-27T09:15:00.000Z'
  const meta = initTransactionHistory({ at: ts, by: 'user@example.com', source: 'app' })

  assert.equal(meta.createdAt, ts)
  assert.equal(meta.updatedAt, ts)
  assert.equal(meta.editCount, 0)
  assert.equal(meta.editHistory.length, 1)
  assert.deepEqual(meta.editHistory[0], {
    rev: 0,
    at: ts,
    action: 'created',
    by: 'user@example.com',
    source: 'app',
    changes: [],
  })
})

test('appendTransactionHistory logs exact multi-field expense diffs with human labels', () => {
  const createdAt = '2026-12-20T06:00:00.000Z'
  const base = {
    date: '2026-12-20',
    amount: 500,
    category: 'Food',
    forWhom: 'Aaliya|||Hamid',
    paymentMode: 'Cash',
    details: 'Lunch',
    remarks: '',
    fileName: '',
    ...initTransactionHistory({ at: createdAt, by: 'a@example.com' }),
  }

  const next = {
    date: '2026-12-21',
    amount: '650.50',
    category: 'Groceries',
    forWhom: 'Aaliya|||Fatimah',
    paymentMode: 'Online/UPI',
    details: 'Weekly groceries',
    remarks: 'Paid via UPI',
    fileName: 'receipt.jpg',
  }

  const updatedAt = '2026-12-22T12:30:00.000Z'
  const res = appendTransactionHistory('expense', base, next, {
    at: updatedAt,
    by: 'b@example.com',
    source: 'app',
  })

  assert.equal(res.createdAt, createdAt)
  assert.equal(res.updatedAt, updatedAt)
  assert.equal(res.editCount, 1)
  assert.equal(res.editHistory.length, 2)
  assert.equal(res.editHistory[1].rev, 1)
  assert.equal(res.editHistory[1].action, 'updated')
  assert.equal(res.editHistory[1].by, 'b@example.com')

  const byField = Object.fromEntries(res.changes.map((c) => [c.field, c]))
  assert.ok(byField.date)
  assert.equal(byField.amount.from, '₹500')
  assert.equal(byField.amount.to, '₹650.5')
  assert.equal(byField.category.from, 'Food')
  assert.equal(byField.category.to, 'Groceries')
  assert.equal(byField.forWhom.from, 'Aaliya, Hamid')
  assert.equal(byField.forWhom.to, 'Aaliya, Fatimah')
  assert.equal(byField.paymentMode.to, 'Online/UPI')
  assert.equal(byField.details.to, 'Weekly groceries')
  assert.equal(byField.remarks.from, '—')
  assert.equal(byField.remarks.to, 'Paid via UPI')
  assert.equal(byField.fileName.from, 'None')
  assert.equal(byField.fileName.to, 'receipt.jpg')
})

test('appendTransactionHistory skips no-op saves including normalized money, reordered recipients, and date-only vs ISO same day', () => {
  const prev = {
    date: '2026-12-27T05:30:00.000Z',
    amount: 500,
    category: 'Food',
    forWhom: 'Aaliya|||Hamid',
    paymentMode: 'Online/UPI',
    details: 'Groceries',
    remarks: 'Note',
    fileName: 'bill.pdf',
    ...initTransactionHistory({ at: '2026-12-27T05:30:00.000Z', by: 'a@example.com' }),
  }

  const res = appendTransactionHistory('expense', prev, {
    date: '2026-12-27',
    amount: '500.00',
    category: 'Food',
    forWhom: 'Hamid, Aaliya',
    paymentMode: 'Online/UPI',
    details: 'Groceries',
    remarks: ' Note ',
    fileName: '',
    existingFileName: 'bill.pdf',
  }, { at: '2026-12-28T08:00:00.000Z', by: 'a@example.com' })

  assert.equal(res.changes.length, 0)
  assert.equal(res.editCount, 0)
  assert.equal(res.editHistory.length, 1)
  assert.equal(res.updatedAt, '2026-12-27T05:30:00.000Z')
})

test('appendTransactionHistory handles lending full edits and partial contact_sync patches', () => {
  const base = {
    date: '2026-12-10T04:00:00.000Z',
    amount: 2000,
    type: 'Lend',
    person: 'Imran',
    mobileNo: '',
    email: '',
    status: 'Pending',
    remarks: '',
    fileName: '',
    ...initTransactionHistory({ at: '2026-12-10T04:00:00.000Z', by: 'owner@example.com' }),
  }

  const syncRes = appendTransactionHistory('lending', base, {
    mobileNo: '9876543210',
    email: 'imran@example.com',
  }, {
    at: '2026-12-11T10:00:00.000Z',
    by: 'owner@example.com',
    source: 'contact_sync',
  })

  assert.equal(syncRes.editCount, 1)
  assert.equal(syncRes.editHistory[1].rev, 1)
  assert.equal(syncRes.editHistory[1].source, 'contact_sync')
  assert.deepEqual(
    syncRes.changes.map((c) => c.field),
    ['mobileNo', 'email']
  )

  const editRes = appendTransactionHistory('lending', { ...base, ...syncRes, mobileNo: '9876543210', email: 'imran@example.com' }, {
    date: '2026-12-10',
    amount: 2500,
    type: 'They Return',
    person: 'Imran Khan',
    status: 'Settled',
    remarks: 'Cleared',
    mobileNo: '9876543210',
    email: 'imran@example.com',
  }, { at: '2026-12-12T10:00:00.000Z', by: 'owner@example.com', source: 'app' })

  assert.equal(editRes.editCount, 2)
  assert.equal(editRes.editHistory[2].rev, 2)
  assert.deepEqual(
    editRes.changes.map((c) => c.field),
    ['amount', 'type', 'person', 'status', 'remarks']
  )
})

test('computeTransactionDiff tracks bank record changes including merge updates', () => {
  const prev = {
    date: '2026-12-01T10:00:00.000Z',
    bank: 'HDFC Bank',
    description: 'UPI/Swiggy',
    debit: 420,
    credit: 0,
    balance: 15000,
  }
  const mergeChanges = computeTransactionDiff('bank', prev, { bank: 'HDFC' })
  assert.deepEqual(mergeChanges, [
    { field: 'bank', label: 'Bank', from: 'HDFC Bank', to: 'HDFC' },
  ])

  const fullChanges = computeTransactionDiff('bank', prev, {
    bank: 'HDFC',
    description: 'UPI/Swiggy Order',
    debit: 450,
    credit: 0,
    balance: 14970,
  })
  assert.deepEqual(fullChanges.map((c) => c.field), ['bank', 'description', 'debit', 'balance'])
})

test('appendTransactionHistory backfills legacy baseline created event on first edit', () => {
  const legacy = {
    date: '2025-05-01T08:00:00.000Z',
    amount: 120,
    category: 'Tea',
    forWhom: 'Self',
    paymentMode: 'Cash',
  }
  const res = appendTransactionHistory('expense', legacy, {
    remarks: 'With colleague',
  }, { at: '2026-12-28T06:00:00.000Z', by: 'editor@example.com' })

  assert.equal(res.createdAt, '2025-05-01T08:00:00.000Z')
  assert.equal(res.editCount, 1)
  assert.equal(res.editHistory.length, 2)
  assert.equal(res.editHistory[0].action, 'created')
  assert.equal(res.editHistory[0].source, 'legacy')
  assert.equal(res.editHistory[0].at, '2025-05-01T08:00:00.000Z')
  assert.equal(res.editHistory[1].rev, 1)
  assert.equal(res.editHistory[1].action, 'updated')
})

test('appendTransactionHistory caps editHistory at MAX_EDIT_HISTORY_ENTRIES while preserving createdAt and editCount', () => {
  const createdAt = '2026-01-01T00:00:00.000Z'
  let record = {
    date: '2026-01-01',
    amount: 100,
    remarks: 'v0',
    ...initTransactionHistory({ at: createdAt, by: 'owner@example.com' }),
  }

  for (let i = 1; i <= MAX_EDIT_HISTORY_ENTRIES + 12; i++) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()
    const res = appendTransactionHistory('expense', record, { remarks: `v${i}` }, { at, by: 'owner@example.com' })
    record = { ...record, remarks: `v${i}`, ...res }
  }

  assert.equal(record.createdAt, createdAt)
  assert.equal(record.editCount, MAX_EDIT_HISTORY_ENTRIES + 12)
  assert.equal(record.editHistory.length, MAX_EDIT_HISTORY_ENTRIES)
  const meta = extractHistoryMeta(record)
  assert.equal(meta.editCount, MAX_EDIT_HISTORY_ENTRIES + 12)
  assert.equal(meta.archivedCount, 12)
  assert.equal(meta.editHistory[0].rev, 13)
  assert.equal(meta.editHistory[meta.editHistory.length - 1].rev, MAX_EDIT_HISTORY_ENTRIES + 12)
  assert.equal(record.editHistory[record.editHistory.length - 1].changes[0].to, `v${MAX_EDIT_HISTORY_ENTRIES + 12}`)
  assert.ok(formatTimelineTimestamp(createdAt).includes('2026'))
})

test('extractHistoryMeta backfills sequential rev numbers for legacy entries without rev', () => {
  const meta = extractHistoryMeta({
    createdAt: '2026-01-01T00:00:00.000Z',
    editCount: 2,
    editHistory: [
      { at: '2026-01-01T00:00:00.000Z', action: 'created', source: 'legacy', changes: [] },
      { at: '2026-01-02T00:00:00.000Z', action: 'updated', source: 'app', changes: [{ field: 'amount', label: 'Amount', from: '₹100', to: '₹200' }] },
      { at: '2026-01-03T00:00:00.000Z', action: 'updated', source: 'app', changes: [{ field: 'remarks', label: 'Remarks', from: '—', to: 'Checked' }] },
    ],
  })
  assert.deepEqual(meta.editHistory.map((e) => e.rev), [0, 1, 2])
  assert.equal(meta.archivedCount, 0)
})

test('transaction history is wired across APIs, App handlers, merge modals, and TransactionModal UI', () => {
  const expensesApi = fs.readFileSync('src/api/expenses.js', 'utf8')
  const lendingApi = fs.readFileSync('src/api/lending.js', 'utf8')
  const bankApi = fs.readFileSync('src/api/bankTransactions.js', 'utf8')
  const appJsx = fs.readFileSync('src/App.jsx', 'utf8')
  const modalJsx = fs.readFileSync('src/components/TransactionModal.jsx', 'utf8')
  const mergeJsx = fs.readFileSync('src/components/PersonMergeModal.jsx', 'utf8')
  const bankSearchJsx = fs.readFileSync('src/components/BankSearchModal.jsx', 'utf8')
  const css = fs.readFileSync('src/styles.css', 'utf8')

  assert.match(expensesApi, /initTransactionHistory/)
  assert.match(expensesApi, /appendTransactionHistory/)
  assert.match(expensesApi, /extractHistoryMeta/)
  assert.match(lendingApi, /initTransactionHistory/)
  assert.match(lendingApi, /appendTransactionHistory/)
  assert.match(lendingApi, /source:\s*'contact_sync'/)
  assert.match(lendingApi, /isLend:\s*true,\s*\r?\n\s*sheet:\s*'lending'/)
  assert.match(bankApi, /extractHistoryMeta/)
  assert.equal((appJsx.match(/initTransactionHistory/g) || []).length >= 2, true)
  assert.equal((appJsx.match(/appendTransactionHistory/g) || []).length >= 2, true)
  assert.match(mergeJsx, /source:\s*'merge'/)
  assert.match(bankSearchJsx, /source:\s*'merge'/)

  assert.match(modalJsx, /txn-timeline/)
  assert.match(modalJsx, /txn-tl-rev/)
  assert.match(modalJsx, /Update #/)
  assert.match(modalJsx, /txn-tl-diff/)
  assert.match(modalJsx, /txn-updated-summary/)
  assert.match(modalJsx, /showFullTimeline/)
  assert.match(modalJsx, /setShowFullTimeline\(false\)/)
  assert.match(modalJsx, /Contact synced/)
  assert.match(modalJsx, /Merged/)
  assert.match(css, /\.txn-timeline\s*\{/)
  assert.match(css, /\.txn-tl-dot\s*\{/)
  assert.match(css, /\.txn-tl-rev\s*\{/)
  assert.match(css, /\.txn-tl-diff\s*\{/)
})
