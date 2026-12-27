import { formatCompactINR } from '../utils/overviewStats'

export const BREAKDOWN_VIZ_OPTIONS = [
  { id: 'bars', label: 'Horizontal bars' },
  { id: 'columns', label: 'Vertical bars' },
  { id: 'donut', label: 'Donut chart' },
  { id: 'trend', label: 'Line / area chart' },
  { id: 'table', label: 'Table' },
]

export const DEFAULT_VIZ_MODES = {
  expense: 'columns',
  lending: 'table',
  bank: 'table',
  reports: 'table',
  drawer: 'table',
}

export const VIZ_SCOPE_KEYS = {
  expense: 'wv_viz_default_expense',
  lending: 'wv_viz_default_lending',
  bank: 'wv_viz_default_bank',
  reports: 'wv_viz_default_reports',
  drawer: 'wv_viz_default_drawer',
}

export const VIZ_DEFAULT_CHANGE_EVENT = 'wv-viz-default-change'

export function readDefaultVizMode(scope) {
  const fallback = DEFAULT_VIZ_MODES[scope] || 'table'
  const key = VIZ_SCOPE_KEYS[scope]
  if (!key) return fallback
  return readPreferredVizMode(key, fallback)
}

export function readAllDefaultVizModes() {
  return {
    expense: readDefaultVizMode('expense'),
    lending: readDefaultVizMode('lending'),
    bank: readDefaultVizMode('bank'),
    reports: readDefaultVizMode('reports'),
    drawer: readDefaultVizMode('drawer'),
  }
}

export function saveDefaultVizMode(scope, mode) {
  const key = VIZ_SCOPE_KEYS[scope]
  if (!key || !BREAKDOWN_VIZ_OPTIONS.some((o) => o.id === mode)) return
  savePreferredVizMode(mode, key)
  try {
    window.dispatchEvent(new CustomEvent(VIZ_DEFAULT_CHANGE_EVENT, { detail: { scope, mode } }))
  } catch {}
}

// Theme-aware CSS token palette tuned consistently across light, dark, midnight, and forest themes
const VIZ_COLORS = [
  'var(--viz-1)',
  'var(--viz-2)',
  'var(--viz-3)',
  'var(--viz-4)',
  'var(--viz-5)',
  'var(--viz-6)',
  'var(--viz-7)',
  'var(--viz-8)',
  'var(--viz-9)',
  'var(--viz-10)',
]

export function vizColorAt(index = 0) {
  const safe = Math.abs(Math.floor(Number(index) || 0))
  return VIZ_COLORS[safe % VIZ_COLORS.length]
}

const VIZ_STORAGE_KEY = 'wv_drawer_viz_mode'

export function readPreferredVizMode(storageKey = VIZ_STORAGE_KEY, fallback = 'bars') {
  try {
    const saved = localStorage.getItem(storageKey)
    if (BREAKDOWN_VIZ_OPTIONS.some((o) => o.id === saved)) return saved
  } catch {}
  return fallback
}

export function savePreferredVizMode(mode, storageKey = VIZ_STORAGE_KEY) {
  try {
    localStorage.setItem(storageKey, mode)
  } catch {}
}

export function VizModeSwitch({ value = 'bars', onChange, className = '', ariaLabel = 'Visualization style' }) {
  return (
    <div className={`sd-viz-switch${className ? ` ${className}` : ''}`} role="group" aria-label={ariaLabel}>
      {BREAKDOWN_VIZ_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          className={`sd-viz-btn${value === opt.id ? ' is-active' : ''}`}
          aria-label={opt.label}
          aria-pressed={value === opt.id}
          title={opt.label}
          onClick={() => onChange?.(opt.id)}
        >
          <VizModeIcon id={opt.id} />
        </button>
      ))}
    </div>
  )
}

export function computeDonutSegments(items = []) {
  const magnitudes = items.map((item) => Math.max(0, Math.abs(Number(item?.rawValue ?? item?.barPct) || 0)))
  const total = magnitudes.reduce((sum, v) => sum + v, 0)
  if (total <= 0) return { total: 0, segments: [] }
  let offset = 0
  const segments = items.map((item, idx) => {
    const mag = magnitudes[idx]
    const share = mag / total
    const seg = {
      item,
      color: vizColorAt(idx),
      magnitude: mag,
      sharePct: Math.round(share * 100),
      dashPct: share * 100,
      offsetPct: offset,
    }
    offset += share * 100
    return seg
  })
  return { total, segments }
}

function relaxLabelPositions(list, minY, maxY, minGap) {
  if (!list.length) return []
  const out = [...list].sort((a, b) => a.ey - b.ey).map((p) => ({ ...p, ry: p.ey }))
  for (let i = 1; i < out.length; i++) {
    if (out[i].ry - out[i - 1].ry < minGap) out[i].ry = out[i - 1].ry + minGap
  }
  const overflow = out[out.length - 1].ry - maxY
  if (overflow > 0) {
    for (let i = 0; i < out.length; i++) out[i].ry -= overflow
  }
  for (let i = out.length - 2; i >= 0; i--) {
    if (out[i + 1].ry - out[i].ry < minGap) out[i].ry = out[i + 1].ry - minGap
  }
  for (let i = 0; i < out.length; i++) {
    out[i].ry = Math.max(minY, Math.min(maxY, out[i].ry))
  }
  return out
}

function truncateLabel(text, maxLen = 13) {
  const s = String(text || '').trim()
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s
}

function computeMergedDonutLayout(segments = []) {
  const W = 360
  const r = 42
  const strokeWidth = 15
  const outerR = r + strokeWidth / 2
  const minGap = 27

  const direct = []
  const overflow = []
  segments.forEach((seg, idx) => {
    if (seg.dashPct <= 0) return
    const keepDirect = segments.length <= 6 || (direct.length < 10 && seg.sharePct >= 5) || idx < 3
    if (keepDirect) direct.push(seg)
    else overflow.push(seg)
  })

  const rawPlaced = direct.map((seg) => {
    const midPct = seg.offsetPct + seg.dashPct / 2
    const angleRad = ((midPct / 100) * 360 - 90) * (Math.PI / 180)
    const cos = Math.cos(angleRad)
    const sin = Math.sin(angleRad)
    return { seg, cos, sin, isRight: cos >= 0 }
  })

  const leftCount = rawPlaced.filter((p) => !p.isRight).length
  const rightCount = rawPlaced.filter((p) => p.isRight).length
  const H = Math.max(152, Math.max(leftCount, rightCount) * 30 + 22)
  const cx = W / 2
  const cy = H / 2

  const withCoords = rawPlaced.map((p) => ({
    ...p,
    ax: cx + outerR * p.cos,
    ay: cy + outerR * p.sin,
    ex: cx + (outerR + 8) * p.cos,
    ey: cy + (outerR + 8) * p.sin,
    lx: p.isRight ? cx + outerR + 17 : cx - outerR - 17,
  }))

  const minY = 18
  const maxY = H - 18
  const leftLabels = relaxLabelPositions(withCoords.filter((p) => !p.isRight), minY, maxY, minGap)
  const rightLabels = relaxLabelPositions(withCoords.filter((p) => p.isRight), minY, maxY, minGap)

  return { W, H, cx, cy, r, strokeWidth, labels: [...leftLabels, ...rightLabels], overflow }
}

export function computeTrendPoints(items = [], width = 320, height = 112) {
  if (!items.length) return { linePath: '', areaPath: '', points: [], maxMag: 0 }
  const padX = 16
  const padTop = 18
  const padBottom = 22
  const usableW = Math.max(1, width - padX * 2)
  const usableH = Math.max(1, height - padTop - padBottom)
  const magnitudes = items.map((item) => Math.abs(Number(item?.rawValue ?? item?.barPct) || 0))
  const maxMag = Math.max(1, ...magnitudes)
  const points = items.map((item, idx) => {
    const x = items.length === 1 ? width / 2 : padX + (idx / (items.length - 1)) * usableW
    const y = padTop + (1 - magnitudes[idx] / maxMag) * usableH
    return { item, x, y, magnitude: magnitudes[idx] }
  })
  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const baseY = (padTop + usableH).toFixed(1)
  const areaPath = points.length > 1
    ? `${linePath} L${points[points.length - 1].x.toFixed(1)},${baseY} L${points[0].x.toFixed(1)},${baseY} Z`
    : ''
  return { linePath, areaPath, points, maxMag }
}

export function VizModeIcon({ id }) {
  if (id === 'columns') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <rect x="2" y="8" width="3" height="6" rx="0.8" />
        <rect x="6.5" y="3" width="3" height="11" rx="0.8" />
        <rect x="11" y="6" width="3" height="8" rx="0.8" />
      </svg>
    )
  }
  if (id === 'donut') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
        <circle cx="8" cy="8" r="5" opacity="0.28" />
        <path d="M8 3a5 5 0 0 1 4.9 6" />
      </svg>
    )
  }
  if (id === 'trend') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 12l4-4 3 2.5 5-6" />
        <circle cx="6" cy="8" r="1.2" fill="currentColor" stroke="none" />
        <circle cx="14" cy="4.5" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    )
  }
  if (id === 'table') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <rect x="2" y="3" width="12" height="10" rx="1.4" />
        <path d="M2 6.5h12M2 9.8h12M6.5 6.5V13" />
      </svg>
    )
  }
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="2" y="3" width="12" height="2.4" rx="0.8" />
      <rect x="2" y="6.8" width="8.5" height="2.4" rx="0.8" />
      <rect x="2" y="10.6" width="5.5" height="2.4" rx="0.8" />
    </svg>
  )
}

function shortAxisLabel(label) {
  const s = String(label || '').trim()
  return s.length > 9 ? `${s.slice(0, 8)}…` : s
}

export default function StatBreakdownViz({
  vizMode = 'bars',
  items = [],
  canClick,
  onSelect,
  totalLabel = '',
}) {
  if (!items.length) return null

  const clickable = (b) => Boolean(b.action && (b.action.type === 'toggleFilter' || canClick))

  if (vizMode === 'columns') {
    return (
      <div className="sd-cols-wrap custom-scrollbar" role="list" aria-label="Column chart breakdown">
        {items.map((b, idx) => {
          const isBtn = clickable(b)
          const hPct = b.barPct > 0 ? Math.max(8, b.barPct) : 3
          const useSeriesColor = !b.tone || b.tone === 'neutral'
          const magText = typeof b.rawValue === 'number' && b.rawValue !== 0
            ? formatCompactINR(b.rawValue)
            : b.valueText
          const inner = (
            <>
              <span className={`sd-col-val${b.tone && b.tone !== 'neutral' ? ` is-${b.tone}` : ''}`}>{magText}</span>
              <span className="sd-col-track" aria-hidden="true">
                <span
                  className={`sd-col-fill${b.tone && b.tone !== 'neutral' ? ` is-${b.tone}` : ''}`}
                  style={{ height: `${hPct}%`, ...(useSeriesColor ? { background: vizColorAt(idx) } : {}) }}
                />
              </span>
              <span className="sd-col-label" title={b.label}>{b.label}</span>
            </>
          )
          return isBtn ? (
            <button
              key={b.key || b.label}
              type="button"
              role="listitem"
              className={`sd-col-item is-btn${b.active ? ' is-active' : ''}`}
              aria-pressed={b.action.type === 'toggleFilter' ? Boolean(b.active) : undefined}
              title={`${b.label}: ${b.valueText}${b.meta ? ` (${b.meta})` : ''}`}
              onClick={() => onSelect?.(b.action)}
            >
              {inner}
            </button>
          ) : (
            <div key={b.key || b.label} role="listitem" className="sd-col-item" title={`${b.label}: ${b.valueText}`}>
              {inner}
            </div>
          )
        })}
      </div>
    )
  }

  if (vizMode === 'donut') {
    const { total, segments } = computeDonutSegments(items)
    if (!segments.length) return null
    const { W, H, cx, cy, r, strokeWidth, labels, overflow } = computeMergedDonutLayout(segments)
    const circ = 2 * Math.PI * r
    const anyActive = segments.some((s) => s.item.active)
    const activeSeg = segments.find((s) => s.item.active) || null
    const centerMain = activeSeg
      ? formatCompactINR(activeSeg.item.rawValue ?? activeSeg.magnitude)
      : (totalLabel || formatCompactINR(total))
    const centerSub = activeSeg
      ? truncateLabel(activeSeg.item.label, 12)
      : `${items.length} ${items.length === 1 ? 'group' : 'groups'}`

    return (
      <div className="sd-donut-card">
        <svg
          className="sd-donut-svg sd-donut-svg-merged"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Proportional donut chart with merged slice labels"
        >
          <circle cx={cx} cy={cy} r={r} fill="transparent" stroke="var(--bg-subtle)" strokeWidth={strokeWidth} />
          {segments.map((seg) => {
            const isBtn = clickable(seg.item)
            const segLen = (seg.dashPct / 100) * circ
            const startOffset = circ * (0.25 - seg.offsetPct / 100)
            const dim = anyActive && !seg.item.active
            return (
              <circle
                key={seg.item.key || seg.item.label}
                cx={cx}
                cy={cy}
                r={r}
                fill="transparent"
                stroke={seg.color}
                strokeWidth={seg.item.active ? strokeWidth + 2.5 : strokeWidth}
                strokeDasharray={`${segLen} ${circ - segLen}`}
                strokeDashoffset={startOffset}
                className={isBtn ? 'sd-donut-seg' : undefined}
                opacity={dim ? 0.38 : 1}
                onClick={isBtn ? () => onSelect?.(seg.item.action) : undefined}
              >
                <title>{`${seg.item.label}: ${seg.item.valueText} (${seg.sharePct}%)`}</title>
              </circle>
            )
          })}

          <text x={cx} y={cy - 1.5} textAnchor="middle" className="sd-donut-center-val">{centerMain}</text>
          <text x={cx} y={cy + 10.5} textAnchor="middle" className="sd-donut-center-sub">{centerSub}</text>

          {labels.map((lbl) => {
            const { seg, ax, ay, ex, lx, ry, isRight } = lbl
            const isBtn = clickable(seg.item)
            const dim = anyActive && !seg.item.active
            const pct = typeof seg.item.pct === 'number' ? seg.item.pct : seg.sharePct
            const compactVal = typeof seg.item.rawValue === 'number' && seg.item.rawValue !== 0
              ? formatCompactINR(seg.item.rawValue)
              : seg.item.valueText
            const textX = isRight ? lx + 4 : lx - 4
            const anchor = isRight ? 'start' : 'end'
            return (
              <g
                key={`lbl-${seg.item.key || seg.item.label}`}
                className={`sd-donut-label-group${isBtn ? ' is-btn' : ''}${seg.item.active ? ' is-active' : ''}`}
                opacity={dim ? 0.42 : 1}
                role={isBtn ? 'button' : undefined}
                tabIndex={isBtn ? 0 : undefined}
                aria-label={`${seg.item.label}: ${seg.item.valueText} (${pct}%)`}
                onClick={isBtn ? () => onSelect?.(seg.item.action) : undefined}
                onKeyDown={isBtn ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelect?.(seg.item.action)
                  }
                } : undefined}
              >
                <polyline
                  points={`${ax.toFixed(1)},${ay.toFixed(1)} ${ex.toFixed(1)},${ry.toFixed(1)} ${lx.toFixed(1)},${ry.toFixed(1)}`}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={seg.item.active ? '1.6' : '1.1'}
                  strokeOpacity="0.82"
                  strokeLinejoin="round"
                />
                <circle cx={lx} cy={ry} r={seg.item.active ? 2.6 : 2.1} fill={seg.color} />
                <text x={textX} y={ry - 2} textAnchor={anchor} className="sd-donut-lbl-name">
                  {truncateLabel(seg.item.label, 13)}
                </text>
                <text x={textX} y={ry + 8.5} textAnchor={anchor} className="sd-donut-lbl-meta">
                  {compactVal} · {pct}%
                </text>
              </g>
            )
          })}
        </svg>

        {overflow.length > 0 && (
          <div className="sd-donut-overflow" role="list" aria-label="Smaller slices">
            {overflow.map((seg) => {
              const isBtn = clickable(seg.item)
              const pct = typeof seg.item.pct === 'number' ? seg.item.pct : seg.sharePct
              const compactVal = typeof seg.item.rawValue === 'number' && seg.item.rawValue !== 0
                ? formatCompactINR(seg.item.rawValue)
                : seg.item.valueText
              const inner = (
                <>
                  <i className="sd-donut-swatch" style={{ background: seg.color }} aria-hidden="true" />
                  <span>{seg.item.label}</span>
                  <small>{compactVal} · {pct}%</small>
                </>
              )
              return isBtn ? (
                <button
                  key={seg.item.key || seg.item.label}
                  type="button"
                  role="listitem"
                  className={`sd-donut-pill is-btn${seg.item.active ? ' is-active' : ''}`}
                  onClick={() => onSelect?.(seg.item.action)}
                >
                  {inner}
                </button>
              ) : (
                <span key={seg.item.key || seg.item.label} role="listitem" className="sd-donut-pill">
                  {inner}
                </span>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  if (vizMode === 'trend') {
    const W = 340
    const H = 116
    const { linePath, areaPath, points } = computeTrendPoints(items, W, H)
    const peakPoint = points.reduce((best, p) => (p.magnitude > (best?.magnitude ?? -1) ? p : best), null)
    return (
      <div className="sd-trend-card">
        <svg className="sd-trend-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Trend line chart breakdown">
          {areaPath && <path d={areaPath} fill="var(--accent-600)" opacity="0.14" />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="var(--accent-600)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {points.map((pt, idx) => {
            const showLabel = points.length <= 7 || idx === 0 || idx === points.length - 1 || pt === peakPoint
            const dotColor = vizColorAt(idx)
            return (
              <g
                key={pt.item.key || pt.item.label}
                className={clickable(pt.item) ? 'sd-trend-node' : undefined}
                onClick={clickable(pt.item) ? () => onSelect?.(pt.item.action) : undefined}
              >
                <title>{`${pt.item.label}: ${pt.item.valueText}`}</title>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={pt.item.active ? 5 : 3.6}
                  fill={pt.item.active ? dotColor : 'var(--bg-card)'}
                  stroke={dotColor}
                  strokeWidth="2.1"
                />
                {showLabel && (
                  <text
                    x={pt.x}
                    y={H - 5}
                    textAnchor="middle"
                    className="sd-trend-axis"
                  >
                    {shortAxisLabel(pt.item.label)}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
        {peakPoint && (
          <div className="sd-trend-foot">
            <span>Peak: <strong>{peakPoint.item.label}</strong> · {peakPoint.item.valueText}</span>
            <span>{items.length} points</span>
          </div>
        )}
      </div>
    )
  }

  if (vizMode === 'table') {
    return (
      <div className="sd-table-wrap">
        <table className="sd-table">
          <thead>
            <tr>
              <th scope="col">Group</th>
              <th scope="col" className="is-num">Qty</th>
              <th scope="col" className="is-num">Amount</th>
              <th scope="col" className="is-num">%</th>
            </tr>
          </thead>
          <tbody>
            {items.map((b, idx) => {
              const isBtn = clickable(b)
              const qty = b.count || (String(b.meta || '').match(/\d+/)?.[0] ?? '—')
              return (
                <tr
                  key={b.key || b.label}
                  className={`${isBtn ? 'is-btn' : ''}${b.active ? ' is-active' : ''}`}
                  tabIndex={isBtn ? 0 : undefined}
                  onClick={isBtn ? () => onSelect?.(b.action) : undefined}
                  onKeyDown={isBtn ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelect?.(b.action)
                    }
                  } : undefined}
                >
                  <td className="sd-td-label" title={b.label}>
                    <span className="sd-td-group">
                      <i className="sd-table-dot" style={{ background: vizColorAt(idx) }} aria-hidden="true" />
                      <span>{b.label}</span>
                    </span>
                  </td>
                  <td className="is-num is-muted">{qty}</td>
                  <td className={`is-num sd-td-amt${b.tone && b.tone !== 'neutral' ? ` is-${b.tone}` : ''}`}>{b.valueText}</td>
                  <td className="is-num is-muted">{typeof b.pct === 'number' ? `${b.pct}%` : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  // Default: compact horizontal ranked bars
  return (
    <ul className="stat-detail-bars">
      {items.map((b, idx) => {
        const useSeriesColor = !b.tone || b.tone === 'neutral'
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
                style={{ width: `${b.barPct || 0}%`, ...(useSeriesColor ? { background: vizColorAt(idx) } : {}) }}
              />
            </div>
          </>
        )
        return (
          <li key={b.key || b.label}>
            {clickable(b) ? (
              <button
                type="button"
                className={`stat-detail-bar-btn${b.active ? ' is-active' : ''}`}
                aria-pressed={b.action.type === 'toggleFilter' ? Boolean(b.active) : undefined}
                onClick={() => onSelect?.(b.action)}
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
  )
}
