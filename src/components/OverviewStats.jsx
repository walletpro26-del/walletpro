import { useEffect, useMemo, useState } from 'react'
import { buildExpenseOverview, buildLendingOverview, formatCompactINR, formatINR } from '../utils/overviewStats'
import StatBreakdownViz, {
  VIZ_DEFAULT_CHANGE_EVENT,
  VizModeSwitch,
  readDefaultVizMode,
} from './StatBreakdownViz'

export default function OverviewStats({ mode, items = [], onSelectDetail }) {
  const [view, setView] = useState(mode === 'expense' ? 'months' : 'balances')
  const [vizMode, setVizMode] = useState(() => readDefaultVizMode(mode))

  useEffect(() => {
    setVizMode(readDefaultVizMode(mode))
  }, [mode])

  useEffect(() => {
    const onDefaultChange = (event) => {
      if (event?.detail?.scope === mode && event.detail.mode) {
        setVizMode(event.detail.mode)
      }
    }
    window.addEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
    return () => window.removeEventListener(VIZ_DEFAULT_CHANGE_EVENT, onDefaultChange)
  }, [mode])

  const data = useMemo(() => {
    if (!items.length) return null
    return mode === 'expense' ? buildExpenseOverview(items) : buildLendingOverview(items)
  }, [mode, items])

  if (!data || !data.totalCount) return null

  const handleVizChange = (next) => {
    setVizMode(next)
  }

  if (mode === 'expense') {
    const activeView = view === 'categories' ? 'categories' : 'months'
    const effectiveViz = vizMode
    const subtitle = activeView === 'months'
      ? `Avg ${formatCompactINR(data.avgMonthly)}/mo · ${data.currentMonthCount} this month`
      : `${data.scope} · ${formatCompactINR(data.scopeTotal)}`

    const vizItems = activeView === 'months'
      ? data.months.map((m) => ({
          key: m.key,
          label: m.label,
          meta: `${m.count} ${m.count === 1 ? 'entry' : 'entries'}`,
          count: m.count,
          rawValue: m.total,
          valueText: formatINR(m.total),
          pct: data.months.reduce((s, b) => s + b.total, 0) > 0
            ? Math.round((m.total / data.months.reduce((s, b) => s + b.total, 0)) * 100)
            : 0,
          barPct: data.maxMonthTotal > 0 && m.total > 0 ? Math.max(8, Math.round((m.total / data.maxMonthTotal) * 100)) : 0,
          tone: 'neutral',
          active: false,
          action: { mode: 'expense', kind: 'month', monthKey: m.key, monthLabel: m.fullLabel },
        }))
      : data.categories.map((cat) => ({
          key: cat.name,
          label: cat.name,
          meta: `${cat.count} ${cat.count === 1 ? 'entry' : 'entries'}`,
          count: cat.count,
          rawValue: cat.total,
          valueText: formatINR(cat.total),
          pct: cat.pct,
          barPct: cat.barPct,
          tone: 'neutral',
          active: false,
          action: {
            mode: 'expense',
            kind: 'category',
            category: cat.name,
            monthKey: data.scopeKey,
            scopeLabel: data.scope,
            scopeTotal: data.scopeTotal,
          },
        }))

    return (
      <section className="overview-card" aria-label="Expense overview">
        <div className="overview-head">
          <div className="overview-titles">
            <h2 className="overview-title">Spending overview</h2>
            <span className="overview-sub">{subtitle}</span>
          </div>
          <div className="overview-controls-right">
            <div className="overview-toggle" role="group" aria-label="Expense chart view">
              <button type="button" aria-pressed={activeView === 'months'} onClick={() => setView('months')}>6 months</button>
              <button type="button" aria-pressed={activeView === 'categories'} onClick={() => setView('categories')}>Categories</button>
            </div>
            <VizModeSwitch value={effectiveViz} onChange={handleVizChange} ariaLabel="Expense chart style" />
          </div>
        </div>

        {effectiveViz === 'columns' && activeView === 'months' ? (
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
          <StatBreakdownViz
            vizMode={effectiveViz}
            items={vizItems}
            canClick={Boolean(onSelectDetail)}
            onSelect={(action) => onSelectDetail?.(action)}
            totalLabel={activeView === 'categories' ? formatCompactINR(data.scopeTotal) : ''}
          />
        )}
      </section>
    )
  }

  const activeView = view === 'flow' ? 'flow' : 'balances'
  const effectiveViz = vizMode
  const subtitle = activeView === 'balances'
    ? (data.openPeopleCount ? `${data.openPeopleCount} open ${data.openPeopleCount === 1 ? 'balance' : 'balances'}` : 'All balances settled')
    : 'Cash out vs cash in'

  const lendingVizItems = activeView === 'balances'
    ? data.people.map((p) => ({
        key: p.name,
        label: p.name,
        meta: p.net >= 0 ? 'Owes you' : 'You owe',
        count: 0,
        rawValue: p.net,
        valueText: formatINR(p.net, { signed: true }),
        barPct: p.barPct,
        tone: p.net >= 0 ? 'positive' : 'negative',
        active: false,
        action: { mode: 'lending', kind: 'person', person: p.name },
      }))
    : data.months.map((m) => {
        const net = m.inTotal - m.outTotal
        const vol = m.inTotal + m.outTotal
        return {
          key: m.key,
          label: m.label,
          meta: `Out ${formatCompactINR(m.outTotal)} · In ${formatCompactINR(m.inTotal)}`,
          count: m.count,
          rawValue: vol,
          valueText: formatINR(net, { signed: true }),
          barPct: data.maxFlow > 0 && vol > 0 ? Math.max(8, Math.round((Math.max(m.outTotal, m.inTotal) / data.maxFlow) * 100)) : 0,
          tone: net > 0 ? 'positive' : net < 0 ? 'negative' : 'neutral',
          active: false,
          action: { mode: 'lending', kind: 'month', monthKey: m.key, monthLabel: m.fullLabel },
        }
      })

  return (
      <section className="overview-card" aria-label="Lending overview">
        <div className="overview-head">
          <div className="overview-titles">
            <h2 className="overview-title">Lending overview</h2>
            <div className="overview-sub-row">
              <span className="overview-sub">{subtitle}</span>
              {activeView === 'balances' && lendingVizItems.length > 0 && (
                <button
                  type="button"
                  className="overview-split-mini"
                  aria-haspopup="dialog"
                  aria-label={`To receive ${data.receiveSharePct}%, to repay ${100 - data.receiveSharePct}%. View balance breakdown`}
                  title={`Receive ${data.receiveSharePct}% · Repay ${100 - data.receiveSharePct}%`}
                  onClick={() => onSelectDetail?.({ mode: 'lending', kind: 'net' })}
                >
                  <span className="overview-split-mini-track" aria-hidden="true">
                    <span className="overview-split-receive" style={{ width: `${data.receiveSharePct}%` }} />
                  </span>
                </button>
              )}
            </div>
          </div>
          <div className="overview-controls-right">
            <div className="overview-toggle" role="group" aria-label="Lending chart view">
              <button type="button" aria-pressed={activeView === 'balances'} onClick={() => setView('balances')}>Balances</button>
              <button type="button" aria-pressed={activeView === 'flow'} onClick={() => setView('flow')}>6 months</button>
            </div>
            <VizModeSwitch value={effectiveViz} onChange={handleVizChange} ariaLabel="Lending chart style" />
          </div>
        </div>

        {activeView === 'balances' ? (
          <div className="overview-lending-balances">
            {lendingVizItems.length > 0 ? (
              <StatBreakdownViz
                vizMode={effectiveViz}
                items={lendingVizItems}
                canClick={Boolean(onSelectDetail)}
                onSelect={(action) => onSelectDetail?.(action)}
                totalLabel={formatCompactINR(Math.abs(data.net))}
              />
            ) : (
              <p className="overview-settled">No pending balances.</p>
            )}
          </div>
      ) : effectiveViz === 'columns' ? (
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
      ) : (
        <StatBreakdownViz
          vizMode={effectiveViz}
          items={lendingVizItems}
          canClick={Boolean(onSelectDetail)}
          onSelect={(action) => onSelectDetail?.(action)}
        />
      )}
    </section>
  )
}
