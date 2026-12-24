import { useDeferredValue, useMemo, useState } from 'react'
import EntryDrawer from './EntryDrawer'

function formatDate(item) {
  const date = item.dateObj || (item.date ? new Date(item.date) : null)
  return date && !isNaN(date.getTime())
    ? date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : ''
}

export default function TransactionSearch({ searchIndex, onSelect }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)

  const index = useMemo(() => (searchIndex || []).map(item => {
    const date = item.dateObj || (item.date ? new Date(item.date) : null)
    const time = date?.getTime() || 0
    const primary = [item.category, item.person, item.forWhom, item.bank].filter(Boolean).map(value => String(value).toLowerCase())
    const amount = String(item.amount || '')
    const text = [item.category, item.details, item.person, item.forWhom, item.remarks, item.description, item.bank, amount, formatDate(item)]
      .map(value => value || '').join(' ').toLowerCase()
    return { item, time, primary, amount, text }
  }).sort((a, b) => b.time - a.time), [searchIndex])

  const results = useMemo(() => {
    const term = deferredQuery.trim().toLowerCase()
    if (!term) return index.slice(0, 6)
    const words = term.split(/\s+/)
    const matches = []
    for (const entry of index) {
      const { text, amount, primary } = entry
      if (!words.every(word => text.includes(word))) continue
      const fullText = ' ' + text + ' '
      const wordScore = words.reduce((score, word) => score + (fullText.includes(' ' + word + ' ') ? 2 : 1), 0)
      const fieldScore = primary.reduce((score, field) => score + (field === term ? 10 : field.includes(term) ? 4 : 0), 0)
      matches.push({ ...entry, score: wordScore + fieldScore + (text.includes(term) ? 5 : 0) + (words.includes(amount) ? 3 : 0) })
    }
    return matches.sort((a, b) => b.score - a.score || b.time - a.time).slice(0, 50)
  }, [index, deferredQuery])

  function close() {
    setOpen(false)
    setQuery('')
  }

  return (
    <>
      <button type="button" className="global-search-trigger" aria-label="Search transactions"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      </button>
      <EntryDrawer open={open} title="Search transactions" closeLabel="Close search" className="global-search-drawer" onClose={close}>
        <div className="global-search-results custom-scrollbar" role="region" aria-label={deferredQuery.trim() ? 'Search results' : 'Recent transactions'}>
          {results.length ? results.map(({ item }, index) => {
            const kind = item.sheet === 'bank' ? item.bank : item.sheet === 'lending' ? (item.type || 'Lending') : 'Expense'
            const recipient = item.forWhom?.replaceAll('|||', ', ')
            const detail = item.details && recipient ? `${item.details} (${recipient})`
              : item.details || item.description || item.remarks || recipient
            const amount = Number(item.amount || item.debit || item.credit || 0)
            return (
              <button key={`${item.sheet}-${item.id ?? index}`} type="button" className="global-search-result"
                onClick={() => { close(); onSelect?.(item) }}>
                <span>
                  <strong>{item.category || item.person || item.bank || item.label || item.type || 'Transaction'}</strong>
                  {detail && <span className="global-search-detail">{detail}</span>}
                </span>
                <span>
                  <strong>₹{amount.toLocaleString('en-IN')}</strong>
                  <span className="global-search-meta">{[kind, formatDate(item)].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            )
          }) : <p role="status" className="combobox-empty">{deferredQuery.trim() ? 'No matching transactions.' : 'No transactions yet.'}</p>}
        </div>
        <div className="global-search-field">
          <input type="search" className="entry-control" aria-label="Search transactions" placeholder="Search all transactions"
            value={query} onChange={event => setQuery(event.target.value)} data-dialog-focus />
        </div>
      </EntryDrawer>
    </>
  )
}
