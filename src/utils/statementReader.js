/**
 * Lazy-loaded browser statement reader.
 * Parses digital PDFs, unencrypted & password-protected Excel (.xlsx/.xls),
 * CSV, TSV, TXT, and global open banking formats (OFX/QFX, QIF, MT940, CAMT.053 XML)
 * entirely on the user's device.
 *
 * Uses a locally bundled pdf.js worker (?url) so strict `worker-src 'self'`
 * CSP rules work with zero external CDN requests.
 */

import {
  decryptEncryptedOfficeFile,
  isEncryptedOfficeFile,
  OfficePasswordError,
} from './officeCrypto.js'
import {
  parsePdfStatementPages,
  parseSpreadsheetRows,
  parseTextStatement,
} from './bankStatementParsers.js'

export class StatementPasswordError extends Error {
  constructor(code, fileType, message) {
    super(message)
    this.name = 'StatementPasswordError'
    this.code = code // 'PASSWORD_REQUIRED' | 'WRONG_PASSWORD'
    this.fileType = fileType // 'pdf' | 'excel'
  }
}

const LOCAL_EXT_RE = /\.(pdf|xlsx|xls|csv|tsv|txt|ofx|qfx|qif|mt940|sta|940|xml)$/i

let pdfWorkerConfigured = false

async function loadPdfJs() {
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  if (!pdfWorkerConfigured) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default
    pdfWorkerConfigured = true
  }
  return pdfjs
}

async function extractPdfPages(arrayBuffer, password, onProgress) {
  const pdfjs = await loadPdfJs()
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(arrayBuffer.slice(0)),
    password: password || undefined,
    isEvalSupported: false,
    useSystemFonts: true,
  })

  let pdf
  try {
    pdf = await loadingTask.promise
  } catch (err) {
    if (err?.name === 'PasswordException') {
      const wrong = err.code === 2 || /incorrect/i.test(String(err.message || ''))
      throw new StatementPasswordError(
        wrong ? 'WRONG_PASSWORD' : 'PASSWORD_REQUIRED',
        'pdf',
        wrong ? 'Incorrect password for this PDF statement.' : 'This PDF statement is password-protected.'
      )
    }
    throw err
  }

  const totalPages = pdf.numPages
  const pages = []

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      if (onProgress && (pageNum === 1 || pageNum === totalPages || pageNum % 2 === 0)) {
        const pct = 10 + Math.round((pageNum / totalPages) * 75)
        onProgress(`Reading page ${pageNum} of ${totalPages}…`, pct)
      }
      const page = await pdf.getPage(pageNum)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()

      const words = []
      for (const item of content.items || []) {
        const text = String(item.str || '').trim()
        if (!text) continue
        const x = item.transform ? item.transform[4] : 0
        const y = item.transform ? viewport.height - item.transform[5] : 0
        const width = Math.max(0, Number(item.width) || 0)
        const height = Math.max(0, Number(item.height) || 0)
        words.push({ x, y, width, height, text })
      }
      pages.push({ page: pageNum, width: viewport.width, height: viewport.height, words })
      page.cleanup?.()
    }
  } finally {
    await pdf.destroy?.()
  }

  return pages
}

async function parseExcelBuffer(arrayBuffer, fileName, password, onProgress) {
  onProgress?.('Checking Excel file…', 20)
  let plainBytes = new Uint8Array(arrayBuffer)

  if (isEncryptedOfficeFile(plainBytes)) {
    onProgress?.('Unlocking password-protected Excel statement…', 35)
    try {
      plainBytes = await decryptEncryptedOfficeFile(plainBytes, password)
    } catch (err) {
      if (err instanceof OfficePasswordError && (err.code === 'PASSWORD_REQUIRED' || err.code === 'WRONG_PASSWORD')) {
        throw new StatementPasswordError(err.code, 'excel', err.message)
      }
      throw err
    }
  }

  onProgress?.('Reading worksheet rows…', 65)
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(plainBytes, {
    type: 'array',
    cellDates: true,
    raw: false,
  })

  for (const sheetName of workbook.SheetNames || []) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false })
    const parsed = parseSpreadsheetRows(rows, fileName)
    if (parsed && parsed.items.length > 0) return parsed
  }

  return {
    needsAiFallback: true,
    reason: 'Could not recognize the Excel table headers automatically. Run AI extraction instead?',
    items: [],
  }
}

export function canParseLocally(file) {
  return Boolean(file?.name && LOCAL_EXT_RE.test(file.name))
}

export async function parseStatementFileLocally(file, { password = '', onProgress } = {}) {
  const name = (file?.name || '').toLowerCase()

  if (name.endsWith('.pdf') || file?.type === 'application/pdf') {
    onProgress?.('Opening PDF locally (private, on-device)…', 8)
    const buf = await file.arrayBuffer()
    const pages = await extractPdfPages(buf, password, onProgress)
    onProgress?.('Extracting transactions…', 90)
    const result = parsePdfStatementPages(pages, file.name)
    onProgress?.('Done', 100)
    return { ...result, fileName: file.name, local: true }
  }

  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const buf = await file.arrayBuffer()
    const result = await parseExcelBuffer(buf, file.name, password, onProgress)
    onProgress?.('Done', 100)
    return { ...result, fileName: file.name, local: true }
  }

  if (/\.(csv|tsv|txt|ofx|qfx|qif|mt940|sta|940|xml)$/.test(name)) {
    onProgress?.('Reading statement file locally…', 35)
    const text = await file.text()
    const parsed = parseTextStatement(text, file.name)
    if (parsed && parsed.items.length > 0) {
      onProgress?.('Done', 100)
      return { ...parsed, fileName: file.name, local: true }
    }
    return {
      needsAiFallback: true,
      reason: 'Could not recognize this statement layout automatically. Run AI extraction instead?',
      items: [],
      fileName: file.name,
      local: true,
    }
  }

  return {
    needsAiFallback: true,
    reason: 'Format requires AI extraction.',
    items: [],
    fileName: file?.name || '',
    local: false,
  }
}
