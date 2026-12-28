import { useId, useRef, useState, useLayoutEffect, useMemo } from 'react'
import { findReferenceRange, searchDetails } from '../utils/expenseDetailSuggestions'
import DropdownToggleIcon from './DropdownToggleIcon'
import EntryOptions from './EntryOptions'
import EntrySelect from './EntrySelect'
import InlineOptionsPanel from './InlineOptionsPanel'
import { buildRankedPaymentModeOptions, classifyPaymentMethod, readDefaultPaymentMode, saveDefaultPaymentMode } from '../utils/paymentModes'

export default function ExpenseDetailsField({
  value, onChange, suggestions = [], allDetails = [], paymentMode, onPaymentModeChange,
  paymentModeCounts = {}, paymentModes = [],
}) {
  const id = useId()
  const listId = id + '-options'
  const input = useRef(null)
  const editor = useRef(null)
  const [open, setOpen] = useState(false)
  const [browse, setBrowse] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const reference = findReferenceRange(value)
  const history = useMemo(() => [...new Set([...suggestions.map(item => item.details), ...allDetails])].filter(Boolean), [suggestions, allDetails])
  const browseOptions = history.filter(item => item !== value).slice(0, 7)
  const options = browse || !value.trim() ? browseOptions : searchDetails(history, value).filter(item => item !== value)
  const canOpen = browseOptions.length > 0
  const showPanel = open && canOpen

  useLayoutEffect(() => {
    const field = input.current
    function fit() {
      field.style.height = 'auto'
      field.style.height = Math.min(180, field.scrollHeight + 2) + 'px'
    }
    fit()
    let width = field.clientWidth
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return
      width = field.clientWidth
      fit()
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [value])

  function close() {
    setOpen(false)
    setBrowse(false)
    setActiveIndex(-1)
  }

  function choose(text) {
    onChange(text)
    input.current?.focus({ preventScroll: true })
    close()
  }

  function handleKeyDown(event) {
    if (event.nativeEvent.isComposing) return
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && (showPanel || event.altKey)) {
      event.preventDefault()
      if (!showPanel) { setOpen(true); setBrowse(true) }
      setActiveIndex(previous => event.key === 'ArrowDown'
        ? Math.min(previous + 1, Math.max(0, options.length - 1))
        : previous <= 0 ? options.length - 1 : previous - 1)
    } else if (event.key === 'Enter' && showPanel && options[activeIndex]) {
      event.preventDefault()
      choose(options[activeIndex])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }

  const paymentModeOptions = useMemo(
    () => buildRankedPaymentModeOptions(paymentModeCounts, paymentModes, paymentMode),
    [paymentModeCounts, paymentModes, paymentMode]
  )
  const [savedDefaultMode, setSavedDefaultMode] = useState(() => readDefaultPaymentMode())
  const paymentClass = useMemo(
    () => classifyPaymentMethod(paymentMode, '', value),
    [paymentMode, value]
  )
  const isCurrentDefault = paymentClass.canonicalMode === savedDefaultMode && paymentClass.canonicalMode !== 'Unspecified'

  return (
    <section className="expense-details-field" aria-labelledby={id + '-label'}>
      <div className="details-field-heading" style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'nowrap' }}>
        <EntrySelect
          label="Payment type"
          value={paymentClass.canonicalMode}
          onChange={onPaymentModeChange}
          options={paymentModeOptions}
          searchable
          minWidth={210}
          inline
        />
        {paymentClass.canonicalMode !== 'Unspecified' ? (
          isCurrentDefault ? (
            <span
              className="paymode-meta-pill is-default"
              title={`Default payment type${paymentClass.summary ? ` · ${paymentClass.summary}` : ''}`}
              aria-label={`Default payment type ${paymentClass.summary || ''}`.trim()}
            >
              ★ {paymentClass.summary || 'Default'}
            </span>
          ) : (
            <button
              type="button"
              className="paymode-meta-pill is-action"
              title={`Set ${paymentClass.canonicalMode} as default`}
              aria-label={`Set ${paymentClass.canonicalMode} as default payment type`}
              onClick={() => {
                const next = saveDefaultPaymentMode(paymentClass.canonicalMode)
                setSavedDefaultMode(next)
              }}
            >
              ☆ {paymentClass.summary || 'Default'}
            </button>
          )
        ) : (
          paymentClass.summary && (
            <span className="paymode-meta-pill" title={`Auto-classified as ${paymentClass.summary}`}>
              {paymentClass.summary}
            </span>
          )
        )}
      </div>
      <div ref={editor} className="entry-input-wrap entry-float-field details-editor-wrap">
        <textarea id={id} ref={input} className="entry-control details-editor" rows={2}
          value={value} onKeyDown={handleKeyDown} placeholder="Shop, item or reference"
          aria-autocomplete="list" aria-controls={showPanel ? listId : undefined}
          aria-activedescendant={showPanel && options[activeIndex] ? listId + '-' + activeIndex : undefined}
          onChange={event => {
            onChange(event.target.value)
            setBrowse(false)
            setOpen(!!event.target.value.trim())
            setActiveIndex(-1)
          }}
        />
        <label id={id + '-label'} htmlFor={id} className="entry-float-label">Details</label>
        {(value || canOpen) && <div className="entry-field-actions">
          {!showPanel && value && <button type="button" className="combobox-icon-button" aria-label="Clear details"
            onMouseDown={event => event.preventDefault()}
            onClick={() => { onChange(''); input.current?.focus({ preventScroll: true }); close() }}>×</button>}
          {canOpen && <button type="button" className="combobox-icon-button dropdown-toggle"
            aria-label={showPanel ? 'Close details dropdown' : 'Show details suggestions'}
            aria-expanded={showPanel} aria-controls={showPanel ? listId : undefined}
            onMouseDown={event => event.preventDefault()}
            onClick={() => { if (showPanel) close(); else { input.current?.focus({ preventScroll: true }); setBrowse(true); setOpen(true) } }}>
            <DropdownToggleIcon open={showPanel} />
          </button>}
        </div>}
      </div>
      {reference && <button type="button" className="details-text-action details-reference"
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
        input.current?.focus({ preventScroll: true })
        input.current?.setSelectionRange(reference.start, reference.end)
      }}>Edit reference</button>}
      {showPanel && <InlineOptionsPanel open={showPanel} anchorRef={editor} onDismiss={close} className="entry-options-panel">
        <EntryOptions id={listId} label="Details suggestions" options={options} activeIndex={activeIndex} onSelect={choose} emptyText="No matching suggestions" />
      </InlineOptionsPanel>}
    </section>
  )
}
