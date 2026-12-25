/**
 * Shared WalletVibe PDF branding, vector logo mark, watermark, header/footer,
 * and Helvetica-safe formatting utilities.
 *
 * Uses WalletVibe's canonical palette (#202b27 charcoal, #286348 forest green,
 * #f3f2ee warm neutral) and draws the logo mark from public/favicon.svg as
 * crisp synchronous vectors so exports work offline in PWA/TWA shells too.
 */

export const PDF_THEME = {
  charcoal: [32, 43, 39],        // #202b27
  charcoalSoft: [44, 59, 50],    // #2c3b32
  accent: [40, 99, 72],          // #286348
  accentDark: [29, 80, 58],      // #1d503a
  accentMid: [62, 125, 98],      // #3e7d62
  accentLight: [189, 217, 201],  // #bdd9c9
  accentSoft: [237, 245, 240],   // #edf5f0
  accentBorder: [184, 216, 197], // #b8d8c5
  bodyBg: [243, 242, 238],       // #f3f2ee
  subtleBg: [244, 245, 240],     // #f4f5f0
  cardBg: [255, 255, 255],       // #ffffff
  border: [225, 227, 220],       // #e1e3dc
  borderStrong: [203, 210, 201], // #cbd2c9
  ink: [37, 45, 41],             // #252d29
  inkSecondary: [89, 101, 93],   // #59655d
  inkMuted: [115, 124, 117],     // #737c75
  positive: [31, 102, 73],       // #1f6649
  positiveBg: [238, 246, 241],   // #eef6f1
  negative: [168, 56, 56],       // #a83838
  negativeBg: [251, 242, 242],   // #fbf2f2
  amber: [143, 94, 20],          // #8f5e14
  amberBg: [251, 245, 232],      // #fbf5e8
  white: [255, 255, 255],
  headerSubtle: [194, 223, 205], // #c2dfcd
}

export const PDF_APP_URL = 'https://walletvibe.netlify.app'

export function formatRecipients(value, fallback = 'Self') {
  if (!value) return fallback
  const parts = String(value).split('|||').map((part) => part.trim()).filter(Boolean)
  return parts.length ? parts.join(', ') : fallback
}

export function formatPdfDate(input, { fallback = '—', compact = false } = {}) {
  if (!input) return fallback
  const d = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(d.getTime())) return typeof input === 'string' && input.trim() ? input.slice(0, 10) : fallback
  const day = String(d.getDate()).padStart(2, '0')
  const mon = d.toLocaleString('en-IN', { month: 'short' })
  const yr = compact ? String(d.getFullYear()).slice(-2) : String(d.getFullYear())
  return `${day} ${mon} ${yr}`
}

export function formatPdfAmount(value, { sign = '', prefix = 'Rs. ' } = {}) {
  const numeric = Number(value)
  const safe = Number.isFinite(numeric) ? numeric : 0
  const hasDecimals = Math.abs(safe % 1) > 0.004
  const formatted = Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  })
  const resolvedSign = sign === 'auto' ? (safe < 0 ? '-' : '') : sign
  return `${resolvedSign}${prefix}${formatted}`
}

/**
 * Draw the WalletVibe vector logo mark matching public/favicon.svg exactly.
 */
export function drawWalletVibeLogoMark(doc, x, y, size = 12, { tileColor = PDF_THEME.accent, showBorder = false } = {}) {
  const s = size / 40
  if (typeof doc.saveGraphicsState === 'function') doc.saveGraphicsState()

  doc.setFillColor(...tileColor)
  if (showBorder) {
    doc.setDrawColor(...PDF_THEME.accentLight)
    doc.setLineWidth(Math.max(0.2, 0.8 * s))
    doc.roundedRect(x + 2 * s, y + 2 * s, 36 * s, 36 * s, 8 * s, 8 * s, 'FD')
  } else {
    doc.roundedRect(x + 2 * s, y + 2 * s, 36 * s, 36 * s, 8 * s, 8 * s, 'F')
  }

  // Rupee glyph strokes
  doc.setDrawColor(...PDF_THEME.white)
  doc.setLineWidth(Math.max(0.25, 1.9 * s))
  if (typeof doc.setLineCap === 'function') doc.setLineCap('round')
  if (typeof doc.setLineJoin === 'function') doc.setLineJoin('round')

  doc.line(x + 14 * s, y + 11 * s, x + 26 * s, y + 11 * s)
  doc.line(x + 14 * s, y + 15.5 * s, x + 26 * s, y + 15.5 * s)
  doc.lines(
    [
      [3 * s, 1.5 * s],
      [1 * s, 2.5 * s],
      [-1 * s, 3 * s],
      [-2.5 * s, 1.5 * s],
      [-3.5 * s, 0],
      [9.5 * s, 7.5 * s],
    ],
    x + 17.5 * s,
    y + 11 * s,
    [1, 1],
    'S',
    false,
  )

  // Signature wave (cubic Bezier conversion of M9,30 Q14.5,32.4 20,30 T31,30)
  doc.setDrawColor(...PDF_THEME.accentLight)
  doc.setLineWidth(Math.max(0.18, 1.0 * s))
  doc.lines(
    [
      [3.6667 * s, 1.6 * s, 7.3333 * s, 1.6 * s, 11 * s, 0],
      [3.6667 * s, -1.6 * s, 7.3333 * s, -1.6 * s, 11 * s, 0],
    ],
    x + 9 * s,
    y + 30 * s,
    [1, 1],
    'S',
    false,
  )

  if (typeof doc.restoreGraphicsState === 'function') doc.restoreGraphicsState()
}

/**
 * Draw a centered translucent WalletVibe logo + wordmark watermark on the active page.
 * Call in a final pass after autoTable so striped row fills never obscure it.
 */
export function drawPdfWatermark(doc, { label = 'WalletVibe', opacity = 0.068, logoSize = 48 } = {}) {
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const centerX = pageWidth / 2
  const centerY = pageHeight / 2
  const logoX = centerX - logoSize / 2
  const logoY = centerY - logoSize / 2 - 4

  if (typeof doc.saveGraphicsState === 'function') doc.saveGraphicsState()
  if (typeof doc.GState === 'function' && typeof doc.setGState === 'function') {
    doc.setGState(new doc.GState({ opacity }))
  }

  drawWalletVibeLogoMark(doc, logoX, logoY, logoSize, { tileColor: PDF_THEME.accent })

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(17)
  doc.setTextColor(...PDF_THEME.accentDark)
  doc.text(label, centerX, logoY + logoSize + 8, { align: 'center' })

  if (typeof doc.restoreGraphicsState === 'function') doc.restoreGraphicsState()
}

/**
 * Draw the branded charcoal + forest-green header banner on page 1.
 * Returns the recommended Y offset where the document body should begin.
 */
export function drawPdfHeader(doc, { title = 'WalletVibe', subtitle = 'Personal Financial Statement', metaLines = [], height = 34 } = {}) {
  const pageWidth = doc.internal.pageSize.getWidth()

  doc.setFillColor(...PDF_THEME.charcoal)
  doc.rect(0, 0, pageWidth, height, 'F')

  // Forest-green bottom accent rule
  doc.setFillColor(...PDF_THEME.accent)
  doc.rect(0, height - 1.6, pageWidth, 1.6, 'F')

  // Vector logo badge
  const logoSize = 14
  const logoY = (height - 1.6 - logoSize) / 2
  drawWalletVibeLogoMark(doc, 13, logoY, logoSize, { tileColor: PDF_THEME.accent, showBorder: true })

  // Title & subtitle
  const textX = 31
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(18)
  doc.setTextColor(...PDF_THEME.white)
  doc.text(title, textX, logoY + 6.5)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(...PDF_THEME.headerSubtle)
  doc.text(subtitle, textX, logoY + 12)

  // Right-aligned metadata stack
  if (metaLines.length > 0) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(...PDF_THEME.headerSubtle)
    const rightX = pageWidth - 14
    const startY = logoY + (metaLines.length === 1 ? 8 : metaLines.length === 2 ? 5.5 : 3.5)
    metaLines.forEach((line, idx) => {
      if (idx === 0) doc.setTextColor(...PDF_THEME.white)
      else doc.setTextColor(...PDF_THEME.headerSubtle)
      doc.text(String(line), rightX, startY + idx * 4.6, { align: 'right' })
    })
  }

  return height + 8
}

/**
 * Draw a compact running header on continuation pages (page 2+).
 */
export function drawPdfContinuationHeader(doc, { title = 'WalletVibe Statement', rightText = '' } = {}) {
  const pageWidth = doc.internal.pageSize.getWidth()
  drawWalletVibeLogoMark(doc, 14, 5.5, 7, { tileColor: PDF_THEME.accent })

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.5)
  doc.setTextColor(...PDF_THEME.charcoal)
  doc.text(title, 23, 10.2)

  if (rightText) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(...PDF_THEME.inkMuted)
    doc.text(rightText, pageWidth - 14, 10.2, { align: 'right' })
  }

  doc.setDrawColor(...PDF_THEME.border)
  doc.setLineWidth(0.3)
  doc.line(14, 14, pageWidth - 14, 14)
}

/**
 * Draw a single branded footer line on the current page.
 */
export function drawPdfFooter(doc, pageNumber, pageCount, { note = 'Confidential' } = {}) {
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const lineY = pageHeight - 14.5
  const textY = pageHeight - 9.5

  doc.setDrawColor(...PDF_THEME.border)
  doc.setLineWidth(0.35)
  doc.line(14, lineY, pageWidth - 14, lineY)

  drawWalletVibeLogoMark(doc, 14, textY - 4.1, 5.4, { tileColor: PDF_THEME.accent })

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(...PDF_THEME.inkMuted)
  doc.text(`WalletVibe Personal Finance  |  ${PDF_APP_URL}`, 21, textY)

  const rightText = note ? `${note}  |  Page ${pageNumber} of ${pageCount}` : `Page ${pageNumber} of ${pageCount}`
  doc.text(rightText, pageWidth - 14, textY, { align: 'right' })
}

/**
 * Apply continuation headers (page 2+), centered logo watermark (every page),
 * and branded footer (every page) in a final overlay pass after table rendering.
 */
export function applyWatermarkAndFooters(doc, {
  runningTitle = 'WalletVibe Financial Statement',
  runningRight = '',
  footerNote = 'Confidential',
  watermarkLabel = 'WalletVibe',
  watermarkOpacity = 0.068,
  watermarkLogoSize = 48,
} = {}) {
  const pageCount = doc.internal.getNumberOfPages()
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i)
    if (i > 1 && runningTitle) {
      drawPdfContinuationHeader(doc, { title: runningTitle, rightText: runningRight })
    }
    drawPdfWatermark(doc, {
      label: watermarkLabel,
      opacity: watermarkOpacity,
      logoSize: watermarkLogoSize,
    })
    drawPdfFooter(doc, i, pageCount, { note: footerNote })
  }
}

/**
 * Draw a warm-neutral KPI card grid row inside a PDF page.
 */
export function drawPdfKpiRow(doc, startY, cards = [], { gap = 4, height = 19, marginX = 14 } = {}) {
  if (!cards.length) return startY
  const pageWidth = doc.internal.pageSize.getWidth()
  const totalWidth = pageWidth - marginX * 2
  const cardWidth = (totalWidth - gap * (cards.length - 1)) / cards.length

  cards.forEach((card, idx) => {
    const x = marginX + idx * (cardWidth + gap)
    doc.setFillColor(...(card.bg || PDF_THEME.subtleBg))
    doc.setDrawColor(...(card.border || PDF_THEME.border))
    doc.setLineWidth(0.3)
    doc.roundedRect(x, startY, cardWidth, height, 2.5, 2.5, 'FD')

    // Subtle left accent bar inside KPI card
    if (card.accent) {
      doc.setFillColor(...card.accent)
      doc.roundedRect(x + 2, startY + 3.2, 1.3, height - 6.4, 0.6, 0.6, 'F')
    }

    const tx = x + (card.accent ? 6 : 4.5)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.8)
    doc.setTextColor(...PDF_THEME.inkMuted)
    doc.text(String(card.label || '').toUpperCase(), tx, startY + 6.8)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(card.fontSize || 11.5)
    doc.setTextColor(...(card.color || PDF_THEME.charcoal))
    doc.text(String(card.value || '—'), tx, startY + 13.8, { maxWidth: cardWidth - (tx - x) - 3 })

    if (card.sub) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6.5)
      doc.setTextColor(...PDF_THEME.inkSecondary)
      doc.text(String(card.sub), tx, startY + 17.2, { maxWidth: cardWidth - (tx - x) - 3 })
    }
  })

  return startY + height + 6
}
