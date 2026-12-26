export const PRIMARY_TABS = ['expense', 'lending', 'bank', 'reports']

export function getNextTabOnSwipe(currentTab, direction) {
  const idx = PRIMARY_TABS.indexOf(currentTab)
  if (idx === -1) return null
  if (direction === 'next') return idx < PRIMARY_TABS.length - 1 ? PRIMARY_TABS[idx + 1] : null
  if (direction === 'prev') return idx > 0 ? PRIMARY_TABS[idx - 1] : null
  return null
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

export function shouldIgnoreSwipeTarget(target, boundary = null) {
  if (!target || typeof target.closest !== 'function') return true

  // Never intercept touches inside form controls, overlays, dialogs, or bottom toolbar
  if (target.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [role="dialog"], .drawer-overlay, .export-sheet-overlay, .floating-panel, .entry-toolbar')) {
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
