import { useRef } from 'react'
import {
  isEdgeTouch,
  isSwipeEligibleViewport,
  resolveHorizontalSwipe,
  shouldIgnoreSwipeTarget,
} from '../utils/tabSwipe'

/**
 * Passive touch swipe hook for drawers, modals, and sub-tab views.
 * Finger left -> `onNext`, finger right -> `onPrev`.
 * Safely ignores form controls, horizontally scrolling tables/strips, and OS edge gestures.
 */
export default function useHorizontalSwipe({ onPrev, onNext, enabled = true, allowInsideDialog = true } = {}) {
  const stateRef = useRef(null)

  if (!enabled || (!onPrev && !onNext)) {
    return {}
  }

  return {
    onTouchStart(event) {
      stateRef.current = null
      if (!event?.touches || event.touches.length !== 1) return
      const isCoarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
      if (!isSwipeEligibleViewport(window.innerWidth, isCoarse)) return
      const touch = event.touches[0]
      if (isEdgeTouch(touch.clientX, window.innerWidth)) return
      if (shouldIgnoreSwipeTarget(event.target, event.currentTarget, { allowInsideDialog })) return
      stateRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        cancelled: false,
      }
    },
    onTouchMove(event) {
      const state = stateRef.current
      if (!state || state.cancelled) return
      if (!event?.touches || event.touches.length !== 1) {
        state.cancelled = true
        return
      }
      const touch = event.touches[0]
      const absX = Math.abs(touch.clientX - state.startX)
      const absY = Math.abs(touch.clientY - state.startY)
      if (absY > 12 && absY > absX * 0.9) {
        state.cancelled = true
      }
    },
    onTouchEnd(event) {
      const state = stateRef.current
      stateRef.current = null
      if (!state || state.cancelled || !event?.changedTouches || event.changedTouches.length !== 1) return
      if (window.getSelection?.()?.toString()?.length > 0) return
      const touch = event.changedTouches[0]
      const direction = resolveHorizontalSwipe({
        startX: state.startX,
        startY: state.startY,
        endX: touch.clientX,
        endY: touch.clientY,
        durationMs: Date.now() - state.startTime,
      })
      if (direction === 'next') onNext?.()
      else if (direction === 'prev') onPrev?.()
    },
    onTouchCancel() {
      stateRef.current = null
    },
  }
}
