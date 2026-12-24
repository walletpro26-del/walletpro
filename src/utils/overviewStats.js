const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MAX_DETAIL_ROWS = 25

export function normalizeLendingKind(typeStr) {
  const t = String(typeStr || '').toLowerCase().trim()
  if (t === 'lend' || t.includes('loan given') || t === 'loan') return 'LEND'
  if (t === 'borrow' || t.includes('borrowed')) return 'BORROW'
  if (t.includes('they return') || t.includes('received return') || t.includes('received')) return 'THEY_RETURN'
  if (t.includes('i return') || t.includes('i returned')) return 'I_RETURN'
  if (t.includes('forgive') || t.includes('forgiven')) return 'FORGIVE'
  return 'LEND'
}

const LENDING_LABELS = {
  LEND: 'Loan Given',
  BORROW: 'Borrowed',
  THEY_RETURN: 'Received Return',
  I_RETURN: 'I Returned',
  FORGIVE: 'Forgiven',
}

export function safeAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (value == null || value === '') return 0
  const parsed = parseFloat(String(value).replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : 0
}

export function toValidDate(item) {
  const raw = item instanceof Date || typeof item === 'string' || typeof item === 'number'
    ? item
    : (item?.dateObj ?? item?.date)
  if (!raw) return null
  if (typeof raw?.toDate === 'function') {
    const dt = raw.toDate()
    return dt instanceof Date && !Number.isNaN(dt.getTime()) ? dt : null
  }
  const d = raw instanceof Date ? raw : new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

export function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function monthLabelFromKey(key) {
  const [y, m] = String(key || '').split('-').map(Number)
  if (!y || !m || m < 1 || m > 12) return key || ''
  return `${SHORT_MONTHS[m - 1]} ${y}`
}

function formatDateShort(item) {
  const d = toValidDate(item)
  if (!d) return ''
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

function formatRecipients(forWhom) {
  const raw = String(forWhom || '').trim()
  if (!raw) return ''
  return raw.includes('|||')
    ? raw.split('|||').map((p) => p.trim()).filter(Boolean).join(', ')
    : raw
}

function lastSixMonths(now = new Date()) {
  const buckets = []
  for (let offset = 5; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1)
    buckets.push({
      key: monthKey(d),
      label: SHORT_MONTHS[d.getMonth()],
      fullLabel: `${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      isCurrent: offset === 0,
    })
  }
  return buckets
}

function sortNewest(list) {
  return [...list].sort((a, b) => {
    const ta = toValidDate(a)?.getTime() ?? 0
    const tb = toValidDate(b)?.getTime() ?? 0
    return tb - ta
  })
}

export function formatINR(value, { signed = false, maxDecimals = 0 } = {}) {
  const num = Number(value) || 0
  const abs = Math.abs(num)
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  })
  if (num < 0) return `−₹${formatted}`
  if (signed && num > 0) return `+₹${formatted}`
  return `₹${formatted}`
}

export function formatCompactINR(value) {
  const num = Number(value) || 0
  const abs = Math.abs(num)
  const sign = num < 0 ? '−' : ''
  if (abs === 0) return '₹0'
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(abs >= 100_000_000 ? 0 : 1).replace(/\.0$/, '')}Cr`
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(abs >= 1_000_000 ? 0 : 1).replace(/\.0$/, '')}L`
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1).replace(/\.0$/, '')}k`
  return `${sign}₹${Math.round(abs)}`
}

function countLabel(n, singular = 'entry', plural = 'entries') {
  return `${n.toLocaleString('en-IN')} ${n === 1 ? singular : plural}`
}

export function buildExpenseOverview(expenses = [], now = new Date()) {
  const buckets = lastSixMonths(now).map((b) => ({ ...b, total: 0, count: 0 }))
  const byKey = new Map(buckets.map((b) => [b.key, b]))
  const currentKey = buckets[buckets.length - 1].key
  const monthCats = new Map()
  const allCats = new Map()
  let currentMonthTotal = 0
  let currentMonthCount = 0
  let allTotal = 0

  for (const item of expenses) {
    const amount = Math.max(0, safeAmount(item?.amount))
    if (!amount) continue
    allTotal += amount
    const category = String(item?.category || '').trim() || 'Uncategorized'
    const allEntry = allCats.get(category) || { total: 0, count: 0 }
    allEntry.total += amount
    allEntry.count += 1
    allCats.set(category, allEntry)

    const d = toValidDate(item)
    if (!d) continue
    const key = monthKey(d)
    const bucket = byKey.get(key)
    if (bucket) {
      bucket.total += amount
      bucket.count += 1
    }
    if (key === currentKey) {
      currentMonthTotal += amount
      currentMonthCount += 1
      const mEntry = monthCats.get(category) || { total: 0, count: 0 }
      mEntry.total += amount
      mEntry.count += 1
      monthCats.set(category, mEntry)
    }
  }

  const maxMonthTotal = Math.max(0, ...buckets.map((b) => b.total))
  const activeMonths = buckets.filter((b) => b.total > 0)
  const avgMonthly = activeMonths.length
    ? activeMonths.reduce((sum, b) => sum + b.total, 0) / activeMonths.length
    : 0

  const useCurrentMonth = monthCats.size > 0
  const sourceCats = useCurrentMonth ? monthCats : allCats
  const scopeTotal = useCurrentMonth ? currentMonthTotal : allTotal
  const sortedCats = [...sourceCats.entries()].sort((a, b) => b[1].total - a[1].total)
  const topCats = sortedCats.slice(0, 5).map(([name, info]) => ({
    name,
    total: info.total,
    count: info.count,
    pct: scopeTotal > 0 ? Math.round((info.total / scopeTotal) * 100) : 0,
  }))
  const maxCatTotal = Math.max(0, ...topCats.map((c) => c.total))

  return {
    totalCount: expenses.length,
    months: buckets,
    maxMonthTotal,
    avgMonthly,
    currentMonthKey: currentKey,
    currentMonthCount,
    scope: useCurrentMonth ? 'This month' : 'All time',
    scopeKey: useCurrentMonth ? currentKey : null,
    scopeTotal,
    categories: topCats.map((c) => ({
      ...c,
      barPct: maxCatTotal > 0 ? Math.max(4, Math.round((c.total / maxCatTotal) * 100)) : 0,
    })),
  }
}

export function buildLendingOverview(records = [], now = new Date()) {
  let receivable = 0
  let payable = 0
  const perPerson = new Map()
  const buckets = lastSixMonths(now).map((b) => ({ ...b, outTotal: 0, inTotal: 0, count: 0 }))
  const byKey = new Map(buckets.map((b) => [b.key, b]))

  for (const item of records) {
    const amount = Math.max(0, safeAmount(item?.amount))
    if (!amount) continue
    const kind = normalizeLendingKind(item?.type || item?.label)
    const person = String(item?.person || '').trim() || 'Unknown'
    const current = perPerson.get(person) || 0

    if (kind === 'LEND') {
      receivable += amount
      perPerson.set(person, current + amount)
    } else if (kind === 'BORROW') {
      payable += amount
      perPerson.set(person, current - amount)
    } else if (kind === 'THEY_RETURN') {
      receivable -= amount
      perPerson.set(person, current - amount)
    } else if (kind === 'I_RETURN') {
      payable -= amount
      perPerson.set(person, current + amount)
    } else if (kind === 'FORGIVE') {
      receivable -= amount
      perPerson.set(person, current - amount)
    }

    const d = toValidDate(item)
    if (!d) continue
    const bucket = byKey.get(monthKey(d))
    if (bucket) {
      bucket.count += 1
      if (kind === 'LEND' || kind === 'I_RETURN') bucket.outTotal += amount
      else if (kind === 'BORROW' || kind === 'THEY_RETURN') bucket.inTotal += amount
    }
  }

  const openPeople = [...perPerson.entries()]
    .map(([name, net]) => ({ name, net }))
    .filter((p) => Math.abs(p.net) >= 0.5)
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))

  const maxAbs = Math.max(0, ...openPeople.map((p) => Math.abs(p.net)))
  const posReceivable = Math.max(0, receivable)
  const posPayable = Math.max(0, payable)
  const splitSum = posReceivable + posPayable
  const maxFlow = Math.max(0, ...buckets.flatMap((b) => [b.outTotal, b.inTotal]))

  return {
    totalCount: records.length,
    receivable,
    payable,
    net: receivable - payable,
    receiveSharePct: splitSum > 0 ? Math.round((posReceivable / splitSum) * 100) : 50,
    openPeopleCount: openPeople.length,
    people: openPeople.slice(0, 5).map((p) => ({
      ...p,
      barPct: maxAbs > 0 ? Math.max(5, Math.round((Math.abs(p.net) / maxAbs) * 100)) : 0,
    })),
    months: buckets,
    maxFlow,
  }
}

function groupExpenseRows(items, keyFn, totalAmount) {
  const map = new Map()
  for (const item of items) {
    const amt = Math.max(0, safeAmount(item?.amount))
    const label = keyFn(item)
    const entry = map.get(label) || { total: 0, count: 0 }
    entry.total += amt
    entry.count += 1
    map.set(label, entry)
  }
  const sorted = [...map.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 6)
  const maxVal = Math.max(0, ...sorted.map(([, v]) => v.total))
  return sorted.map(([label, v]) => ({
    label,
    meta: countLabel(v.count),
    valueText: formatINR(v.total),
    pct: totalAmount > 0 ? Math.round((v.total / totalAmount) * 100) : 0,
    barPct: maxVal > 0 && v.total > 0 ? Math.max(4, Math.round((v.total / maxVal) * 100)) : 0,
    tone: 'neutral',
  }))
}

function mapExpenseItems(items) {
  return sortNewest(items).slice(0, MAX_DETAIL_ROWS).map((item, idx) => {
    const category = String(item?.category || '').trim() || 'Uncategorized'
    const whom = formatRecipients(item?.forWhom)
    const subParts = [formatDateShort(item), whom, String(item?.details || '').trim()].filter(Boolean)
    return {
      key: item?.id || `exp-${idx}`,
      title: category,
      subtitle: subParts.join(' · ') || 'Expense',
      amountText: `−${formatINR(Math.max(0, safeAmount(item?.amount)))}`,
      tone: 'negative',
      raw: item,
    }
  })
}

export function buildExpenseStatDetail(kind, expenses = [], options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const currentKey = monthKey(now)
  const todayY = now.getFullYear()
  const todayM = now.getMonth()
  const todayD = now.getDate()

  let title = 'Expense summary'
  let subtitle = ''
  let matched = []
  let breakdownTitle = 'Top categories'
  let breakdownMode = 'category'

  if (kind === 'today') {
    title = "Today's spending"
    matched = expenses.filter((e) => {
      const d = toValidDate(e)
      return d && d.getFullYear() === todayY && d.getMonth() === todayM && d.getDate() === todayD
    })
    subtitle = formatDateShort(now)
  } else if (kind === 'month') {
    const targetKey = options.monthKey || currentKey
    const label = options.monthLabel || monthLabelFromKey(targetKey)
    title = `${label} spending`
    matched = expenses.filter((e) => {
      const d = toValidDate(e)
      return d && monthKey(d) === targetKey
    })
    subtitle = 'Monthly breakdown'
  } else if (kind === 'category') {
    const catName = String(options.category || '').trim() || 'Uncategorized'
    const targetKey = options.monthKey || null
    title = catName
    matched = expenses.filter((e) => {
      const c = String(e?.category || '').trim() || 'Uncategorized'
      if (c !== catName) return false
      if (targetKey) {
        const d = toValidDate(e)
        return d && monthKey(d) === targetKey
      }
      return true
    })
    subtitle = targetKey ? `${monthLabelFromKey(targetKey)}` : (options.scopeLabel || 'All time')
    breakdownTitle = 'By recipient'
    breakdownMode = 'recipient'
  } else {
    title = kind === 'filtered'
      ? 'Total spent'
      : kind === 'transactions'
      ? 'Filtered transactions'
      : 'All-time spending'
    matched = [...expenses]
    subtitle = options.scopeLabel || 'All records'
  }

  let total = 0
  let largest = 0
  const activeMonthKeys = new Set()
  for (const e of matched) {
    const amt = Math.max(0, safeAmount(e?.amount))
    total += amt
    if (amt > largest) largest = amt
    const d = toValidDate(e)
    if (d) activeMonthKeys.add(monthKey(d))
  }

  const count = matched.length
  const avg = count > 0 ? total / count : 0
  const metrics = [
    { label: 'Entries', value: count.toLocaleString('en-IN') },
    { label: 'Average', value: formatINR(avg) },
    { label: 'Largest', value: formatINR(largest) },
  ]

  if (kind === 'total') {
    const months = activeMonthKeys.size
    const monthlyAvg = months > 0 ? total / months : 0
    metrics.splice(1, 0, { label: 'Monthly avg', value: formatINR(monthlyAvg) })
    subtitle = `${countLabel(count, 'transaction', 'transactions')} across ${countLabel(months, 'month', 'months')}`
  } else {
    if (kind === 'category' && Number.isFinite(options.scopeTotal) && options.scopeTotal > 0) {
      metrics.push({ label: 'Share', value: `${Math.round((total / options.scopeTotal) * 100)}%` })
    } else if (kind === 'month' && (!options.monthKey || options.monthKey === currentKey)) {
      const daysElapsed = Math.max(1, now.getDate())
      metrics.push({ label: 'Daily avg', value: formatINR(total / daysElapsed) })
    }
    subtitle = [subtitle, countLabel(count, 'transaction', 'transactions')].filter(Boolean).join(' · ')
  }

  const breakdown = breakdownMode === 'recipient'
    ? groupExpenseRows(matched, (e) => formatRecipients(e?.forWhom) || 'Self', total)
    : groupExpenseRows(matched, (e) => String(e?.category || '').trim() || 'Uncategorized', total)

  return {
    title,
    subtitle,
    heroLabel: kind === 'transactions' ? 'Filtered total' : 'Total',
    heroValue: formatINR(total),
    heroTone: 'neutral',
    metrics,
    breakdownTitle: breakdown.length ? breakdownTitle : '',
    breakdown: breakdown.length > 1 || kind !== 'category' ? breakdown : [],
    rowsTitle: kind === 'total' || kind === 'filtered' || kind === 'transactions' ? 'Recent entries' : 'Matching entries',
    rows: mapExpenseItems(matched),
    totalRows: count,
    emptyText: 'No matching expenses found.',
  }
}

function summarizeLendingRecords(records) {
  let lent = 0
  let borrowed = 0
  let theyReturned = 0
  let iReturned = 0
  let forgiven = 0
  let outTotal = 0
  let inTotal = 0
  const byPerson = new Map()
  const byType = new Map()

  for (const item of records) {
    const amt = Math.max(0, safeAmount(item?.amount))
    if (!amt) continue
    const kind = normalizeLendingKind(item?.type || item?.label)
    const person = String(item?.person || '').trim() || 'Unknown'
    const entry = byPerson.get(person) || { name: person, net: 0, count: 0 }
    entry.count += 1

    const typeEntry = byType.get(kind) || { total: 0, count: 0 }
    typeEntry.total += amt
    typeEntry.count += 1
    byType.set(kind, typeEntry)

    if (kind === 'LEND') {
      lent += amt
      outTotal += amt
      entry.net += amt
    } else if (kind === 'BORROW') {
      borrowed += amt
      inTotal += amt
      entry.net -= amt
    } else if (kind === 'THEY_RETURN') {
      theyReturned += amt
      inTotal += amt
      entry.net -= amt
    } else if (kind === 'I_RETURN') {
      iReturned += amt
      outTotal += amt
      entry.net += amt
    } else if (kind === 'FORGIVE') {
      forgiven += amt
      entry.net -= amt
    }
    byPerson.set(person, entry)
  }

  const receivable = lent - theyReturned - forgiven
  const payable = borrowed - iReturned
  return {
    lent,
    borrowed,
    theyReturned,
    iReturned,
    forgiven,
    outTotal,
    inTotal,
    receivable,
    payable,
    net: receivable - payable,
    people: [...byPerson.values()],
    byType,
  }
}

function mapLendingItems(items) {
  return sortNewest(items).slice(0, MAX_DETAIL_ROWS).map((item, idx) => {
    const kind = normalizeLendingKind(item?.type || item?.label)
    const amt = Math.max(0, safeAmount(item?.amount))
    const label = LENDING_LABELS[kind] || item?.label || item?.type || 'Entry'
    const isOut = kind === 'LEND' || kind === 'I_RETURN'
    const isIn = kind === 'BORROW' || kind === 'THEY_RETURN'
    const subParts = [formatDateShort(item), label, String(item?.remarks || '').trim()].filter(Boolean)
    return {
      key: item?.id || `lend-${idx}`,
      title: String(item?.person || '').trim() || label,
      subtitle: subParts.join(' · '),
      amountText: `${isOut ? '−' : isIn ? '+' : ''}${formatINR(amt)}`,
      tone: isOut ? 'negative' : isIn ? 'positive' : 'neutral',
      raw: item,
    }
  })
}

export function buildLendingStatDetail(kind, records = [], options = {}) {
  if (kind === 'person') {
    const targetPerson = String(options.person || '').trim()
    const targetLower = targetPerson.toLowerCase()
    const matched = records.filter((r) => (String(r?.person || '').trim() || 'Unknown').toLowerCase() === targetLower)
    const summary = summarizeLendingRecords(matched)
    const statusText = summary.net > 0.5
      ? 'They owe you'
      : summary.net < -0.5
      ? 'You owe them'
      : 'Settled'

    return {
      title: targetPerson || 'Person',
      subtitle: `${statusText} · ${countLabel(matched.length)}`,
      heroLabel: 'Net balance',
      heroValue: formatINR(summary.net, { signed: true }),
      heroTone: summary.net > 0.5 ? 'positive' : summary.net < -0.5 ? 'negative' : 'neutral',
      metrics: [
        { label: 'Lent', value: formatINR(summary.lent) },
        { label: 'Borrowed', value: formatINR(summary.borrowed) },
        { label: 'Returned', value: formatINR(summary.theyReturned + summary.iReturned) },
        { label: 'Forgiven', value: formatINR(summary.forgiven) },
      ],
      breakdownTitle: '',
      breakdown: [],
      rowsTitle: 'Ledger history',
      rows: mapLendingItems(matched),
      totalRows: matched.length,
      emptyText: 'No entries for this person.',
    }
  }

  if (kind === 'month') {
    const targetKey = options.monthKey || monthKey(new Date())
    const label = options.monthLabel || monthLabelFromKey(targetKey)
    const matched = records.filter((r) => {
      const d = toValidDate(r)
      return d && monthKey(d) === targetKey
    })
    const summary = summarizeLendingRecords(matched)
    const netFlow = summary.inTotal - summary.outTotal
    const typeRows = [...summary.byType.entries()].sort((a, b) => b[1].total - a[1].total)
    const maxType = Math.max(0, ...typeRows.map(([, v]) => v.total))

    return {
      title: `${label} lending flow`,
      subtitle: countLabel(matched.length),
      heroLabel: 'Net cash flow',
      heroValue: formatINR(netFlow, { signed: true }),
      heroTone: netFlow > 0 ? 'positive' : netFlow < 0 ? 'negative' : 'neutral',
      metrics: [
        { label: 'Cash out', value: formatINR(summary.outTotal) },
        { label: 'Cash in', value: formatINR(summary.inTotal) },
        { label: 'Entries', value: matched.length.toLocaleString('en-IN') },
      ],
      breakdownTitle: typeRows.length ? 'By type' : '',
      breakdown: typeRows.map(([typeKey, info]) => ({
        label: LENDING_LABELS[typeKey] || typeKey,
        meta: countLabel(info.count),
        valueText: formatINR(info.total),
        barPct: maxType > 0 ? Math.max(4, Math.round((info.total / maxType) * 100)) : 0,
        tone: typeKey === 'LEND' || typeKey === 'I_RETURN' ? 'negative' : typeKey === 'BORROW' || typeKey === 'THEY_RETURN' ? 'positive' : 'neutral',
      })),
      rowsTitle: 'Entries this month',
      rows: mapLendingItems(matched),
      totalRows: matched.length,
      emptyText: 'No lending entries in this month.',
    }
  }

  const summary = summarizeLendingRecords(records)
  const scopePrefix = options.scopeLabel ? `${options.scopeLabel} · ` : ''
  const openPeople = summary.people.filter((p) => Math.abs(p.net) >= 0.5)
  const settledCount = Math.max(0, summary.people.length - openPeople.length)

  if (kind === 'receivable') {
    const creditors = openPeople.filter((p) => p.net > 0).sort((a, b) => b.net - a.net)
    const maxVal = Math.max(0, ...creditors.map((p) => p.net))
    const matching = records.filter((r) => {
      const k = normalizeLendingKind(r?.type || r?.label)
      return k === 'LEND' || k === 'THEY_RETURN' || k === 'FORGIVE'
    })
    return {
      title: 'To receive',
      subtitle: `${scopePrefix}${countLabel(creditors.length, 'open person', 'open people')}`,
      heroLabel: 'Net receivable',
      heroValue: formatINR(summary.receivable),
      heroTone: summary.receivable > 0 ? 'positive' : 'neutral',
      metrics: [
        { label: 'Total lent', value: formatINR(summary.lent) },
        { label: 'Returned', value: formatINR(summary.theyReturned) },
        { label: 'Forgiven', value: formatINR(summary.forgiven) },
      ],
      breakdownTitle: creditors.length ? 'People who owe you' : '',
      breakdown: creditors.slice(0, 8).map((p) => ({
        label: p.name,
        meta: countLabel(p.count),
        valueText: `+${formatINR(p.net)}`,
        barPct: maxVal > 0 ? Math.max(4, Math.round((p.net / maxVal) * 100)) : 0,
        tone: 'positive',
        action: { type: 'person', person: p.name },
      })),
      rowsTitle: 'Recent entries',
      rows: mapLendingItems(matching),
      totalRows: matching.length,
      emptyText: 'No receivable entries found.',
    }
  }

  if (kind === 'payable') {
    const owed = openPeople.filter((p) => p.net < 0).sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
    const maxVal = Math.max(0, ...owed.map((p) => Math.abs(p.net)))
    const matching = records.filter((r) => {
      const k = normalizeLendingKind(r?.type || r?.label)
      return k === 'BORROW' || k === 'I_RETURN'
    })
    return {
      title: 'To repay',
      subtitle: `${scopePrefix}${countLabel(owed.length, 'open person', 'open people')}`,
      heroLabel: 'Net payable',
      heroValue: formatINR(summary.payable),
      heroTone: summary.payable > 0 ? 'negative' : 'neutral',
      metrics: [
        { label: 'Borrowed', value: formatINR(summary.borrowed) },
        { label: 'I repaid', value: formatINR(summary.iReturned) },
        { label: 'Open people', value: owed.length.toLocaleString('en-IN') },
      ],
      breakdownTitle: owed.length ? 'People you owe' : '',
      breakdown: owed.slice(0, 8).map((p) => ({
        label: p.name,
        meta: countLabel(p.count),
        valueText: `−${formatINR(Math.abs(p.net))}`,
        barPct: maxVal > 0 ? Math.max(4, Math.round((Math.abs(p.net) / maxVal) * 100)) : 0,
        tone: 'negative',
        action: { type: 'person', person: p.name },
      })),
      rowsTitle: 'Recent entries',
      rows: mapLendingItems(matching),
      totalRows: matching.length,
      emptyText: 'No payable entries found.',
    }
  }

  const sortedOpen = [...openPeople].sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
  const maxAbs = Math.max(0, ...sortedOpen.map((p) => Math.abs(p.net)))
  return {
    title: 'Net lending balance',
    subtitle: `${scopePrefix}${countLabel(sortedOpen.length, 'open balance', 'open balances')} · ${settledCount} settled`,
    heroLabel: 'Net balance',
    heroValue: formatINR(summary.net, { signed: true }),
    heroTone: summary.net > 0 ? 'positive' : summary.net < 0 ? 'negative' : 'neutral',
    metrics: [
      { label: 'To receive', value: formatINR(summary.receivable) },
      { label: 'To repay', value: formatINR(summary.payable) },
      { label: 'Entries', value: records.length.toLocaleString('en-IN') },
    ],
    breakdownTitle: sortedOpen.length ? 'Top open balances' : '',
    breakdown: sortedOpen.slice(0, 8).map((p) => ({
      label: p.name,
      meta: countLabel(p.count),
      valueText: formatINR(p.net, { signed: true }),
      barPct: maxAbs > 0 ? Math.max(4, Math.round((Math.abs(p.net) / maxAbs) * 100)) : 0,
      tone: p.net >= 0 ? 'positive' : 'negative',
      action: { type: 'person', person: p.name },
    })),
    rowsTitle: 'Recent entries',
    rows: mapLendingItems(records),
    totalRows: records.length,
    emptyText: 'No lending records found.',
  }
}

export function buildBankStatDetail(focus, records = [], options = {}) {
  let creditTotal = 0
  let debitTotal = 0
  let creditCount = 0
  let debitCount = 0
  let largestCredit = 0
  let largestDebit = 0
  const byBank = new Map()
  const credits = []
  const debits = []

  for (const r of records) {
    const debit = Math.max(0, safeAmount(r?.debit))
    const credit = Math.max(0, safeAmount(r?.credit))
    const bankName = String(r?.bank || '').trim() || 'Bank'
    const bEntry = byBank.get(bankName) || { credit: 0, debit: 0, count: 0 }
    bEntry.count += 1
    bEntry.credit += credit
    bEntry.debit += debit
    byBank.set(bankName, bEntry)

    if (credit > 0) {
      creditTotal += credit
      creditCount += 1
      if (credit > largestCredit) largestCredit = credit
      credits.push(r)
    }
    if (debit > 0) {
      debitTotal += debit
      debitCount += 1
      if (debit > largestDebit) largestDebit = debit
      debits.push(r)
    }
  }

  const net = creditTotal - debitTotal
  const bankEntries = [...byBank.entries()].sort((a, b) => (b[1].credit + b[1].debit) - (a[1].credit + a[1].debit)).slice(0, 6)
  const scope = options.scopeLabel ? `${options.scopeLabel} · ` : ''

  let title = 'Net movement'
  let heroLabel = 'Net movement'
  let heroValue = formatINR(net, { signed: true, maxDecimals: 2 })
  let heroTone = net > 0 ? 'positive' : net < 0 ? 'negative' : 'neutral'
  let rowsSource = records
  let metrics = [
    { label: 'Money in', value: formatINR(creditTotal, { maxDecimals: 2 }) },
    { label: 'Money out', value: formatINR(debitTotal, { maxDecimals: 2 }) },
    { label: 'Credits', value: creditCount.toLocaleString('en-IN') },
    { label: 'Debits', value: debitCount.toLocaleString('en-IN') },
  ]
  let maxBank = Math.max(0, ...bankEntries.map(([, v]) => Math.abs(v.credit - v.debit)))
  let breakdown = bankEntries.map(([name, v]) => {
    const bNet = v.credit - v.debit
    return {
      label: name,
      meta: countLabel(v.count, 'txn', 'txns'),
      valueText: formatINR(bNet, { signed: true, maxDecimals: 2 }),
      barPct: maxBank > 0 && Math.abs(bNet) > 0 ? Math.max(4, Math.round((Math.abs(bNet) / maxBank) * 100)) : 0,
      tone: bNet > 0 ? 'positive' : bNet < 0 ? 'negative' : 'neutral',
    }
  })

  if (focus === 'credit') {
    title = 'Money in'
    heroLabel = 'Total credits'
    heroValue = formatINR(creditTotal, { maxDecimals: 2 })
    heroTone = creditTotal > 0 ? 'positive' : 'neutral'
    rowsSource = credits
    metrics = [
      { label: 'Credit txns', value: creditCount.toLocaleString('en-IN') },
      { label: 'Average', value: formatINR(creditCount > 0 ? creditTotal / creditCount : 0, { maxDecimals: 2 }) },
      { label: 'Largest', value: formatINR(largestCredit, { maxDecimals: 2 }) },
    ]
    maxBank = Math.max(0, ...bankEntries.map(([, v]) => v.credit))
    breakdown = bankEntries.filter(([, v]) => v.credit > 0).map(([name, v]) => ({
      label: name,
      meta: countLabel(v.count, 'txn', 'txns'),
      valueText: `+${formatINR(v.credit, { maxDecimals: 2 })}`,
      barPct: maxBank > 0 ? Math.max(4, Math.round((v.credit / maxBank) * 100)) : 0,
      tone: 'positive',
    }))
  } else if (focus === 'debit') {
    title = 'Money out'
    heroLabel = 'Total debits'
    heroValue = formatINR(debitTotal, { maxDecimals: 2 })
    heroTone = debitTotal > 0 ? 'negative' : 'neutral'
    rowsSource = debits
    metrics = [
      { label: 'Debit txns', value: debitCount.toLocaleString('en-IN') },
      { label: 'Average', value: formatINR(debitCount > 0 ? debitTotal / debitCount : 0, { maxDecimals: 2 }) },
      { label: 'Largest', value: formatINR(largestDebit, { maxDecimals: 2 }) },
    ]
    maxBank = Math.max(0, ...bankEntries.map(([, v]) => v.debit))
    breakdown = bankEntries.filter(([, v]) => v.debit > 0).map(([name, v]) => ({
      label: name,
      meta: countLabel(v.count, 'txn', 'txns'),
      valueText: `−${formatINR(v.debit, { maxDecimals: 2 })}`,
      barPct: maxBank > 0 ? Math.max(4, Math.round((v.debit / maxBank) * 100)) : 0,
      tone: 'negative',
    }))
  } else if (focus === 'count') {
    title = 'Bank transactions'
    heroLabel = 'Matching transactions'
    heroValue = records.length.toLocaleString('en-IN')
    heroTone = 'neutral'
  }

  const rows = sortNewest(rowsSource).slice(0, MAX_DETAIL_ROWS).map((r, idx) => {
    const credit = Math.max(0, safeAmount(r?.credit))
    const debit = Math.max(0, safeAmount(r?.debit))
    const isCredit = credit > 0 && credit >= debit
    const amount = isCredit ? credit : debit
    const subParts = [formatDateShort(r), String(r?.bank || '').trim()].filter(Boolean)
    return {
      key: r?.id || `bank-${idx}`,
      title: String(r?.description || r?.narration || '').trim() || 'Bank transaction',
      subtitle: subParts.join(' · '),
      amountText: amount > 0 ? `${isCredit ? '+' : '−'}${formatINR(amount, { maxDecimals: 2 })}` : '₹0',
      tone: amount > 0 ? (isCredit ? 'positive' : 'negative') : 'neutral',
      raw: r,
    }
  })

  return {
    title,
    subtitle: `${scope}${countLabel(records.length, 'matching transaction', 'matching transactions')}`,
    heroLabel,
    heroValue,
    heroTone,
    metrics,
    breakdownTitle: breakdown.length ? 'By bank' : '',
    breakdown,
    rowsTitle: focus === 'credit' ? 'Recent credits' : focus === 'debit' ? 'Recent debits' : 'Recent transactions',
    rows,
    totalRows: rowsSource.length,
    emptyText: 'No matching bank transactions found.',
  }
}
