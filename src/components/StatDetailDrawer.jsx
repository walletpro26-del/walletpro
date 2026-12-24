import EntryDrawer from './EntryDrawer'

export default function StatDetailDrawer({
  detail,
  isSubView = false,
  covered = false,
  zIndex,
  onClose,
  onSelectRow,
  onBreakdownAction,
}) {
  const open = Boolean(detail)
  const remaining = detail ? Math.max(0, (detail.totalRows || 0) - (detail.rows?.length || 0)) : 0

  return (
    <EntryDrawer
      open={open}
      title={detail?.title || 'Details'}
      closeLabel="Close details"
      isSubView={isSubView}
      covered={covered}
      style={zIndex ? { zIndex } : undefined}
      className="stat-detail-drawer"
      onClose={onClose}
    >
      {detail && (
        <div className="stat-detail-body custom-scrollbar">
          <div className="stat-detail-hero">
            <span className="stat-detail-hero-label">{detail.heroLabel}</span>
            <strong className={`stat-detail-hero-value${detail.heroTone && detail.heroTone !== 'neutral' ? ` is-${detail.heroTone}` : ''}`}>
              {detail.heroValue}
            </strong>
            {detail.subtitle && <span className="stat-detail-hero-sub">{detail.subtitle}</span>}
          </div>

          {detail.metrics?.length > 0 && (
            <dl className={`stat-detail-metrics${detail.metrics.length === 4 ? ' is-four' : ''}`}>
              {detail.metrics.map((m) => (
                <div key={m.label} className="stat-detail-metric">
                  <dt>{m.label}</dt>
                  <dd>{m.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {detail.breakdown?.length > 0 && (
            <section className="stat-detail-section" aria-label={detail.breakdownTitle || 'Breakdown'}>
              {detail.breakdownTitle && <h5 className="stat-detail-section-title">{detail.breakdownTitle}</h5>}
              <ul className="stat-detail-bars">
                {detail.breakdown.map((b) => {
                  const content = (
                    <>
                      <div className="stat-detail-bar-top">
                        <span className="stat-detail-bar-name">
                          {b.label}
                          {b.meta && <small>{b.meta}</small>}
                        </span>
                        <span className={`stat-detail-bar-val${b.tone && b.tone !== 'neutral' ? ` is-${b.tone}` : ''}`}>
                          {b.valueText}
                          {typeof b.pct === 'number' && <small>{b.pct}%</small>}
                        </span>
                      </div>
                      <div className="stat-detail-bar-track" aria-hidden="true">
                        <div
                          className={`stat-detail-bar-fill${b.tone && b.tone !== 'neutral' ? ` is-${b.tone}` : ''}`}
                          style={{ width: `${b.barPct || 0}%` }}
                        />
                      </div>
                    </>
                  )
                  return (
                    <li key={b.label}>
                      {b.action && onBreakdownAction ? (
                        <button
                          type="button"
                          className="stat-detail-bar-btn"
                          onClick={() => onBreakdownAction(b.action)}
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="stat-detail-bar-static">{content}</div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          <section className="stat-detail-section" aria-label={detail.rowsTitle || 'Transactions'}>
            {detail.rowsTitle && <h5 className="stat-detail-section-title">{detail.rowsTitle}</h5>}
            {detail.rows?.length > 0 ? (
              <>
                <ul className="stat-detail-rows">
                  {detail.rows.map((row) => {
                    const rowInner = (
                      <>
                        <div className="stat-detail-row-text">
                          <span className="stat-detail-row-title">{row.title}</span>
                          {row.subtitle && <span className="stat-detail-row-sub">{row.subtitle}</span>}
                        </div>
                        <span className={`stat-detail-row-amt${row.tone && row.tone !== 'neutral' ? ` is-${row.tone}` : ''}`}>
                          {row.amountText}
                        </span>
                      </>
                    )
                    return (
                      <li key={row.key}>
                        {onSelectRow ? (
                          <button
                            type="button"
                            className="stat-detail-row-btn"
                            onClick={() => onSelectRow(row.raw)}
                          >
                            {rowInner}
                          </button>
                        ) : (
                          <div className="stat-detail-row-static">{rowInner}</div>
                        )}
                      </li>
                    )
                  })}
                </ul>
                {remaining > 0 && (
                  <p className="stat-detail-more">Showing latest {detail.rows.length} of {detail.totalRows.toLocaleString('en-IN')} entries.</p>
                )}
              </>
            ) : (
              <p className="stat-detail-empty">{detail.emptyText || 'No matching entries.'}</p>
            )}
          </section>
        </div>
      )}
    </EntryDrawer>
  )
}
