import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildExpenseOverview,
  buildLendingOverview,
  buildExpenseStatDetail,
  buildLendingStatDetail,
  buildBankStatDetail,
  formatCompactINR,
  safeAmount,
} from '../src/utils/overviewStats.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('formatCompactINR and safeAmount handle Indian magnitudes and bad inputs', () => {
  assert.equal(formatCompactINR(0), '₹0')
  assert.equal(formatCompactINR(420), '₹420')
  assert.equal(formatCompactINR(1250), '₹1.3k')
  assert.equal(formatCompactINR(18640), '₹19k')
  assert.equal(formatCompactINR(125000), '₹1.3L')
  assert.equal(formatCompactINR(-2500), '−₹2.5k')
  assert.equal(safeAmount('1,250.50'), 1250.5)
  assert.equal(safeAmount('N/A'), 0)
  assert.equal(safeAmount('-'), 0)
  assert.equal(safeAmount(null), 0)
  assert.equal(safeAmount(Infinity), 0)
})

test('buildExpenseOverview aggregates last 6 months and top categories', () => {
  const now = new Date(2026, 11, 24)
  const expenses = [
    { date: '2026-12-10', category: 'Food', amount: 1200 },
    { date: '2026-12-05', category: 'Fuel', amount: 800 },
    { date: '2026-11-15', category: 'Food', amount: 3000 },
    { date: 'not-a-date', category: 'Other', amount: 500 },
  ]
  const out = buildExpenseOverview(expenses, now)
  assert.equal(out.months.length, 6)
  assert.equal(out.months[5].label, 'Dec')
  assert.equal(out.months[5].total, 2000)
  assert.equal(out.months[4].label, 'Nov')
  assert.equal(out.months[4].total, 3000)
  assert.equal(out.avgMonthly, 2500)
  assert.equal(out.scope, 'This month')
  assert.equal(out.categories[0].name, 'Food')
  assert.equal(out.categories[0].pct, 60)
  assert.equal(out.categories[0].count, 1)
  assert.equal(out.categories[1].name, 'Fuel')
  assert.equal(out.categories[1].pct, 40)
})

test('buildLendingOverview matches lending balance math and tracks 6-month flow', () => {
  const now = new Date(2026, 11, 24)
  const records = [
    { date: '2026-12-12', person: 'Hamid', type: 'Lend', amount: 5000 },
    { date: '2026-12-18', person: 'Hamid', type: 'They Return', amount: 2000 },
    { date: '2026-12-10', person: 'Bilal', type: 'Borrow', amount: 1500 },
    { date: '2026-11-05', person: 'Sara', type: 'Lend', amount: 1000 },
    { date: '2026-11-20', person: 'Sara', type: 'Forgive', amount: 1000 },
  ]
  const out = buildLendingOverview(records, now)
  assert.equal(out.receivable, 3000)
  assert.equal(out.payable, 1500)
  assert.equal(out.net, 1500)
  assert.equal(out.openPeopleCount, 2)
  assert.equal(out.people[0].name, 'Hamid')
  assert.equal(out.people[0].net, 3000)
  assert.equal(out.people[1].name, 'Bilal')
  assert.equal(out.people[1].net, -1500)
  assert.equal(out.months[5].outTotal, 5000)
  assert.equal(out.months[5].inTotal, 3500)
})

test('buildExpenseStatDetail handles month, today, total, and multi-recipient category views', () => {
  const now = new Date(2026, 11, 24)
  const expenses = [
    { id: '1', date: '2026-12-24', category: 'Food', forWhom: 'Home|||Gulfam', details: 'Dinner', amount: 600 },
    { id: '2', date: '2026-12-10', category: 'Food', forWhom: 'Self', details: 'Lunch', amount: 400 },
    { id: '3', date: '2026-11-12', category: 'Fuel', forWhom: 'Self', details: 'Petrol', amount: 1500 },
    { id: '4', date: 'invalid-date', category: 'Misc', forWhom: '', details: 'Legacy', amount: 'N/A' },
  ]

  const today = buildExpenseStatDetail('today', expenses, { now })
  assert.equal(today.heroValue, '₹600')
  assert.equal(today.totalRows, 1)
  assert.match(today.rows[0].subtitle, /Home, Gulfam/)

  const month = buildExpenseStatDetail('month', expenses, { now, monthKey: '2026-12', monthLabel: 'Dec 2026' })
  assert.equal(month.heroValue, '₹1,000')
  assert.equal(month.totalRows, 2)
  assert.equal(month.metrics.find((m) => m.label === 'Largest')?.value, '₹600')

  const total = buildExpenseStatDetail('total', expenses, { now })
  assert.equal(total.heroValue, '₹2,500')
  assert.match(total.subtitle, /2 months/)

  const cat = buildExpenseStatDetail('category', expenses, {
    now,
    category: 'Food',
    monthKey: '2026-12',
    scopeTotal: 1000,
  })
  assert.equal(cat.heroValue, '₹1,000')
  assert.equal(cat.metrics.find((m) => m.label === 'Share')?.value, '100%')
  assert.equal(cat.breakdown.length, 2)
})

test('buildLendingStatDetail provides drill-down actions, person ledger, and month flow', () => {
  const records = [
    { id: 'l1', date: '2026-12-12', person: 'Hamid', type: 'Lend', amount: 5000 },
    { id: 'l2', date: '2026-12-18', person: 'Hamid', type: 'They Return', amount: 2000 },
    { id: 'l3', date: '2026-12-10', person: 'Bilal', type: 'Borrow', amount: 1500 },
    { id: 'l4', date: '2026-11-05', person: 'Sara', type: 'Lend', amount: 1000 },
    { id: 'l5', date: '2026-11-20', person: 'Sara', type: 'Forgive', amount: 1000 },
  ]

  const recv = buildLendingStatDetail('receivable', records)
  assert.equal(recv.heroValue, '₹3,000')
  assert.equal(recv.breakdown[0].label, 'Hamid')
  assert.deepEqual(recv.breakdown[0].action, { type: 'person', person: 'Hamid' })

  const pay = buildLendingStatDetail('payable', records)
  assert.equal(pay.heroValue, '₹1,500')
  assert.equal(pay.breakdown[0].label, 'Bilal')

  const person = buildLendingStatDetail('person', records, { person: 'Hamid' })
  assert.equal(person.heroValue, '+₹3,000')
  assert.equal(person.rows.length, 2)

  const month = buildLendingStatDetail('month', records, { monthKey: '2026-12', monthLabel: 'Dec 2026' })
  assert.equal(month.metrics.find((m) => m.label === 'Cash out')?.value, '₹5,000')
  assert.equal(month.metrics.find((m) => m.label === 'Cash in')?.value, '₹3,500')
})

test('buildBankStatDetail safely ignores non-numeric strings and reports matching count', () => {
  const bankRows = [
    { id: 'b1', date: '2026-12-20', bank: 'HDFC', description: 'Salary', credit: '50000', debit: '' },
    { id: 'b2', date: '2026-12-21', bank: 'HDFC', description: 'Groceries', credit: '', debit: '2500.50' },
    { id: 'b3', date: '2026-12-22', bank: 'SBI', description: 'Bad row', credit: 'N/A', debit: '-' },
  ]

  const credit = buildBankStatDetail('credit', bankRows, { scopeLabel: 'HDFC' })
  assert.equal(credit.heroValue, '₹50,000')
  assert.match(credit.subtitle, /3 matching transactions/)
  assert.equal(credit.rows.length, 1)

  const net = buildBankStatDetail('net', bankRows)
  assert.equal(net.heroValue, '+₹47,499.5')
  assert.equal(net.breakdown.length, 2)
})

test('nested modals stay mounted and App calls all hooks before early returns', () => {
  const about = fs.readFileSync(path.join(rootDir, 'src/components/AboutModal.jsx'), 'utf8')
  assert.doesNotMatch(about, /if \(onOpenLegal\)\s*\{\s*onClose\(\)/)

  const app = fs.readFileSync(path.join(rootDir, 'src/App.jsx'), 'utf8')
  assert.doesNotMatch(app, /setMigrationUrl\(url\)\s*setShowSettings\(false\)\s*setShowMigration\(true\)/)
  const earlyReturnIdx = app.indexOf('if (!authReady)')
  assert.ok(earlyReturnIdx > 0, 'Expected early authReady guard in App.jsx')
  assert.doesNotMatch(
    app.slice(earlyReturnIdx),
    /\b(useState|useEffect|useMemo|useCallback|useRef|useLayoutEffect|useId)\s*\(/,
    'No React hooks may appear after early returns in App.jsx',
  )

  const migration = fs.readFileSync(path.join(rootDir, 'src/components/MigrationTool.jsx'), 'utf8')
  assert.match(migration, /zIndex:\s*160/)

  const txn = fs.readFileSync(path.join(rootDir, 'src/components/TransactionModal.jsx'), 'utf8')
  assert.match(txn, /zIndex:\s*155/)
  assert.match(txn, /zIndex:\s*165/)

  assert.match(app, /<OverviewStats[\s\S]*?key=\{`overview-\$\{activeTab\}`\}/)
  assert.match(app, /<EntryDrawer[^>]*key=\{`drawer-\$\{activeTab\}`\}/)
})
