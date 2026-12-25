import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { jsPDF } from 'jspdf'
import {
  PDF_APP_URL,
  PDF_THEME,
  applyWatermarkAndFooters,
  drawPdfHeader,
  drawPdfKpiRow,
  drawPdfWatermark,
  drawWalletVibeLogoMark,
  formatPdfAmount,
  formatPdfDate,
  formatRecipients,
} from '../src/utils/pdfBranding.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('pdfBranding formatters handle recipients, safe dates, and Helvetica-safe INR amounts', () => {
  assert.equal(formatRecipients('Gulfam|||Home|||Hamid'), 'Gulfam, Home, Hamid')
  assert.equal(formatRecipients(''), 'Self')
  assert.equal(formatPdfDate('invalid-date'), 'invalid-da')
  assert.equal(formatPdfDate(null), '—')
  assert.match(formatPdfDate('2026-12-25'), /25\s+Dec\s+2026/)
  assert.equal(formatPdfAmount(1420), 'Rs. 1,420')
  assert.equal(formatPdfAmount(1420.5, { sign: '-' }), '-Rs. 1,420.50')
  assert.equal(formatPdfAmount(-250, { sign: 'auto' }), '-Rs. 250')
  assert.equal(formatPdfAmount(500, { sign: '+' }), '+Rs. 500')
  assert.doesNotMatch(formatPdfAmount(999), /₹/)
})

test('pdfBranding renders vector logo mark, header, KPIs, and translucent watermark on every page', () => {
  const doc = new jsPDF()
  let y = drawPdfHeader(doc, {
    title: 'WalletVibe',
    subtitle: 'Expenses Statement',
    metaLines: ['Generated: 25 Dec 2026', 'Expenses', 'Confidential'],
  })
  y = drawPdfKpiRow(doc, y, [
    { label: 'Total Spent', value: formatPdfAmount(4500), color: PDF_THEME.negative, accent: PDF_THEME.negative },
    { label: 'Transactions', value: '3', color: PDF_THEME.charcoal, accent: PDF_THEME.accent },
  ])
  assert.ok(y > 50)

  doc.addPage()
  doc.text('Continuation page record', 14, 30)
  drawWalletVibeLogoMark(doc, 14, 40, 12)
  drawPdfWatermark(doc, { opacity: 0.068 })
  applyWatermarkAndFooters(doc, {
    runningTitle: 'WalletVibe Expenses Statement',
    runningRight: 'All Time',
    footerNote: 'Confidential',
  })

  const rawPdf = doc.output()
  assert.match(rawPdf, /^%PDF-/)
  assert.equal(doc.internal.getNumberOfPages(), 2)
  // Both pages must contain ExtGState opacity definitions for the logo watermark and footer URL text
  assert.match(rawPdf, /\/ExtGState/)
  assert.ok(rawPdf.includes(PDF_APP_URL))
  assert.ok(rawPdf.includes('Page 1 of 2'))
  assert.ok(rawPdf.includes('Page 2 of 2'))
  assert.ok(!rawPdf.includes('₹'), 'PDF Helvetica text stream must not emit unsupported rupee glyph')
})

test('inline options panel avoids collapsing the bottom sheet on pointerdown during field switching', () => {
  const inlineSrc = read('src/components/InlineOptionsPanel.jsx')
  assert.doesNotMatch(inlineSrc, /addEventListener\('pointerdown',\s*outside/)
  assert.match(inlineSrc, /addEventListener\('pointerdown',\s*onPointerDown,\s*true\)/)
  assert.match(inlineSrc, /addEventListener\('pointerup',\s*onPointerUp,\s*true\)/)
  assert.match(inlineSrc, /addEventListener\('pointercancel',\s*onPointerCancel,\s*true\)/)
  assert.match(inlineSrc, /addEventListener\('click',\s*onClick,\s*true\)/)
  assert.match(inlineSrc, /if \(pendingDismiss\) return/)

  const drawerSrc = read('src/components/EntryDrawer.jsx')
  assert.match(drawerSrc, /backdropDownRef\.current = event\.target === event\.currentTarget/)
  assert.match(drawerSrc, /if \(startedOnBackdrop && event\.target === event\.currentTarget\) onClose\?\.\(\)/)
})

test('all print and PDF export pipelines apply WalletVibe logo watermark and cohesive theme', () => {
  const reportsSrc = read('src/components/ReportsView.jsx')
  const pdfShareSrc = read('src/utils/pdfShareUtils.js')
  const stylesSrc = read('src/styles.css')

  // PDF share utilities use shared branding & watermark overlay
  assert.match(pdfShareSrc, /applyWatermarkAndFooters/)
  assert.match(pdfShareSrc, /drawPdfHeader/)
  assert.match(pdfShareSrc, /formatRecipients/)

  // Reports PDF stays lazily loaded and applies watermark after autoTable
  assert.match(reportsSrc, /import\('\.\.\/utils\/pdfBranding'\)/)
  assert.match(reportsSrc, /applyWatermarkAndFooters\(doc/)
  assert.doesNotMatch(reportsSrc, /setTextColor\(30,\s*58,\s*138\)/)
  assert.doesNotMatch(reportsSrc, /color:\s*'#1e3a8a'/)

  // Print layout supports all 3 modules (expense, lending, bank), WalletVibeLogo, and repeating print watermark
  assert.match(reportsSrc, /className="print-watermark"/)
  assert.match(reportsSrc, /<WalletVibeLogo size=\{38\} className="print-header-logo" \/>/)
  assert.match(reportsSrc, /reportType === 'bank'[\s\S]*?Bank Account/)
  assert.match(stylesSrc, /\.print-watermark\s*\{[\s\S]*?position:\s*fixed\s*!important/)
  assert.match(stylesSrc, /\.print-header\s*\{[\s\S]*?background:\s*#202b27\s*!important/)
  assert.equal((stylesSrc.match(/@media print\s*\{/g) || []).length, 1, 'Expected a single consolidated @media print block')
})
