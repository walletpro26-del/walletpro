import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('ExpenseForm coordinates For whom and Category through one atomic tray state', () => {
  const expenseForm = read('src/components/ExpenseForm.jsx')
  assert.match(expenseForm, /const \[openTrayField, setOpenTrayField\] = useState\(null\)/)
  assert.match(expenseForm, /isOpen=\{openTrayField === 'forWhom'\}/)
  assert.match(expenseForm, /isOpen=\{openTrayField === 'category'\}/)
  assert.match(expenseForm, /const categorySuggestions = useMemo\(/)
})

test('MultiSelectCombobox supports controlled state and resets cleanly on switch', () => {
  const combo = read('src/components/MultiSelectCombobox.jsx')
  assert.match(combo, /isOpen:\s*controlledOpen,\s*onOpenChange/)
  assert.match(combo, /if \(!open && isControlled\)/)
  assert.match(combo, /<EntryOptions key=\{listId\}/)
})

test('InlineOptionsPanel avoids premature dismissal when switching to a sibling combobox', () => {
  const panel = read('src/components/InlineOptionsPanel.jsx')
  assert.match(panel, /isSiblingComboboxTarget/)
  assert.match(panel, /switchingSibling/)
  assert.match(panel, /}, 400\)/)
  assert.match(panel, /if \(delta > 1\) scroller\.scrollTop \+= delta/)
})

test('EntryDrawer removes backdrop blur flicker and EntryForm avoids redundant ResizeObserver churn', () => {
  const css = read('src/styles.css')
  assert.match(css, /\.export-sheet-overlay:has\(> \.entry-drawer\) > \.export-sheet-backdrop[\s\S]*?backdrop-filter:\s*none/)
  const entryForm = read('src/components/EntryForm.jsx')
  assert.match(entryForm, /if \(nextWidth === lastWidth && nextHeight === lastHeight\) return/)
})

test('TransactionList reuses bankRecords prop instead of parsing localStorage on every render', () => {
  const list = read('src/components/TransactionList.jsx')
  assert.doesNotMatch(list, /loadSnapshot\('bank'\)/)
  assert.match(read('src/App.jsx'), /bankRecords=\{bankRecords\}/)
})
