import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  buildImportHistoryEntry,
  computeImportDateRange,
  formatImportTimestamp,
  hasRealDocIds,
  loadImportHistory,
  normalizeImportHistoryEntry,
  removeImportHistoryEntry,
  appendImportHistoryEntry,
} from '../src/utils/importHistory.js'
import { matchBankProofRecords as findMatchingBankProof } from '../src/utils/bankProofMatch.js'

function memoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('formatImportTimestamp never returns Invalid Date', () => {
  assert.equal(formatImportTimestamp(''), 'Date unavailable')
  assert.equal(formatImportTimestamp(undefined), 'Date unavailable')
  assert.equal(formatImportTimestamp('not-a-date'), 'Date unavailable')
  assert.ok(formatImportTimestamp('2026-12-28T08:50:00.000Z').includes('2026'))
})

test('importHistory stores real metadata, isolates UIDs, flags legacy fake IDs, and removes on undo', () => {
  const store = memoryStorage()
  const entry = buildImportHistoryEntry({
    mode: 'bank',
    items: [
      { date: '2026-06-01', bank: 'HDFC', amount: 100 },
      { date: '2026-11-30', bank: 'HDFC', amount: 250 },
    ],
    docIds: ['fsDocReal123'],
    fileName: 'hdfc_stmt.xlsx',
    now: '2026-12-28T08:55:00.000Z',
  })

  assert.equal(entry.count, 2)
  assert.equal(entry.bankName, 'HDFC')
  assert.equal(entry.fileName, 'hdfc_stmt.xlsx')
  assert.equal(entry.canUndo, true)
  assert.ok(entry.dateRange.includes('2026'))

  appendImportHistoryEntry(entry, 'alice', store)
  assert.equal(loadImportHistory('alice', store).length, 1)
  assert.equal(loadImportHistory('bob', store).length, 0)

  const legacy = normalizeImportHistoryEntry({
    batchId: 'batch_lend_1798000000000',
    mode: 'lending',
    count: 1,
    date: '2026-12-20T10:00:00.000Z',
    docIds: ['batch_lend_1798000000000'],
  })
  assert.equal(legacy.canUndo, false)
  assert.equal(hasRealDocIds(legacy), false)
  assert.ok(formatImportTimestamp(legacy.importedAt).includes('2026'))

  removeImportHistoryEntry(entry.batchId, 'alice', store)
  assert.equal(loadImportHistory('alice', store).length, 0)
  assert.ok(computeImportDateRange([{ date: '2026-12-01' }]).includes('2026'))
})

test('findMatchingBankProof matches online/UPI expenses even with abbreviated gateway narration', () => {
  const bankRows = [
    {
      id: 'b1',
      bank: 'HDFC',
      date: '2026-12-20T05:30:00.000Z',
      description: 'UPI/619536337209/RAZORPAY',
      debit: 799,
      credit: 0,
      balance: 20000,
    },
    {
      id: 'b2',
      bank: 'HDFC',
      date: '2026-12-20T05:30:00.000Z',
      description: 'NEFT/REFUND',
      debit: 0,
      credit: 799,
      balance: 20799,
    },
  ]

  const onlineExpense = {
    id: 'e1',
    date: '2026-12-20T05:30:00.000Z',
    amount: 799,
    category: 'Bills',
    details: 'Internet plan',
    paymentMode: 'Online/UPI',
  }
  const matches = findMatchingBankProof(onlineExpense, bankRows)
  assert.equal(matches.length, 1)
  assert.equal(matches[0].bankTransaction.id, 'b1')
  assert.ok(matches[0].confidence > 85)

  const cashExpense = { ...onlineExpense, paymentMode: 'Cash' }
  assert.equal(findMatchingBankProof(cashExpense, bankRows).length, 0)
})

test('CsvImportModal and batch APIs wire real docIds, delete handlers, and cohesive UI classes', () => {
  const modal = fs.readFileSync('src/components/CsvImportModal.jsx', 'utf8')
  const bankModal = fs.readFileSync('src/components/BankSearchModal.jsx', 'utf8')
  const expApi = fs.readFileSync('src/api/expenses.js', 'utf8')
  const lendApi = fs.readFileSync('src/api/lending.js', 'utf8')
  const bankApi = fs.readFileSync('src/api/bankTransactions.js', 'utf8')
  const css = fs.readFileSync('src/styles.css', 'utf8')

  assert.match(modal, /deleteExpense/)
  assert.match(modal, /deleteLending/)
  assert.match(modal, /deleteBankTransaction/)
  assert.match(modal, /getAllExpenses/)
  assert.match(modal, /getAllLending/)
  assert.doesNotMatch(modal, /batch_exp_\$\{Date\.now/)
  assert.doesNotMatch(modal, /batch_lend_\$\{Date\.now/)
  assert.doesNotMatch(modal, /batch_bank_\$\{Date\.now/)
  assert.match(modal, /import-mode-tabs/)
  assert.match(modal, /import-success-card/)
  assert.match(modal, /import-history-row/)
  assert.match(modal, /import-dialog-footer/)
  assert.match(modal, /Online\/UPI expenses/i)

  assert.match(bankModal, /saveBankTransactionsBatch/)
  assert.match(bankModal, /appendImportHistoryEntry/)
  assert.match(expApi, /return \{ success: true, docCount, docIds \}/)
  assert.match(lendApi, /return \{ success: true, docCount, docIds \}/)
  assert.match(bankApi, /return \{ success: true, docCount, docIds, records \}/)
  assert.match(css, /\.import-success-card\s*\{/)
  assert.match(css, /\.import-history-row\s*\{/)
  assert.match(css, /\.import-dialog-footer\s*\{/)
})
