import { useEffect, useMemo, useRef, useState, useId } from 'react'
import DropdownToggleIcon from './DropdownToggleIcon.jsx'
import EntryOptions from './EntryOptions.jsx'
import InlineOptionsPanel from './InlineOptionsPanel.jsx'

export default function MultiSelectCombobox({
  label, value, onChange, suggestions = [], placeholder, allowMulti = true, inlineContainer,
  isOpen: controlledOpen, onOpenChange, getOptionMeta,
}) {
  const id = useId()
  const listId = id + '-options'
  const inputWrap = useRef(null)
  const inputRef = useRef(null)
  const multipleButton = useRef(null)
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const open = isControlled ? Boolean(controlledOpen) : uncontrolledOpen
  const setOpen = (next) => {
    if (isControlled) onOpenChange?.(next)
    else setUncontrolledOpen(next)
  }

  useEffect(() => {
    if (!open && isControlled) {
      setQuery('')
      setMultiple(false)
      setActiveIndex(-1)
    }
  }, [open, isControlled])
  const [query, setQuery] = useState('')
  const [multiple, setMultiple] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const selected = allowMulti ? String(value || '').split('|||').map(item => item.trim()).filter(Boolean) : value ? [value] : []
  const choices = useMemo(() => [...new Set(suggestions.flatMap(item =>
    typeof item === 'string' ? (allowMulti ? item.split('|||') : [item]).map(text => text.trim()).filter(Boolean) : []
  ))], [allowMulti, suggestions])
  const search = query.trim()
  const normalized = search.toLowerCase()
  const available = multiple ? [...new Set([...choices, ...selected])] : choices
  const matches = useMemo(() => {
    const ranked = available.map(item => {
      const text = item.toLowerCase()
      const meta = typeof getOptionMeta === 'function' ? String(getOptionMeta(item) || '').toLowerCase() : ''
      const rank = text === normalized ? 0 : text.startsWith(normalized) ? 1 : (text.includes(normalized) || (meta && meta.includes(normalized))) ? 2 : 3
      return { item, rank }
    })
    return ranked.filter(({ rank }) => rank < 3).sort((a, b) => a.rank - b.rank).slice(0, 60).map(({ item }) => item)
  }, [available, normalized, getOptionMeta])
  const custom = multiple && search && !available.some(item => item.toLowerCase() === normalized) ? search : undefined
  const options = custom ? [...matches, custom] : matches
  const canOpen = choices.length > 0 || allowMulti
  const showPanel = open && canOpen

  function close() {
    setOpen(false)
    setQuery('')
    setMultiple(false)
    setActiveIndex(-1)
  }

  function showAll() {
    setOpen(true)
    setQuery('')
    setMultiple(selected.length > 1)
    setActiveIndex(-1)
  }

  function choose(item) {
    inputRef.current?.focus({ preventScroll: true })
    if (multiple) {
      onChange((selected.includes(item) ? selected.filter(current => current !== item) : [...selected, item]).join('|||'))
      setQuery('')
      setActiveIndex(-1)
    } else {
      onChange(item)
      close()
    }
  }

  function handleKeyDown(event) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!canOpen) return
      event.preventDefault()
      if (!showPanel) {
        showAll()
        setActiveIndex(event.key === 'ArrowDown' ? 0 : Math.min(60, choices.length) - 1)
      } else if (options.length) {
        setActiveIndex(index => event.key === 'ArrowDown'
          ? Math.min(options.length - 1, index + 1)
          : index <= 0 ? options.length - 1 : index - 1)
      }
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (showPanel && options[activeIndex]) choose(options[activeIndex])
      else if (multiple && search) choose(custom || available.find(item => item.toLowerCase() === normalized) || search)
      else close()
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }

  return (
    <div className="entry-field">
      <div className="entry-input-wrap entry-float-field" ref={inputWrap}>
        <input id={id} ref={inputRef} type="text" className="entry-control"
          placeholder={multiple ? 'Find or add' : placeholder || ' '}
          value={multiple ? query : selected.length > 1 ? selected.join(', ') : value || ''}
          role="combobox" aria-autocomplete="list" aria-expanded={showPanel}
          aria-controls={showPanel ? listId : undefined}
          aria-activedescendant={showPanel && options[activeIndex] ? listId + '-' + activeIndex : undefined}
          autoComplete="off"
          onChange={event => {
            setOpen(true)
            setQuery(event.target.value)
            setActiveIndex(-1)
            if (!multiple) onChange(event.target.value)
          }}
          onClick={() => { if (!open && canOpen) showAll() }}
          onKeyDown={handleKeyDown}
        />
        <label className="entry-float-label" htmlFor={id}>{label}</label>
        {(value || canOpen) && (
          <div className="entry-field-actions">
            {!showPanel && value && <button type="button" className="combobox-icon-button" aria-label={'Clear ' + label}
              onMouseDown={event => event.preventDefault()}
              onClick={() => {
              onChange('')
              setQuery('')
              setActiveIndex(-1)
              inputRef.current?.focus({ preventScroll: true })
            }}>×</button>}
            {canOpen && <button type="button" className="combobox-icon-button dropdown-toggle"
              aria-label={showPanel ? 'Close ' + label + ' dropdown' : 'Show ' + label + ' suggestions'}
              aria-expanded={showPanel} aria-controls={showPanel ? listId : undefined}
              onMouseDown={event => event.preventDefault()}
              onKeyDown={event => {
                if (event.key === 'Tab' && !event.shiftKey && showPanel && multipleButton.current) {
                  event.preventDefault()
                  multipleButton.current.focus()
                }
              }}
              onClick={() => { if (showPanel) close(); else { showAll(); inputRef.current?.focus({ preventScroll: true }) } }}>
              <DropdownToggleIcon open={showPanel} />
            </button>}
          </div>
        )}
      </div>
      {showPanel && (
        <InlineOptionsPanel open={showPanel} anchorRef={inputWrap} containerRef={inlineContainer} onDismiss={close} className="entry-options-panel">
          {allowMulti && <div className="combobox-toolbar entry-options-toolbar">
            <button ref={multipleButton} type="button" aria-pressed={multiple} onMouseDown={event => event.preventDefault()} onClick={() => {
              setMultiple(!multiple)
              setQuery('')
              setActiveIndex(-1)
              inputRef.current?.focus({ preventScroll: true })
            }}>{multiple ? 'Multi on' : 'Select multiple'}</button>
            {multiple && <span className="entry-options-count">{selected.length} selected</span>}
            {multiple && (
              <div className="entry-options-toolbar-actions">
                {matches.length > 0 && <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => onChange([...new Set([...selected, ...matches])].join('|||'))}>All</button>}
                <button type="button" className="entry-options-done" onMouseDown={event => event.preventDefault()} onClick={() => {
                  close()
                  inputRef.current?.focus({ preventScroll: true })
                }}>Done</button>
              </div>
            )}
          </div>}
          <EntryOptions key={listId} id={listId} label={label + ' suggestions'} options={options} activeIndex={activeIndex}
            selected={selected} multiple={multiple} onSelect={choose} customOption={custom} getOptionMeta={getOptionMeta}
            emptyText={search ? 'No matching suggestions' : 'Type a name to get started'} />
        </InlineOptionsPanel>
      )}
    </div>
  )
}
