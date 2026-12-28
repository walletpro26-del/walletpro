import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  detectBankName,
  detectPaymentApp,
  inferDateOrder,
  isPaymentGatewayName,
  matchImportDuplicates,
  parseCamt053Xml,
  parseDelimitedText,
  parseMt940Statement,
  parseOfxStatement,
  parsePdfStatementPages,
  parseQifStatement,
  parseSpreadsheetRows,
  parseStatementAmount,
  parseStatementDate,
  parseTextStatement,
  resolveRealBankName,
  summarizeBanks,
  verifyRunningBalances,
} from '../src/utils/bankStatementParsers.js'
import { isEncryptedOfficeFile, isOleCompoundFile } from '../src/utils/officeCrypto.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('parses Indian, US, UK, and European dates, amounts, and bank names safely', () => {
  assert.equal(parseStatementDate('01-Jan-2026'), '2026-01-01')
  assert.equal(parseStatementDate('02 Jun, 2026'), '2026-06-02')
  assert.equal(parseStatementDate('Oct 24, 2026'), '2026-10-24')
  assert.equal(parseStatementDate('27/12/26', 'DMY'), '2026-12-27')
  assert.equal(parseStatementDate('05/10/2026', 'MDY'), '2026-05-10')
  assert.equal(parseStatementDate('05/10/2026', 'DMY'), '2026-10-05')
  assert.equal(inferDateOrder(['05/21/2026', '05/22/2026'], 'DMY'), 'MDY')
  assert.equal(inferDateOrder(['21/05/2026', '22/05/2026'], 'MDY'), 'DMY')

  assert.deepEqual(parseStatementAmount('₹1,25,450.50'), { value: 125450.5, sign: 1, drcr: '' })
  assert.deepEqual(parseStatementAmount('1.234,56 €'), { value: 1234.56, sign: 1, drcr: '' })
  assert.deepEqual(parseStatementAmount('(250.75)'), { value: 250.75, sign: -1, drcr: '' })
  assert.deepEqual(parseStatementAmount('450.00 (DR)'), { value: 450, sign: -1, drcr: 'DR' })
  assert.deepEqual(parseStatementAmount("1'234.50 CHF"), { value: 1234.5, sign: 1, drcr: '' })
  assert.equal(parseStatementAmount('—'), null)

  assert.equal(detectBankName('Jammu & Kashmir Bank 1234'), 'J&K Bank')
  assert.equal(detectBankName('HDFC0001234 statement'), 'HDFC Bank')
  assert.equal(detectBankName('SBIN0004321'), 'SBI')
  assert.equal(detectBankName('Revolut statement'), 'Revolut')
  assert.equal(detectBankName('Chase Checking'), 'Chase')

  // SBI Excel whose UPI rows reference counterparty J&K Bank ("jaka") must stay SBI!
  const sbiRows = [
    ['Account Statement', 'State Bank of India'],
    ['IFS Code', 'SBIN0001478'],
    [''],
    ['Txn Date', 'Description', 'Debit', 'Credit', 'Balance'],
    ['02 Jan 2026', 'WDL TFR UPI/DR/123456789012/Self/jaka/Sent', '500.00', '', '9500.00'],
    ['03 Jan 2026', 'WDL TFR UPI/DR/123456789013/Shop/hdfc/Pay', '200.00', '', '9300.00'],
  ]
  const sbiRes = parseSpreadsheetRows(sbiRows, 'AccountStatement_27122026.xlsx')
  assert.equal(sbiRes.bank, 'SBI')
  assert.equal(sbiRes.items.length, 2)
  assert.equal(sbiRes.items[0].bank, 'SBI')
  assert.equal(sbiRes.items[1].bank, 'SBI')
})

test('parses Google Pay, PhonePe (skipping FAILED), and Paytm PDFs', () => {
  const gpayWords = [
    { x: 24, y: 120, width: 140, height: 10, text: 'Transaction statement' },
    { x: 24, y: 150, width: 160, height: 10, text: '01 June 2026 - 30 November 2026' },
    { x: 24, y: 210, width: 60, height: 10, text: 'Date & time' },
    { x: 135, y: 210, width: 100, height: 10, text: 'Transaction details' },
    { x: 520, y: 210, width: 40, height: 10, text: 'Amount' },
    { x: 24, y: 240, width: 60, height: 10, text: '01 Jun, 2026' },
    { x: 135, y: 240, width: 130, height: 10, text: 'Paid to Sample Store' },
    { x: 530, y: 240, width: 35, height: 10, text: '₹450' },
    { x: 135, y: 256, width: 170, height: 8, text: 'UPI reference number: 600000000001' },
    { x: 150, y: 272, width: 160, height: 8, text: 'Paid by Jammu & Kashmir Bank 0000' },
    { x: 24, y: 310, width: 60, height: 10, text: '02 Jun, 2026' },
    { x: 135, y: 310, width: 140, height: 10, text: 'Received from Friend A' },
    { x: 526, y: 310, width: 40, height: 10, text: '₹1,200' },
    { x: 135, y: 326, width: 170, height: 8, text: 'UPI reference number: 600000000002' },
    { x: 150, y: 342, width: 140, height: 8, text: 'Received in HDFC Bank 9999' },
  ]
  const gRes = parsePdfStatementPages([{ page: 1, width: 595, height: 842, words: gpayWords }], 'gpay.pdf')
  assert.equal(gRes.format, 'gpay_pdf')
  assert.equal(gRes.gateway, 'Google Pay')
  assert.equal(gRes.items.length, 2)
  assert.equal(gRes.items[0].debit, 450)
  assert.equal(gRes.items[0].bank, 'J&K Bank')
  assert.equal(gRes.items[0].gateway, 'Google Pay')
  assert.equal(gRes.items[1].credit, 1200)
  assert.equal(gRes.items[1].bank, 'HDFC Bank')
  assert.equal(gRes.items[1].gateway, 'Google Pay')
  assert.deepEqual(gRes.bankNames, ['HDFC Bank', 'J&K Bank'])
  assert.equal(isPaymentGatewayName('Google Pay'), true)
  assert.equal(isPaymentGatewayName('PhonePe'), true)
  assert.equal(isPaymentGatewayName('Paytm Payments Bank'), false)
  assert.equal(detectBankName('UPI/PAYTM/123456789012', ''), '')
  assert.equal(detectPaymentApp('Paid via GPay'), 'Google Pay')
  assert.equal(resolveRealBankName('Google Pay', 'UPI/JAKA/612345678901/DR/Store'), 'J&K Bank')
  assert.equal(resolveRealBankName('Google Pay', 'Reward Cashback'), 'Unknown Bank')
  assert.equal(summarizeBanks(gRes.items).displayLabel, 'HDFC Bank + J&K Bank')

  const phonePeWords = [
    { x: 20, y: 60, width: 160, height: 10, text: 'PhonePe Transaction Statement' },
    { x: 20, y: 120, width: 60, height: 10, text: 'Oct 20, 2026' },
    { x: 120, y: 120, width: 120, height: 10, text: 'Paid to Bakery' },
    { x: 380, y: 120, width: 40, height: 10, text: 'DEBIT' },
    { x: 460, y: 120, width: 40, height: 10, text: '₹220' },
    { x: 120, y: 136, width: 140, height: 8, text: 'UTR No: 612345678901' },
    { x: 120, y: 150, width: 120, height: 8, text: 'Debited from HDFC Bank' },
    { x: 20, y: 190, width: 60, height: 10, text: 'Oct 21, 2026' },
    { x: 120, y: 190, width: 120, height: 10, text: 'Paid to Shop B' },
    { x: 380, y: 190, width: 40, height: 10, text: 'DEBIT' },
    { x: 460, y: 190, width: 40, height: 10, text: '₹999' },
    { x: 120, y: 206, width: 80, height: 8, text: 'Status: FAILED' },
  ]
  const ppRes = parsePdfStatementPages([{ page: 1, width: 595, height: 842, words: phonePeWords }], 'phonepe.pdf')
  assert.equal(ppRes.format, 'phonepe_pdf')
  assert.equal(ppRes.items.length, 1)
  assert.equal(ppRes.items[0].debit, 220)
  assert.equal(ppRes.items[0].bank, 'HDFC Bank')

  const paytmWords = [
    { x: 20, y: 60, width: 160, height: 10, text: 'Paytm Passbook Payments History' },
    { x: 20, y: 120, width: 70, height: 10, text: '22 Oct, 2026' },
    { x: 120, y: 120, width: 130, height: 10, text: 'Paid to Metro Rail' },
    { x: 460, y: 120, width: 40, height: 10, text: '-₹60' },
    { x: 120, y: 136, width: 130, height: 8, text: 'UPI Ref No: 699999999901' },
  ]
  const ptRes = parsePdfStatementPages([{ page: 1, width: 595, height: 842, words: paytmWords }], 'paytm.pdf')
  assert.equal(ptRes.format, 'paytm_pdf')
  assert.equal(ptRes.gateway, 'Paytm')
  assert.equal(ptRes.items.length, 1)
  assert.equal(ptRes.items[0].debit, 60)
  assert.equal(ptRes.items[0].bank, 'Unknown Bank')
  assert.equal(ptRes.items[0].gateway, 'Paytm')
})

test('parses kerned headers, merged spans, wrapped rows, and single-amount Dr/Cr PDFs', () => {
  const words = [
    { x: 36, y: 320, width: 23, height: 10, text: 'Date' },
    { x: 180, y: 320, width: 12, height: 10, text: 'Pa' },
    { x: 192, y: 320, width: 8, height: 10, text: 'rt' },
    { x: 200, y: 320, width: 30, height: 10, text: 'iculars' },
    { x: 469, y: 320, width: 58, height: 10, text: 'Withdrawals' },
    { x: 614, y: 320, width: 42, height: 10, text: 'Deposits' },
    { x: 710, y: 320, width: 37, height: 10, text: 'Balance' },
    { x: 181, y: 364, width: 260, height: 9, text: 'UPI/YESB/600000000010/DR/SampleMerchant/P2' },
    { x: 37, y: 368, width: 63, height: 9, text: '01-Jan-2026' },
    { x: 470, y: 368, width: 30, height: 9, text: '30.00' },
    { x: 711, y: 368, width: 40, height: 9, text: '1,052.11' },
    { x: 181, y: 372, width: 8, height: 9, text: 'M' },
    { x: 37, y: 404, width: 63, height: 9, text: '02-Jan-2026' },
    { x: 181, y: 404, width: 320, height: 9, text: 'UPI/JAKA/600000000011/DR/UtilityPay/P2P 400.00' },
    { x: 711, y: 404, width: 40, height: 9, text: '652.11' },
    { x: 37, y: 432, width: 63, height: 9, text: '03-Jan-2026' },
    { x: 181, y: 432, width: 120, height: 9, text: 'NEFT-Salary Credit' },
    { x: 614, y: 432, width: 48, height: 9, text: '5,000.00' },
    { x: 711, y: 432, width: 46, height: 9, text: '5,652.11' },
  ]
  const res = parsePdfStatementPages([{ page: 1, width: 842, height: 1191, words }], 'sample.pdf')
  assert.equal(res.items.length, 3)
  assert.equal(res.balanceCheck.ok, true)
  assert.equal(res.balanceCheck.matched, 2)

  // Kotak-style single Amount + Dr/Cr column PDF
  const kotakWords = [
    { x: 20, y: 80, width: 150, height: 10, text: 'Kotak Mahindra Bank' },
    { x: 20, y: 120, width: 40, height: 10, text: 'Date' },
    { x: 120, y: 120, width: 80, height: 10, text: 'Description' },
    { x: 350, y: 120, width: 45, height: 10, text: 'Amount' },
    { x: 430, y: 120, width: 35, height: 10, text: 'Dr/Cr' },
    { x: 490, y: 120, width: 50, height: 10, text: 'Balance' },
    { x: 20, y: 150, width: 60, height: 9, text: '01-05-2026' },
    { x: 120, y: 150, width: 90, height: 9, text: 'Coffee Shop' },
    { x: 350, y: 150, width: 40, height: 9, text: '150.00' },
    { x: 430, y: 150, width: 18, height: 9, text: 'DR' },
    { x: 490, y: 150, width: 70, height: 9, text: '9,850.00 (Cr)' },
    { x: 20, y: 175, width: 60, height: 9, text: '02-05-2026' },
    { x: 120, y: 175, width: 90, height: 9, text: 'Refund' },
    { x: 350, y: 175, width: 40, height: 9, text: '500.00' },
    { x: 430, y: 175, width: 18, height: 9, text: 'CR' },
    { x: 490, y: 175, width: 70, height: 9, text: '10,350.00 (Cr)' },
  ]
  const kRes = parsePdfStatementPages([{ page: 1, width: 595, height: 842, words: kotakWords }], 'kotak.pdf')
  assert.equal(kRes.bank, 'Kotak Mahindra Bank')
  assert.equal(kRes.items.length, 2)
  assert.equal(kRes.items[0].debit, 150)
  assert.equal(kRes.items[1].credit, 500)
  assert.equal(kRes.balanceCheck.ok, true)
})

test('parses HDFC, ICICI, SBI, Barclays UK, Revolut, and Chase CSV/Excel layouts', () => {
  // HDFC with metadata + Closing Balance*
  const hdfc = parseSpreadsheetRows([
    ['HDFC BANK Ltd.'],
    ['Account Statement'],
    ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance*'],
    ['01/04/26', 'UPI-GROCERY', '600001234567', '01/04/26', '250.00', '', '9750.00'],
    ['02/04/26', 'NEFT-SALARY', '600001234568', '02/04/26', '', '5000.00', '14750.00'],
  ], 'hdfc.xlsx')
  assert.equal(hdfc.bank, 'HDFC Bank')
  assert.equal(hdfc.balanceCheck.ok, true)
  assert.match(hdfc.items[0].description, /600001234567/)

  // ICICI with S.No. and Value Date before Transaction Date
  const icici = parseSpreadsheetRows([
    ['S.No.', 'Value Date', 'Transaction Date', 'Cheque Number', 'Transaction Remarks', 'Withdrawal Amount', 'Deposit Amount', 'Balance'],
    ['1', '03/04/2026', '02/04/2026', '', 'UPI/Swiggy', '300.00', '', '4700.00'],
  ], 'icici.xls')
  assert.equal(icici.items[0].date, '2026-04-02')
  assert.equal(icici.items[0].debit, 300)

  // Barclays UK Money Out / Money In
  const uk = parseSpreadsheetRows(parseDelimitedText([
    'Date,Description,Money Out,Money In,Balance',
    '14/05/2026,Tesco,45.20,,954.80',
    '15/05/2026,Payroll,,2500.00,3454.80',
  ].join('\n')), 'barclays.csv')
  assert.equal(uk.bank, 'Barclays')
  assert.equal(uk.balanceCheck.ok, true)

  // Chase US MM/DD/YYYY + signed Amount
  const us = parseSpreadsheetRows(parseDelimitedText([
    'Posting Date,Description,Amount,Balance',
    '05/14/2026,Whole Foods,-82.40,1917.60',
    '05/15/2026,Direct Deposit,1500.00,3417.60',
  ].join('\n')), 'chase.csv')
  assert.equal(us.bank, 'Chase')
  assert.equal(us.items[0].date, '2026-05-14')
  assert.equal(us.items[0].debit, 82.4)
  assert.equal(us.balanceCheck.ok, true)
})

test('parses global open formats: OFX/QFX, QIF, SWIFT MT940, and ISO 20022 CAMT.053 XML', () => {
  const ofx = `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-49.99<FITID>TXN101<NAME>Netflix</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261102<TRNAMT>1000.00<FITID>TXN102<NAME>Payroll</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`
  assert.equal(parseOfxStatement(ofx).items.length, 2)
  assert.equal(parseTextStatement(ofx, 'stmt.ofx').items[0].debit, 49.99)

  const qif = `!Type:Bank\nD11/01/2026\nT-120.50\nPMarket\nMWeekly groceries\n^\nD11/02/2026\nT500.00\nPClient\n^`
  assert.equal(parseQifStatement(qif).items.length, 2)

  const mt940 = `:20:STMT\n:25:123456\n:60F:C261101INR1000,00\n:61:2611021102D250,00NTRFNONREF//B1\n:86:Coffee Shop\n:61:2611031103C500,00NTRFNONREF//B2\n:86:Salary\n:62F:C261103INR1250,00`
  const mRes = parseMt940Statement(mt940)
  assert.equal(mRes.items.length, 2)
  assert.equal(mRes.balanceCheck.ok, true)

  const camt = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Ntry><Amt Ccy="EUR">75.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-11-04</Dt></BookgDt><NtryDtls><TxDtls><RmtInf><Ustrd>Train Ticket</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`
  const cRes = parseCamt053Xml(camt)
  assert.equal(cRes.items.length, 1)
  assert.equal(cRes.items[0].debit, 75)
})

test('1-to-1 overlapping duplicate matching handles Jan-Feb -> Feb-Jul accurately without false positives', () => {
  // Existing DB from Jan-Feb import (includes TWO legitimate ₹40 teas at the same shop on Feb 10)
  const existing = [
    { date: '2026-02-10', bank: 'HDFC Bank', description: 'UPI-TEA SHOP', debit: 40, credit: 0, balance: 960 },
    { date: '2026-02-10', bank: 'HDFC Bank', description: 'UPI-TEA SHOP', debit: 40, credit: 0, balance: 920 },
    { date: '2026-02-15', bank: 'HDFC Bank', description: 'UPI-GROCERY', debit: 500, credit: 0, balance: 420 },
    { date: '2026-02-20', bank: 'J&K Bank', description: 'UPI/JAKA/600000999888/DR/BOOKSTORE', debit: 300, credit: 0, balance: 1200 },
  ]

  // Re-import Feb-Jul (contains those exact overlapping entries PLUS a 3rd ₹40 tea, a different ₹500 merchant on Feb 15,
  // a ₹500 debit on SBI on Feb 15, and a fresh July row)
  const candidates = [
    { date: '2026-02-10', bank: 'HDFC Bank', description: 'UPI-TEA SHOP', debit: 40, credit: 0, balance: 960 },
    { date: '2026-02-10', bank: 'HDFC Bank', description: 'UPI-TEA SHOP', debit: 40, credit: 0, balance: 920 },
    { date: '2026-02-10', bank: 'HDFC Bank', description: 'UPI-TEA SHOP', debit: 40, credit: 0, balance: 880 }, // NEW 3rd tea!
    { date: '2026-02-15', bank: 'HDFC Bank', description: 'UPI-GROCERY', debit: 500, credit: 0, balance: 420 }, // overlap
    { date: '2026-02-15', bank: 'HDFC Bank', description: 'UPI-PHARMACY', debit: 500, credit: 0, balance: 200 }, // DIFFERENT merchant!
    { date: '2026-02-15', bank: 'SBI', description: 'UPI-GROCERY', debit: 500, credit: 0, balance: 420 }, // DIFFERENT bank!
    { date: '2026-02-21', bank: 'Google Pay', description: 'Paid to Bookstore · UPI Ref 600000999888', debit: 300, credit: 0, balance: null }, // cross-format RRN!
    { date: '2026-07-01', bank: 'HDFC Bank', description: 'NEFT-SALARY', debit: 0, credit: 50000, balance: 50200 }, // new
  ]

  const result = matchImportDuplicates(candidates, existing)
  assert.deepEqual(
    result.map((r) => r.isDuplicate),
    [true, true, false, true, false, false, true, false]
  )
  assert.deepEqual(
    result.map((r) => r.selected),
    [false, false, true, false, true, true, false, true]
  )
  assert.equal(result[6].duplicateTier, 3)
  assert.equal(result[3].duplicateTier, 2)
})

test('flags scanned PDFs for AI fallback, validates CSP worker, and avoids hardcoded passwords', () => {
  const scanned = parsePdfStatementPages([{ page: 1, width: 595, height: 842, words: [] }], 'scan.pdf')
  assert.equal(scanned.needsAiFallback, true)

  const badCheck = verifyRunningBalances([
    { debit: 0, credit: 100, balance: 100 },
    { debit: 50, credit: 0, balance: 999 },
  ])
  assert.equal(badCheck.ok, false)
  assert.equal(badCheck.mismatched, 1)

  assert.equal(isOleCompoundFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), true)
  assert.equal(isEncryptedOfficeFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])), false)

  const readerSrc = fs.readFileSync(path.join(rootDir, 'src/utils/statementReader.js'), 'utf8')
  assert.match(readerSrc, /pdf\.worker\.min\.mjs\?url/)
  assert.doesNotMatch(readerSrc, /cdnjs|unpkg|jsdelivr/)

  const bankModal = fs.readFileSync(path.join(rootDir, 'src/components/BankSearchModal.jsx'), 'utf8')
  assert.match(bankModal, /matchImportDuplicates/)
  assert.match(bankModal, /New only/)
  const csvModal = fs.readFileSync(path.join(rootDir, 'src/components/CsvImportModal.jsx'), 'utf8')
  assert.match(csvModal, /matchImportDuplicates/)

  for (const rel of [
    'src/utils/officeCrypto.js',
    'src/utils/bankStatementParsers.js',
    'src/utils/statementReader.js',
    'src/components/StatementPasswordPrompt.jsx',
    'src/components/BankSearchModal.jsx',
    'src/components/CsvImportModal.jsx',
  ]) {
    assert.doesNotMatch(fs.readFileSync(path.join(rootDir, rel), 'utf8'), /50879020390/)
  }
})
