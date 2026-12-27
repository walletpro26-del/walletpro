import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyContactToRecords,
  buildContactSyncPlan,
  buildPersonContactMap,
  formatContactSummary,
  formatPersonWithContact,
  getLendingRemarkSuggestions,
  personContactKey,
  resolvePersonContact,
  splitExpenseRecipients,
} from '../src/utils/personContacts.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('expense recipients round-trip the stored separator and preserve single names with commas', () => {
  assert.deepEqual(splitExpenseRecipients(' Alex ||| Jordan |||'), ['Alex', 'Jordan'])
  assert.deepEqual(splitExpenseRecipients('Doe, Alex'), ['Doe, Alex'])
  assert.deepEqual(splitExpenseRecipients(''), ['Self'])
})

test('known people reuse saved phone and email without mixing people', () => {
  const map = buildPersonContactMap([
    { person: 'Alex', mobileNo: '1111111111', date: '2026-10-01' },
    { person: 'alex', email: 'alex@example.com', date: '2026-10-10' },
    { person: 'Jordan', mobileNo: '2222222222', date: '2026-10-15' },
  ])
  assert.equal(map.alex.mobileNo, '1111111111')
  assert.equal(map.alex.email, 'alex@example.com')
  assert.equal(map.jordan.mobileNo, '2222222222')
  assert.equal(map.newperson, undefined)
})

test('a contact correction on an older transaction wins over newer transaction dates', () => {
  const map = buildPersonContactMap([
    { person: 'Alex', mobileNo: 'old', email: 'old@example.com', date: '2026-10-15' },
    { person: 'Alex', mobileNo: 'corrected', email: 'corrected@example.com', date: '2026-09-01', contactEdited: true, contactUpdatedAt: '2026-10-15T12:00:00Z' },
  ])
  assert.equal(map.alex.mobileNo, 'corrected')
  assert.equal(map.alex.email, 'corrected@example.com')
})

test('explicitly cleared contacts are not restored from older records', () => {
  const map = buildPersonContactMap([
    { person: 'Alex', mobileNo: 'old', email: 'old@example.com', date: '2026-10-15' },
    { person: 'Alex', mobileNo: '', email: '', date: '2026-09-01', contactEdited: true, contactUpdatedAt: '2026-10-15T12:00:00Z' },
  ])
  assert.deepEqual(map.alex, { mobileNo: '', email: '' })
})

test('contact formatting, resolution, backfill plan, and propagation keep all lending entries in sync', () => {
  assert.equal(personContactKey('  Alex   Doe '), 'alex doe')
  assert.equal(formatContactSummary({ mobileNo: ' 9876543210 ', email: ' alex@example.com ' }), '9876543210 · alex@example.com')
  assert.equal(formatPersonWithContact('Alex', { mobileNo: '9876543210', email: '' }), 'Alex · 9876543210')

  const records = [
    { id: '1', person: 'Alex  Doe', mobileNo: '', email: '', date: '2026-10-01' },
    { id: '2', person: 'alex doe', mobileNo: '9876543210', email: 'alex@example.com', date: '2026-10-10' },
    { id: '3', person: 'Rohan', mobileNo: '', email: '', date: '2026-10-12' },
    { id: '4', person: 'Alex Doe', mobileNo: '9876543210', email: '', date: '2026-10-15' },
  ]
  const plan = buildContactSyncPlan(records)
  assert.equal(plan.peopleWithContacts, 1)
  assert.equal(plan.peopleWithoutContacts, 1)
  assert.deepEqual(plan.updates.map((u) => [u.id, u.mobileNo, u.email]), [
    ['1', '9876543210', 'alex@example.com'],
    ['4', '9876543210', 'alex@example.com'],
  ])

  const resolved = resolvePersonContact(records[0], plan.contactMap)
  assert.deepEqual(resolved, { mobileNo: '9876543210', email: 'alex@example.com', fromDirectory: true })

  // Edited record overrides older values across matching entries when propagated
  const propagated = applyContactToRecords(records, 'Alex Doe', { mobileNo: '9999999999', email: 'new@example.com' }, {
    mode: 'overwrite',
    contactUpdatedAt: '2026-10-20T00:00:00Z',
  })
  assert.equal(propagated.changedCount, 3)
  assert.equal(propagated.updated[0].mobileNo, '9999999999')
  assert.equal(propagated.updated[2].mobileNo, '')

  // Explicitly cleared contact on an edited entry stays empty during resolution
  assert.deepEqual(resolvePersonContact({ person: 'Alex Doe', mobileNo: '', email: '', contactEdited: true }, plan.contactMap), {
    mobileNo: '',
    email: '',
    fromDirectory: false,
  })

  // Verify UI & API wiring for appended contact labels, auto-fetch, and propagation
  assert.match(read('src/components/EntryOptions.jsx'), /getOptionMeta/)
  assert.match(read('src/components/MultiSelectCombobox.jsx'), /getOptionMeta/)
  assert.match(read('src/components/LendingForm.jsx'), /getPersonOptionMeta/)
  assert.match(read('src/components/LendingForm.jsx'), /contactChanged:\s*contactDirty/)
  assert.match(read('src/components/TransactionList.jsx'), /resolvePersonContact/)
  assert.match(read('src/components/TransactionModal.jsx'), /resolvePersonContact/)
  assert.match(read('src/api/lending.js'), /export async function propagatePersonContact/)
  assert.match(read('src/api/lending.js'), /export async function syncMissingPersonContacts/)
  assert.match(read('src/App.jsx'), /syncMissingPersonContacts/)
})

test('remarks prefer the selected person and type, with duplicates removed', () => {
  const suggestions = getLendingRemarkSuggestions([
    {person:'Alex',type:'They Return',remarks:'Returned by bank transfer',date:'2026-10-10'},
    {person:'Alex',type:'They Return',remarks:'Returned by bank transfer',date:'2026-10-15'},
    {person:'Alex',type:'Lend',remarks:'School fees',date:'2026-10-12'},
    {person:'Jordan',type:'They Return',remarks:'Cash repayment',date:'2026-10-15'},
  ], 'Alex', 'They Return')
  assert.deepEqual(suggestions, ['Returned by bank transfer', 'School fees', 'Cash repayment'])
})
