import { useMemo, useState } from 'react'
import { buildExpenseOverview, buildLendingOverview, formatCompactINR } from '../utils/overviewStats'

export default function OverviewStats({ mode, items = [], onSelectDetail }) {
  const [view, setView] = useState(mode === 'expense' ? 'months' : 'balances')

  const data = useMemo(() => {
    if (!items.length) return null
    return mode === 'expense' ? buildExpenseOverview(items) : buildLendingOverview(items)
  }, [mode, items])

  if (!data || !data.totalCount) return null

  if (mode === 'expense') {
    const activeView = view === 'categories' ? 'categories' : 'months'
    const subtitle = activeView === 'months'
      ? `Avg ${formatCompactINR(data.avgMonthly)}/mo · ${data.currentMonthCount} this month`
      : `${data.scope} · ${formatCompactINR(data.scopeTotal)}`

    return (
      <section className="overview-card" aria-label="Expense overview">
        <div className="overview-head">
          <div className="overview-titles">
            <h2 className="overview-title">Spending overview</h2>
            <span className="overview-sub">{subtitle}</span>
          </div>
          <div className="overview-toggle" role="group" aria-label="Expense chart view">
            <button type="button" aria-pressed={activeView === 'months'} onClick={() => setView('months')}>6 months</button>
            <button type="button" aria-pressed={activeView === 'categories'} onClick={() => setView('categories')}>Categories</button>
          </div>
        </div>

        {activeView === 'months' ? (
          <div className="overview-bars" role="group" aria-label="Monthly spending over the last 6 months">
            {data.months.map((m) => {
              const pct = data.maxMonthTotal > 0 ? Math.round((m.total / data.maxMonthTotal) * 100) : 0
              const barHeight = m.total > 0 ? Math.max(8, pct) : 2
              const label = `${m.fullLabel}: ₹${Math.round(m.total).toLocaleString('en-IN')} (${m.count} ${m.count === 1 ? 'entry' : 'entries'}). View details`
              return (
                <button
                  type="button"
                  className={`overview-bar-col overview-bar-btn${m.isCurrent ? ' is-current' : ''}`}
                  key={m.key}
                  aria-label={label}
                  aria-haspopup="dialog"
                  title={`${m.fullLabel}: ₹${Math.round(m.total).toLocaleString('en-IN')} (${m.count})`}
                  onClick={() => onSelectDetail?.({ mode: 'expense', kind: 'month', monthKey: m.key, monthLabel: m.fullLabel })}
                >
                  <span className="overview-bar-value">{m.total > 0 ? formatCompactINR(m.total) : '—'}</span>
                  <span className="overview-bar-track" aria-hidden="true">
                    <span className={`overview-bar-fill${m.total === 0 ? ' is-empty' : ''}`} style={{ height: `${barHeight}%` }} />
                  </span>
                  <span className="overview-bar-label">{m.label}</span>
                </button>
              )
            })}
          </div>
        ) : (
          <ul className="overview-hbars">
            {data.categories.map((cat) => (
              <li key={cat.name} className="overview-hbar-row">
                <button
                  type="button"
                  className="overview-hbar-btn"
                  aria-haspopup="dialog"
                  aria-label={`${cat.name}: ₹${Math.round(cat.total).toLocaleString('en-IN')} (${cat.pct}%). View details`}
                  onClick={() => onSelectDetail?.({
                    mode: 'expense',
                    kind: 'category',
                    category: cat.name,
                    monthKey: data.scopeKey,
                    scopeLabel: data.scope,
                    scopeTotal: data.scopeTotal,
                  })}
                >
                  <span className="overview-hbar-top">
                    <span className="overview-hbar-name">{cat.name}</span>
                    <span className="overview-hbar-amt">
                      ₹{Math.round(cat.total).toLocaleString('en-IN')}
                      <small>{cat.pct}%</small>
                    </span>
                  </span>
                  <span className="overview-hbar-track" aria-hidden="true">
                    <span className="overview-hbar-fill" style={{ width: `${cat.barPct}%` }} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }

  const activeView = view === 'flow' ? 'flow' : 'balances'
  const subtitle = activeView === 'balances'
    ? (data.openPeopleCount ? `${data.openPeopleCount} open ${data.openPeopleCount === 1 ? 'balance' : 'balances'}` : 'All balances settled')
    : 'Cash out vs cash in'

  return (
    <section className="overview-card" aria-label="Lending overview">
      <div className="overview-head">
        <div className="overview-titles">
          <h2 className="overview-title">Lending overview</h2>
          <span className="overview-sub">{subtitle}</span>
        </div>
        <div className="overview-toggle" role="group" aria-label="Lending chart view">
          <button type="button" aria-pressed={activeView === 'balances'} onClick={() => setView('balances')}>Balances</button>
          <button type="button" aria-pressed={activeView === 'flow'} onClick={() => setView('flow')}>6 months</button>
        </div>
      </div>

      {activeView === 'balances' ? (
        <div className="overview-lending-balances">
          <button
            type="button"
            className="overview-split-btn"
            aria-haspopup="dialog"
            aria-label={`To receive ${data.receiveSharePct}%, to repay ${100 - data.receiveSharePct}%. View balance breakdown`}
            onClick={() => onSelectDetail?.({ mode: 'lending', kind: 'net' })}
          >
            <span className="overview-split-track" aria-hidden="true">
              <span className="overview-split-receive" style={{ width: `${data.receiveSharePct}%` }} />
            </span>
          </button>
          {data.people.length > 0 ? (
            <ul className="overview-hbars">
              {data.people.map((p) => {
                const positive = p.net >= 0
                return (
                  <li key={p.name} className="overview-hbar-row">
                    <button
                      type="button"
                      className="overview-hbar-btn"
                      aria-haspopup="dialog"
                      aria-label={`${p.name}: ${positive ? '+' : '−'}₹${Math.round(Math.abs(p.net)).toLocaleString('en-IN')}. View ledger`}
                      onClick={() => onSelectDetail?.({ mode: 'lending', kind: 'person', person: p.name })}
                    >
                      <span className="overview-hbar-top">
                        <span className="overview-hbar-name">{p.name}</span>
                        <span className={`overview-hbar-amt ${positive ? 'is-positive' : 'is-negative'}`}>
                          {positive ? '+' : '−'}₹{Math.round(Math.abs(p.net)).toLocaleString('en-IN')}
                        </span>
                      </span>
                      <span className="overview-hbar-track" aria-hidden="true">
                        <span className={`overview-hbar-fill ${positive ? 'is-positive' : 'is-negative'}`} style={{ width: `${p.barPct}%` }} />
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="overview-settled">No pending balances.</p>
          )}
        </div>
      ) : (
        <>
          <div className="overview-legend" aria-hidden="true">
            <span><i className="is-out" /> Out (lent / repaid)</span>
            <span><i className="is-in" /> In (borrowed / received)</span>
          </div>
          <div className="overview-bars overview-bars-paired" role="group" aria-label="Monthly lending cash out and cash in over the last 6 months">
            {data.months.map((m) => {
              const outH = m.outTotal > 0 && data.maxFlow > 0 ? Math.max(8, Math.round((m.outTotal / data.maxFlow) * 100)) : 2
              const inH = m.inTotal > 0 && data.maxFlow > 0 ? Math.max(8, Math.round((m.inTotal / data.maxFlow) * 100)) : 2
              const label = `${m.fullLabel}: Out ₹${Math.round(m.outTotal).toLocaleString('en-IN')}, In ₹${Math.round(m.inTotal).toLocaleString('en-IN')}. View details`
              return (
                <button
                  type="button"
                  className={`overview-bar-col overview-bar-btn${m.isCurrent ? ' is-current' : ''}`}
                  key={m.key}
                  aria-label={label}
                  aria-haspopup="dialog"
                  title={`${m.fullLabel}: Out ₹${Math.round(m.outTotal).toLocaleString('en-IN')} · In ₹${Math.round(m.inTotal).toLocaleString('en-IN')}`}
                  onClick={() => onSelectDetail?.({ mode: 'lending', kind: 'month', monthKey: m.key, monthLabel: m.fullLabel })}
                >
                  <span className="overview-bar-track overview-bar-pair" aria-hidden="true">
                    <span className={`overview-bar-fill is-out${m.outTotal === 0 ? ' is-empty' : ''}`} style={{ height: `${outH}%` }} />
                    <span className={`overview-bar-fill is-in${m.inTotal === 0 ? ' is-empty' : ''}`} style={{ height: `${inH}%` }} />
                  </span>
                  <span className="overview-bar-label">{m.label}</span>
                </button>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
