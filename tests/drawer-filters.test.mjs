import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  applyDrawerBreakdownToggle,
  buildDynamicStatDetail,
  clearAllDrawerFilters,
  createInitialDrawerFilters,
  extractDrawerFacets,
  filterAndSortDrawerRecords,
} from '../src/utils/drawerFilters.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const NOW = new Date(2026, 11, 27) // Sun, Dec 27 2026

const EXPENSES = [
  { id: 'e1', date: '2026-12-27', category: 'Food', forWhom: 'Home|||Gulfam', paymentMode: 'UPI', details: 'Dinner', amount: 600, hasAttachment: true },
  { id: 'e2', date: '2026-12-20', category: 'Fuel', forWhom: 'Self', paymentMode: 'Card', details: 'Petrol', amount: 3000 },
  { id: 'e3', date: '2026-12-10', category: 'Food', forWhom: 'Self', paymentMode: 'Cash', details: 'Lunch', amount: 250 },
  { id: 'e4', date: '2026-11-15', category: 'Marriage', forWhom: 'Family', paymentMode: 'Bank Transfer', details: 'Gift', amount: 12000 },
]

const LENDING = [
  { id: 'l1', date: '2026-12-22', person: 'Hamid', type: 'Lend', amount: 5000, mobileNo: '9999999999' },
  { id: 'l2', date: '2026-12-24', person: 'Hamid', type: 'They Return', amount: 2000 },
  { id: 'l3', date: '2026-12-15', person: 'Bilal', type: 'Borrow', amount: 1500 },
  { id: 'l4', date: '2026-11-05', person: 'Sara', type: 'Lend', amount: 1000 },
  { id: 'l5', date: '2026-11-20', person: 'Sara', type: 'Forgive', amount: 1000 },
]

const BANK = [
  { id: 'b1', date: '2026-12-26', bank: 'HDFC', description: 'UPI/YESB/657305676228/DR/Google Cloud/P2M', debit: 1200, credit: 0 },
  { id: 'b2', date: '2026-12-25', bank: 'HDFC', description: 'IMPS/618381893325/Salary Credit/HDFC', debit: 0, credit: 50000 },
  { id: 'b3', date: '2026-12-20', bank: 'SBI', description: 'CWDR/000000258265/20-DEC-26', debit: 4000, credit: 0 },
]

test('expense drawer filters dynamically across period, person, mode, amount, and breakdown criteria', () => {
  const facets = extractDrawerFacets('expense', EXPENSES)
  assert.equal(facets.categories.length, 3)
  assert.equal(facets.recipients.some((r) => r.value === 'Gulfam'), true)
  assert.equal(facets.paymentModes.some((p) => p.value === 'Online/UPI'), true)
  assert.equal(facets.paymentTypes.some((p) => p.value === 'Online'), true)
  assert.equal(facets.paymentTypes.some((p) => p.value === 'Offline'), true)
  assert.equal(facets.paymentRails.some((p) => p.value === 'UPI'), true)
  assert.equal(facets.hasAttachments, true)

  const monthInit = createInitialDrawerFilters('expense', { kind: 'month', monthKey: '2026-12' }, NOW)
  const dec = buildDynamicStatDetail('expense', 'month', EXPENSES, monthInit, { now: NOW })
  assert.equal(dec.heroValue, '₹3,850')
  assert.equal(dec.filteredCount, 3)
  assert.equal(dec.insights.length > 0, true)

  // Switch breakdown to Person (splits Home|||Gulfam evenly)
  const byPerson = buildDynamicStatDetail('expense', 'month', EXPENSES, { ...monthInit, breakdownBy: 'recipient' }, { now: NOW })
  assert.equal(byPerson.breakdownTitle, 'By person')
  assert.equal(byPerson.breakdown.find((b) => b.label === 'Gulfam')?.valueText, '₹300')

  // Toggle person bar filter in-place
  const filteredPerson = applyDrawerBreakdownToggle('expense', { ...monthInit, breakdownBy: 'recipient' }, {
    type: 'toggleFilter',
    key: 'recipients',
    value: 'Gulfam',
  })
  const gulfamDetail = buildDynamicStatDetail('expense', 'month', EXPENSES, filteredPerson, { now: NOW })
  assert.equal(gulfamDetail.filteredCount, 1)
  assert.equal(gulfamDetail.heroValue, '₹600')

  // Breakdown by payment mode, weekday, and amount tier
  for (const bm of ['paymentType', 'paymentRail', 'paymentMode', 'detail', 'month', 'weekday', 'tier']) {
    const view = buildDynamicStatDetail('expense', 'total', EXPENSES, { ...clearAllDrawerFilters('expense', monthInit), breakdownBy: bm }, { now: NOW })
    assert.ok(view.breakdown.length > 0, `Expected bars for ${bm}`)
  }

  // Min/Max amount & receipt filter & sort
  const ranged = filterAndSortDrawerRecords('expense', EXPENSES, {
    ...clearAllDrawerFilters('expense', monthInit),
    minAmount: '500',
    maxAmount: '4000',
    hasAttachment: 'yes',
    sortBy: 'highest',
  }, NOW)
  assert.deepEqual(ranged.map((e) => e.id), ['e1'])
})

test('lending drawer analyzes by person, type, status, month, weekday, and tier', () => {
  const init = createInitialDrawerFilters('lending', { kind: 'net' }, NOW)
  const net = buildDynamicStatDetail('lending', 'net', LENDING, init, { now: NOW, allowPersonDrilldown: true })
  assert.equal(net.heroValue, '+₹1,500')
  assert.deepEqual(net.breakdown[0].action, { type: 'person', person: 'Hamid' })

  const byStatus = buildDynamicStatDetail('lending', 'net', LENDING, { ...init, breakdownBy: 'status' }, { now: NOW })
  assert.equal(byStatus.breakdownTitle, 'By status')
  assert.ok(byStatus.breakdown.some((b) => b.key === 'receivable'))
  assert.ok(byStatus.breakdown.some((b) => b.key === 'payable'))
  assert.ok(byStatus.breakdown.some((b) => b.key === 'settled'))

  // Filter to settled people only
  const settledOnly = buildDynamicStatDetail('lending', 'net', LENDING, { ...init, balanceStatus: 'settled' }, { now: NOW })
  assert.equal(settledOnly.filteredCount, 2)
  assert.equal(settledOnly.heroValue, '₹0')

  // Filter by contact presence
  const withContact = buildDynamicStatDetail('lending', 'net', LENDING, { ...init, contactFilter: 'with' }, { now: NOW })
  assert.equal(withContact.filteredCount, 1)
  assert.equal(withContact.rows[0].title, 'Hamid')

  // Type / month / weekday / tier breakdowns
  for (const bm of ['type', 'month', 'weekday', 'tier']) {
    const view = buildDynamicStatDetail('lending', 'net', LENDING, { ...init, breakdownBy: bm }, { now: NOW })
    assert.ok(view.breakdown.length > 0, `Expected bars for ${bm}`)
  }
})

test('bank drawer analyzes by bank, channel, merchant, flow, month, weekday, and tier', () => {
  const init = createInitialDrawerFilters('bank', { kind: 'net' }, NOW)
  const facets = extractDrawerFacets('bank', BANK)
  assert.ok(facets.banks.some((b) => b.value === 'HDFC'))
  assert.ok(facets.channels.some((c) => c.value === 'UPI'))
  assert.ok(facets.channels.some((c) => c.value === 'ATM'))
  assert.ok(facets.channels.some((c) => c.value === 'IMPS'))

  const byChannel = buildDynamicStatDetail('bank', 'net', BANK, { ...init, breakdownBy: 'channel' }, { now: NOW })
  assert.equal(byChannel.breakdownTitle, 'By channel')
  assert.equal(byChannel.breakdown.length, 3)

  const byMerchant = buildDynamicStatDetail('bank', 'net', BANK, { ...init, breakdownBy: 'merchant' }, { now: NOW })
  assert.equal(byMerchant.breakdownTitle, 'By merchant / counterparty')
  assert.equal(byMerchant.breakdown.length, 3)

  const toggledUpi = applyDrawerBreakdownToggle('bank', { ...init, breakdownBy: 'channel' }, {
    type: 'toggleFilter',
    key: 'channels',
    value: 'UPI',
  })
  const upiDetail = buildDynamicStatDetail('bank', 'net', BANK, toggledUpi, { now: NOW })
  assert.equal(upiDetail.filteredCount, 1)
  assert.equal(upiDetail.heroValue, '−₹1,200')

  const flowDebit = buildDynamicStatDetail('bank', 'debit', BANK, createInitialDrawerFilters('bank', { kind: 'debit' }, NOW), { now: NOW })
  assert.equal(flowDebit.heroValue, '₹5,200')
  assert.equal(flowDebit.filteredCount, 2)
  assert.equal(flowDebit.breakdown[0].rawValue, 4000)
  assert.equal(flowDebit.breakdown[0].count, 1)
})

test('all tabs and stat drawers share compact visualization switchers', () => {
  for (const rel of [
    'src/components/StatDetailDrawer.jsx',
    'src/components/OverviewStats.jsx',
    'src/components/BankHistoryView.jsx',
    'src/components/ReportsView.jsx',
  ]) {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8')
    assert.match(src, /VizModeSwitch/, `Expected VizModeSwitch in ${rel}`)
    assert.match(src, /StatBreakdownViz/, `Expected StatBreakdownViz in ${rel}`)
  }
  const drawer = fs.readFileSync(path.join(rootDir, 'src/components/StatDetailDrawer.jsx'), 'utf8')
  assert.match(drawer, /sd-summary-card/)
  assert.match(drawer, /sd-metrics-strip/)
  assert.match(drawer, /sd-compact-grid/)
  assert.match(drawer, /CompactFacetEditor/)

  const viz = fs.readFileSync(path.join(rootDir, 'src/components/StatBreakdownViz.jsx'), 'utf8')
  assert.match(viz, /var\(--viz-1\)/)
  assert.match(viz, /var\(--viz-10\)/)
  assert.doesNotMatch(viz, /DONUT_PALETTE/)
  assert.match(viz, /sd-donut-svg-merged/)
  assert.match(viz, /relaxLabelPositions/)
  assert.doesNotMatch(viz, /sd-donut-legend/)

  const css = fs.readFileSync(path.join(rootDir, 'src/styles.css'), 'utf8')
  for (const selector of [':root', '[data-theme="dark"]', '[data-theme="midnight"]', '[data-theme="forest"]']) {
    const start = css.indexOf(selector)
    assert.ok(start >= 0, `Expected ${selector} block`)
    const block = css.slice(start, css.indexOf('}', start))
    assert.match(block, /--viz-1:/, `Expected --viz-1 in ${selector}`)
    assert.match(block, /--viz-10:/, `Expected --viz-10 in ${selector}`)
  }

  const recordCss = fs.readFileSync(path.join(rootDir, 'src/components/record-views.css'), 'utf8')
  assert.match(recordCss, /nth-child\(10n \+ 10\)/)

  // Dedicated unified dropdown & menu tokens across all 4 themes
  for (const selector of [':root', '[data-theme="dark"]', '[data-theme="midnight"]', '[data-theme="forest"]']) {
    const start = css.indexOf(selector)
    const block = css.slice(start, css.indexOf('}', start))
    assert.match(block, /--select-chevron:/, `Expected --select-chevron in ${selector}`)
    assert.match(block, /--checkbox-check:/, `Expected --checkbox-check in ${selector}`)
    assert.match(block, /--menu-shadow:/, `Expected --menu-shadow in ${selector}`)
  }
  assert.match(css, /select:not\(\[multiple\]\):not\(\[size\]\)/)
  assert.match(css, /input\[type="checkbox"\]\s*\{[\s\S]*?appearance:\s*none/)
  assert.match(css, /\.app-select-panel\s*\{/)
  assert.match(css, /\.entry-select-wrap::after\s*\{\s*display:\s*none/)
  // Ensure wrapped settings switches (e.g. Fingerprint toggle) never get boxed by button rules
  assert.match(css, /\.settings-action-group button:not\(\.settings-switch\)/)
  assert.match(css, /\.settings-dialog select\s*\{[\s\S]*?padding-right:\s*26px/)
  const adminCss = fs.readFileSync(path.join(rootDir, 'src/components/admin-panel.css'), 'utf8')
  assert.match(adminCss, /\.admin-panel select\s*\{\s*padding-right:\s*26px/)

  // Custom AppSelect replaces all OS-native <select> popups across components
  const appSelect = fs.readFileSync(path.join(rootDir, 'src/components/AppSelect.jsx'), 'utf8')
  assert.match(appSelect, /FloatingPanel/)
  assert.match(appSelect, /role="listbox"/)
  assert.match(appSelect, /role="option"/)
  const compDir = path.join(rootDir, 'src/components')
  for (const name of fs.readdirSync(compDir).filter((f) => f.endsWith('.jsx'))) {
    if (name === 'InlineOptionsPanel.jsx') continue // comment only
    const src = fs.readFileSync(path.join(compDir, name), 'utf8')
    assert.doesNotMatch(src, /<select\b/, `Unexpected native <select> in src/components/${name}`)
  }

  // Transaction details drawer uses compact ledger table structure
  const txnModal = fs.readFileSync(path.join(rootDir, 'src/components/TransactionModal.jsx'), 'utf8')
  assert.match(txnModal, /txn-detail-table/)
  assert.match(txnModal, /txn-proof-table/)
  assert.match(drawer, /sd-rows-cols/)
  // No artificial narrow truncation caps or column width caps on wide screens
  assert.doesNotMatch(css, /\.txn-sub\s*\{[^}]*max-width:\s*38ch/)
  assert.doesNotMatch(css, /\.sd-td-label\s*\{[^}]*max-width:\s*160px/)
  assert.doesNotMatch(css, /\.sd-col-item\s*\{[^}]*max-width:\s*72px/)
  assert.doesNotMatch(viz, /sd-col-label[^>]*>\{shortAxisLabel\(/)

  // Per-section default visualizations & Settings controls
  assert.match(viz, /expense:\s*'columns'/)
  assert.match(viz, /lending:\s*'table'/)
  assert.match(viz, /bank:\s*'table'/)
  assert.match(viz, /reports:\s*'table'/)
  assert.match(viz, /drawer:\s*'table'/)
  assert.match(viz, /VIZ_DEFAULT_CHANGE_EVENT/)
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/components/SettingsModal.jsx'), 'utf8')
  assert.match(settingsSrc, /Default charts/)
  assert.match(settingsSrc, /readAllDefaultVizModes/)
  assert.match(settingsSrc, /saveDefaultVizMode/)
  for (const rel of [
    'src/components/OverviewStats.jsx',
    'src/components/BankHistoryView.jsx',
    'src/components/ReportsView.jsx',
    'src/components/StatDetailDrawer.jsx',
  ]) {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8')
    assert.match(src, /readDefaultVizMode/, `Expected readDefaultVizMode in ${rel}`)
    assert.match(src, /VIZ_DEFAULT_CHANGE_EVENT/, `Expected VIZ_DEFAULT_CHANGE_EVENT in ${rel}`)
  }
  const overviewSrc = fs.readFileSync(path.join(rootDir, 'src/components/OverviewStats.jsx'), 'utf8')
  assert.match(overviewSrc, /overview-split-mini/)
  assert.doesNotMatch(overviewSrc, /overview-split-btn/)
  assert.match(css, /grid-template-areas:[\s\S]*?"title toggle"[\s\S]*?"sub viz"/)
  // Consistent close button design with red animated hover across app (excluding Back & Log out)
  assert.match(css, /transform:\s*rotate\(90deg\)\s*scale\(1\.06\)/)
  assert.match(css, /\.tool-dialog-header > button\[aria-label\^="Close"\]/)
  assert.match(css, /\.modal-close\.is-on-dark/)
  assert.match(css, /\.export-sheet-close\[aria-label\^="Back"\]/)
  assert.match(adminCss, /\.admin-panel \.admin-close:hover:not\(:disabled\)[\s\S]*?var\(--fin-negative\)/)
  for (const rel of [
    'src/components/PreLoginFeaturesModal.jsx',
    'src/components/MigrationTool.jsx',
    'src/components/TransactionModal.jsx',
  ]) {
    assert.doesNotMatch(fs.readFileSync(path.join(rootDir, rel), 'utf8'), /fa-times/)
  }
})
