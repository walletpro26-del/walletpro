import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ALL_SEARCH_SCOPE_IDS,
  buildScopedSearchRecords,
  createSearchIndex,
  filterIndexedRecords,
  filterRecordsByQuery,
  formatSearchDate,
  getDefaultScopesForTab,
  getScopeHeaderTitle,
  getScopePlaceholder,
  getScopeTriggerLabel,
  isGlobalSearchSelected,
  searchEntries,
  searchIndexedEntries,
  summarizeSearchResults,
  toggleSearchScope,
} from '../src/utils/transactionSearch.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('default search scope selects only the active tab', () => {
  assert.deepEqual(getDefaultScopesForTab('expense'), ['expense'])
  assert.deepEqual(getDefaultScopesForTab('lending'), ['lending'])
  assert.deepEqual(getDefaultScopesForTab('bank'), ['bank'])
  assert.deepEqual(getDefaultScopesForTab('reports'), ['reports'])
  assert.deepEqual(getDefaultScopesForTab('unknown'), ['expense'])
})

test('checkbox scope toggling supports global search, multi-tab selection, and non-empty guard', () => {
  let scopes = getDefaultScopesForTab('expense')
  assert.equal(isGlobalSearchSelected(scopes), false)

  // Add a second tab
  scopes = toggleSearchScope(scopes, 'bank', 'expense')
  assert.deepEqual(scopes, ['expense', 'bank'])
  assert.equal(getScopeTriggerLabel(scopes), '2 tabs')
  assert.equal(getScopeHeaderTitle(scopes), 'Search 2 tabs')

  // Enable global search
  scopes = toggleSearchScope(scopes, 'global', 'expense')
  assert.deepEqual(scopes, ALL_SEARCH_SCOPE_IDS)
  assert.equal(isGlobalSearchSelected(scopes), true)
  assert.equal(getScopeTriggerLabel(scopes), 'Global')
  assert.equal(getScopePlaceholder(scopes), 'Search all tabs…')

  // Uncheck one tab while global is active
  scopes = toggleSearchScope(scopes, 'lending', 'expense')
  assert.deepEqual(scopes, ['expense', 'bank', 'reports'])
  assert.equal(isGlobalSearchSelected(scopes), false)
  assert.equal(getScopeTriggerLabel(scopes), '3 tabs')

  // Re-enable global then uncheck global to return to active tab fallback
  scopes = toggleSearchScope(scopes, 'global', 'bank')
  assert.equal(isGlobalSearchSelected(scopes), true)
  scopes = toggleSearchScope(scopes, 'global', 'bank')
  assert.deepEqual(scopes, ['bank'])
  assert.equal(getScopeTriggerLabel(scopes), 'Bank')

  // Cannot uncheck the last remaining tab
  scopes = toggleSearchScope(scopes, 'bank', 'bank')
  assert.deepEqual(scopes, ['bank'])
})

test('buildScopedSearchRecords isolates categories and deduplicates overlapping report items', () => {
  const expenses = [{ id: 'e1', sheet: 'expense', category: 'Groceries', amount: 500, date: '2026-10-10' }]
  const lending = [{ id: 'l1', sheet: 'lending', person: 'Asha', type: 'Lend', amount: 1200, date: '2026-10-11' }]
  const bank = [{ id: 'b1', sheet: 'bank', bank: 'HDFC', description: 'UPI/123456/Store', debit: 500, credit: 0, date: '2026-10-10' }]
  const reportItems = [expenses[0]]

  assert.equal(buildScopedSearchRecords({ scopes: ['expense'], expenses, lending, bank, reportItems }).length, 1)
  assert.equal(buildScopedSearchRecords({ scopes: ['lending'], expenses, lending, bank, reportItems })[0].person, 'Asha')
  assert.equal(buildScopedSearchRecords({ scopes: ['bank'], expenses, lending, bank, reportItems })[0].bank, 'HDFC')
  assert.equal(buildScopedSearchRecords({ scopes: ['reports'], expenses, lending, bank, reportItems })[0].id, 'e1')

  const global = buildScopedSearchRecords({
    scopes: ALL_SEARCH_SCOPE_IDS,
    expenses,
    lending,
    bank,
    reportItems,
  })
  assert.equal(global.length, 3)
})

test('searchEntries and filterRecordsByQuery match across multi-word fields, recipients, and bank amounts', () => {
  const items = [
    { id: 'e1', sheet: 'expense', category: 'Groceries', forWhom: 'Home|||Family', details: 'Weekly vegetables', amount: 850, date: '2026-10-15' },
    { id: 'l1', sheet: 'lending', person: 'Rohan', type: 'Lend', remarks: 'Train ticket', amount: 1500, date: '2026-10-14' },
    { id: 'b1', sheet: 'bank', bank: 'Everyday Bank', description: 'UPI broadband renewal', debit: 2100, credit: 0, balance: 422, refNo: '619536337209', date: '2026-10-12' },
  ]

  assert.equal(searchEntries(items, 'family vegetables')[0].id, 'e1')
  assert.equal(searchEntries(items, 'rohan train')[0].id, 'l1')
  assert.equal(searchEntries(items, '619536337209')[0].id, 'b1')
  assert.equal(searchEntries(items, '2100')[0].id, 'b1')
  assert.equal(filterRecordsByQuery(items, '').length, 3)
  assert.deepEqual(filterRecordsByQuery(items, 'broadband 2100').map((r) => r.id), ['b1'])
})

test('Bank History and Reports views remove duplicate search boxes and dock controls at bottom', () => {
  const bankView = read('src/components/BankHistoryView.jsx')
  const reportsView = read('src/components/ReportsView.jsx')
  const app = read('src/App.jsx')
  const searchComponent = read('src/components/TransactionSearch.jsx')

  // Duplicate inline search inputs removed
  assert.doesNotMatch(bankView, /placeholder="Search history"/)
  assert.doesNotMatch(bankView, /bank-search-wrap/)
  assert.doesNotMatch(reportsView, /Search category…/)
  assert.doesNotMatch(reportsView, /Search person…/)
  assert.doesNotMatch(reportsView, /report-search-wrap/)
  assert.doesNotMatch(reportsView, /expenseSearchTerm/)
  assert.doesNotMatch(reportsView, /personSearch/)

  // Bottom toolbar slot wiring
  assert.match(app, /entry-toolbar-slot/)
  assert.match(app, /bottomToolbarSlot={bottomToolbarSlot}/)
  assert.match(bankView, /createPortal\(toolbar, bottomToolbarSlot\)/)
  assert.match(reportsView, /createPortal\(bottomControls, bottomToolbarSlot\)/)

  // Scope checkbox dropdown in bottom search
  assert.match(searchComponent, /Global search/)
  assert.match(searchComponent, /aria-multiselectable="true"/)
  assert.match(searchComponent, /toggleSearchScope/)
  assert.match(searchComponent, /summarizeSearchResults/)
})

test('summarizeSearchResults computes settled, receivable, payable, expense, bank, and global totals', () => {
  // Settled lending example matching real user scenario
  const tariq = summarizeSearchResults([
    { id: '1', sheet: 'lending', person: 'Tariq Ahmad (Teacher, Relative)', type: 'They Return', amount: 10000 },
    { id: '2', sheet: 'lending', person: 'Tariq Ahmad (Teacher, Relative)', type: 'Lend', amount: 1000 },
    { id: '3', sheet: 'lending', person: 'Tariq Ahmad (Teacher, Relative)', type: 'Lend', amount: 99000 },
    { id: '4', sheet: 'lending', person: 'Tariq Ahmad (Teacher, Relative)', type: 'They Return', amount: 90000 },
  ])
  assert.equal(tariq.sections.length, 1)
  assert.equal(tariq.sections[0].title, 'Tariq Ahmad (Teacher, Relative)')
  assert.equal(tariq.sections[0].statusText, 'Settled')
  assert.equal(tariq.sections[0].tone, 'settled')
  assert.deepEqual(tariq.sections[0].details, ['Lent ₹1,00,000', 'Repaid ₹1,00,000', 'Net ₹0'])

  // Partial repayment -> To receive
  const partial = summarizeSearchResults([
    { id: '1', sheet: 'lending', person: 'Asha', type: 'Lend', amount: 10000 },
    { id: '2', sheet: 'lending', person: 'Asha', type: 'They Return', amount: 4000 },
    { id: '3', sheet: 'lending', person: 'Asha', type: 'Forgive', amount: 1000 },
  ])
  assert.equal(partial.sections[0].statusText, 'To receive ₹5,000')
  assert.equal(partial.sections[0].tone, 'positive')
  assert.ok(partial.sections[0].details.includes('Forgiven ₹1,000'))

  // Borrowed minus I Return -> To repay
  const payable = summarizeSearchResults([
    { id: '1', sheet: 'lending', person: 'Rohan', type: 'Borrow', amount: 15000 },
    { id: '2', sheet: 'lending', person: 'Rohan', type: 'I Return', amount: 5000 },
  ])
  assert.equal(payable.sections[0].statusText, 'To repay ₹10,000')
  assert.equal(payable.sections[0].tone, 'negative')

  // Multiple people combined (e.g. searching "zahoor") show per-person breakdown sorted by open balance
  const multiPeople = summarizeSearchResults([
    { id: '1', sheet: 'lending', person: 'Zahoor Ahmad Kumar', type: 'Lend', amount: 30000 },
    { id: '2', sheet: 'lending', person: 'Zahoor Ahmad Kumar', type: 'Lend', amount: 15000 },
    { id: '3', sheet: 'lending', person: 'Zahoor Ahmad Kumar', type: 'They Return', amount: 15000 },
    { id: '4', sheet: 'lending', person: 'Zahoor Ahmad Bhat (AP Botany, Izmarg)', type: 'Borrow', amount: 20000 },
    { id: '5', sheet: 'lending', person: 'Zahoor Ahmad Bhat (AP Botany, Izmarg)', type: 'I Return', amount: 20000 },
  ])
  assert.equal(multiPeople.sections[0].title, 'Lend/Borrow')
  assert.match(multiPeople.sections[0].meta, /2 people · 5 entries/)
  assert.equal(multiPeople.sections[0].statusText, 'To receive ₹30,000')
  assert.equal(multiPeople.sections[0].breakdown.length, 2)
  assert.equal(multiPeople.sections[0].breakdown[0].label, 'Zahoor Ahmad Kumar')
  assert.equal(multiPeople.sections[0].breakdown[0].statusText, 'To receive ₹30,000')
  assert.equal(multiPeople.sections[0].breakdown[1].label, 'Zahoor Ahmad Bhat (AP Botany, Izmarg)')
  assert.equal(multiPeople.sections[0].breakdown[1].statusText, 'Settled')

  // Lending edit keeps label synchronized with updated type
  assert.match(read('src/App.jsx'), /label:\s*nextLabel/)
  assert.match(read('src/api/lending.js'), /label:\s*getLendingLabel\(nextType\)/)
  assert.match(read('src/components/LendingForm.jsx'), /NORM_TO_FORM_TYPE\[normalizeLendingType/)

  // Global cross-tab matches stay cleanly separated per module
  const mixed = summarizeSearchResults([
    { id: 'l1', sheet: 'lending', person: 'Tariq', type: 'Lend', amount: 1000 },
    { id: 'e1', sheet: 'expense', category: 'Food', forWhom: 'Home', amount: 300 },
    { id: 'e2', sheet: 'expense', category: 'Fuel', forWhom: 'Home', amount: 700 },
    { id: 'b1', sheet: 'bank', bank: 'HDFC', credit: 5000, debit: 0 },
    { id: 'b2', sheet: 'bank', bank: 'HDFC', credit: 0, debit: 2000 },
  ])
  assert.equal(mixed.sections.length, 3)
  assert.equal(mixed.sections.find((s) => s.id === 'expense').title, 'Home')
  assert.equal(mixed.sections.find((s) => s.id === 'expense').statusText, 'Spent ₹1,000')
  assert.deepEqual(mixed.sections.find((s) => s.id === 'expense').details, ['Avg ₹500', 'Top: Fuel'])
  assert.equal(mixed.sections.find((s) => s.id === 'bank').statusText, 'Net +₹3,000')
  assert.deepEqual(mixed.sections.find((s) => s.id === 'bank').details, ['In ₹5,000', 'Out ₹2,000'])
})

test('indexed search matches en-IN numeric/short dates and keeps typing decoupled from heavy views', () => {
  const items = [
    { id: 'b1', sheet: 'bank', bank: 'HDFC', description: 'UPI/Swiggy', debit: 320, credit: 0, dateObj: new Date(2026, 8, 5) },
    { id: 'b2', sheet: 'bank', bank: 'SBI', description: 'Salary', debit: 0, credit: 50000, dateObj: new Date(2026, 9, 15) },
  ]
  const sortedIndex = createSearchIndex(items)
  const unsortedIndex = createSearchIndex(items, { sortByTime: false })

  assert.equal(formatSearchDate(items[0]), '5 Sept 2026')
  assert.equal(formatSearchDate(items[1]), '15 Oct 2026')
  assert.deepEqual(searchIndexedEntries(sortedIndex, '5/9/2026', 10).map((r) => r.id), ['b1'])
  assert.deepEqual(searchIndexedEntries(sortedIndex, 'sep', 10).map((r) => r.id), ['b1'])
  assert.deepEqual(searchIndexedEntries(sortedIndex, 'sept', 10).map((r) => r.id), ['b1'])
  assert.deepEqual(searchIndexedEntries(sortedIndex, '', 10).map((r) => r.id), ['b2', 'b1'])
  assert.deepEqual(filterIndexedRecords(unsortedIndex, 'hdfc 320').map((r) => r.id), ['b1'])
  assert.deepEqual(filterIndexedRecords(unsortedIndex, '').map((r) => r.id), ['b1', 'b2'])

  // Ensure search keystrokes stay isolated and pre-indexed across all search surfaces
  const app = read('src/App.jsx')
  const searchComponent = read('src/components/TransactionSearch.jsx')
  const bankView = read('src/components/BankHistoryView.jsx')
  const reportsView = read('src/components/ReportsView.jsx')
  const bankModal = read('src/components/BankSearchModal.jsx')

  assert.match(searchComponent, /createSearchIndex\(scopedItems\)/)
  assert.match(searchComponent, /searchIndexedEntries\(searchIndex/)
  assert.match(app, /useDeferredValue\(effectiveBankSearch\)/)
  assert.match(app, /useDeferredValue\(effectiveReportSearch\)/)
  assert.match(bankView, /createSearchIndex\(allRecords/)
  assert.match(bankView, /filterIndexedRecords\(searchIndex/)
  assert.match(bankView, /export default memo\(BankHistoryView\)/)
  assert.match(reportsView, /reportType === 'bank' \? createSearchIndex\(baseFilteredBankTxns/)
  assert.match(reportsView, /filterIndexedRecords\(bankSearchIndex/)
  assert.match(reportsView, /\{isPrinting && \(/)
  assert.match(reportsView, /beforeprint/)
  assert.match(reportsView, /flushSync/)
  assert.match(reportsView, /export default memo\(ReportsView\)/)
  assert.match(bankModal, /useDeferredValue\(searchTerm\)/)
})
