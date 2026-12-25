import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ALL_SEARCH_SCOPE_IDS,
  buildScopedSearchRecords,
  filterRecordsByQuery,
  getDefaultScopesForTab,
  getScopeHeaderTitle,
  getScopePlaceholder,
  getScopeTriggerLabel,
  isGlobalSearchSelected,
  searchEntries,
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
})
