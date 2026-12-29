import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  PRIMARY_TABS,
  getNextItemOnSwipe,
  getNextTabOnSwipe,
  isEdgeTouch,
  isSwipeEligibleViewport,
  resolveHorizontalSwipe,
} from '../src/utils/tabSwipe.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('getNextTabOnSwipe moves across tabs without wrapping past edges', () => {
  assert.deepEqual(PRIMARY_TABS, ['expense', 'lending', 'bank', 'reports'])
  assert.equal(getNextTabOnSwipe('expense', 'prev'), null)
  assert.equal(getNextTabOnSwipe('expense', 'next'), 'lending')
  assert.equal(getNextTabOnSwipe('lending', 'next'), 'bank')
  assert.equal(getNextTabOnSwipe('bank', 'next'), 'reports')
  assert.equal(getNextTabOnSwipe('reports', 'next'), null)
  assert.equal(getNextTabOnSwipe('reports', 'prev'), 'bank')
  assert.equal(getNextTabOnSwipe('lending', 'prev'), 'expense')
  assert.equal(getNextTabOnSwipe('unknown', 'next'), null)
})

test('resolveHorizontalSwipe distinguishes left/right flicks from vertical scroll and slow drags', () => {
  // Clean left swipe (advance to next tab)
  assert.equal(resolveHorizontalSwipe({ startX: 250, startY: 300, endX: 140, endY: 312, durationMs: 220 }), 'next')
  // Clean right swipe (go to previous tab)
  assert.equal(resolveHorizontalSwipe({ startX: 120, startY: 300, endX: 240, endY: 310, durationMs: 200 }), 'prev')
  // Too short
  assert.equal(resolveHorizontalSwipe({ startX: 200, startY: 300, endX: 160, endY: 300, durationMs: 180 }), null)
  // Mostly vertical scroll
  assert.equal(resolveHorizontalSwipe({ startX: 200, startY: 300, endX: 130, endY: 420, durationMs: 220 }), null)
  // Diagonal wobble
  assert.equal(resolveHorizontalSwipe({ startX: 200, startY: 300, endX: 120, endY: 360, durationMs: 220 }), null)
  // Too slow
  assert.equal(resolveHorizontalSwipe({ startX: 250, startY: 300, endX: 100, endY: 302, durationMs: 900 }), null)
})

test('edge touch and viewport guards protect system back gestures and desktop', () => {
  assert.equal(isEdgeTouch(12, 390), true)
  assert.equal(isEdgeTouch(378, 390), true)
  assert.equal(isEdgeTouch(195, 390), false)
  assert.equal(isSwipeEligibleViewport(390, true), true)
  assert.equal(isSwipeEligibleViewport(820, false), true)
  assert.equal(isSwipeEligibleViewport(1280, true), true)
  assert.equal(isSwipeEligibleViewport(1440, false), false)
})

test('App wires passive touch swipe handlers onto the content area outside fixed toolbar transforms', () => {
  const app = read('src/App.jsx')
  assert.match(app, /onTouchStart={handleTabTouchStart}/)
  assert.match(app, /onTouchMove={handleTabTouchMove}/)
  assert.match(app, /onTouchEnd={handleTabTouchEnd}/)
  assert.match(app, /tab-panel-stage/)
})

test('getNextItemOnSwipe and useHorizontalSwipe cover dialogs, details, and sub-tabs', () => {
  assert.equal(getNextItemOnSwipe(['a', 'b', 'c'], 'a', 'next'), 'b')
  assert.equal(getNextItemOnSwipe(['a', 'b', 'c'], 'c', 'next'), null)
  assert.equal(getNextItemOnSwipe(['a', 'b', 'c'], 'b', 'prev'), 'a')
  assert.equal(getNextItemOnSwipe(['a', 'b', 'c'], 'a', 'prev'), null)

  for (const file of [
    'src/components/TransactionModal.jsx',
    'src/components/StatDetailDrawer.jsx',
    'src/components/PreLoginFeaturesModal.jsx',
    'src/components/LegalModal.jsx',
    'src/components/PersonMergeModal.jsx',
    'src/components/CsvImportModal.jsx',
    'src/components/AdminPanelView.jsx',
  ]) {
    assert.match(read(file), /useHorizontalSwipe/)
  }

  const app = read('src/App.jsx')
  const lock = read('src/components/AppLockScreen.jsx')
  assert.match(app, /shouldLockAfterResume\(authState\.uid, now, undefined, undefined, devicePromptHiddenAtRef\.current\)/)
  assert.match(lock, /_biometricPromptInFlight/)
  assert.match(lock, /_autoPromptedSessionSeq === sessionAtEffect/)
})
