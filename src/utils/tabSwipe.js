export const PRIMARY_TABS = ['expense', 'lending', 'bank', 'reports']

export function getNextItemOnSwipe(items, current, direction) {
  if (!Array.isArray(items) || items.length === 0) return null
  const idx = items.indexOf(current)
  if (idx === -1) return null
  if (direction === 'next') return idx < items.length - 1 ? items[idx + 1] : null
  if (direction === 'prev') return idx > 0 ? items[idx - 1] : null
  return null
}

export function getNextTabOnSwipe(currentTab, direction) {
  return getNextItemOnSwipe(PRIMARY_TABS, currentTab, direction)
}

export function isEdgeTouch(startX, viewportWidth, edgeZone = 24) {
  if (!Number.isFinite(startX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return true
  return startX <= edgeZone || startX >= viewportWidth - edgeZone
}

export function isSwipeEligibleViewport(viewportWidth, isCoarsePointer = false) {
  return Boolean(isCoarsePointer || (Number.isFinite(viewportWidth) && viewportWidth <= 1024))
}

export function resolveHorizontalSwipe({
  startX,
  startY,
  endX,
  endY,
  durationMs,
  minDistance = 60,
  ratio = 1.6,
  maxDurationMs = 650,
}) {
  if (
    !Number.isFinite(startX) || !Number.isFinite(startY) ||
    !Number.isFinite(endX) || !Number.isFinite(endY) ||
    !Number.isFinite(durationMs)
  ) {
    return null
  }
  if (durationMs < 0 || durationMs > maxDurationMs) return null

  const dx = endX - startX
  const dy = endY - startY
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)

  if (absX < minDistance) return null
  if (absX < absY * ratio) return null

  // Finger moves left (negative dx) -> advance to next tab on the right
  // Finger moves right (positive dx) -> go back to previous tab on the left
  return dx < 0 ? 'next' : 'prev'
}

export function shouldIgnoreSwipeTarget(target, boundary = null, { allowInsideDialog = false } = {}) {
  if (!target || typeof target.closest !== 'function') return true

  // Never intercept touches inside form controls, sliders, or (for primary tabs) overlays/dialogs
  const selector = allowInsideDialog
    ? 'input, textarea, select, [contenteditable="true"], [role="slider"]'
    : 'input, textarea, select, [contenteditable="true"], [role="slider"], [role="dialog"], .drawer-overlay, .export-sheet-overlay, .floating-panel, .entry-toolbar'
  if (target.closest(selector)) {
    return true
  }

  // Respect horizontally scrollable regions (e.g. wide Bank Records table in Reports)
  let node = target
  const getStyle = typeof window !== 'undefined' ? window.getComputedStyle : null
  while (node && node !== boundary) {
    if (getStyle && typeof node.scrollWidth === 'number' && typeof node.clientWidth === 'number') {
      if (node.scrollWidth > node.clientWidth + 1) {
        const overflowX = getStyle(node).overflowX
        if (overflowX === 'auto' || overflowX === 'scroll') return true
      }
    }
    node = node.parentElement
  }

  return false
}
