import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState } from 'react'
import FloatingPanel from './FloatingPanel.jsx'

function extractText(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (isValidElement(node)) return extractText(node.props?.children)
  return ''
}

function parseOptionsFromChildren(children) {
  const result = []
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return
    if (child.type === 'option') {
      const label = extractText(child.props.children).trim()
      const value = child.props.value !== undefined ? String(child.props.value) : label
      result.push({
        value,
        label: label || value,
        disabled: Boolean(child.props.disabled),
        tone: child.props['data-tone'] || undefined,
      })
    } else if (child.type === 'optgroup') {
      const groupLabel = child.props.label || ''
      Children.forEach(child.props.children, (sub) => {
        if (!isValidElement(sub) || sub.type !== 'option') return
        const label = extractText(sub.props.children).trim()
        const value = sub.props.value !== undefined ? String(sub.props.value) : label
        result.push({
          value,
          label: label || value,
          disabled: Boolean(sub.props.disabled || child.props.disabled),
          group: groupLabel,
          tone: sub.props['data-tone'] || undefined,
        })
      })
    } else if (child.props?.children) {
      result.push(...parseOptionsFromChildren(child.props.children))
    }
  })
  return result
}

export default function AppSelect({
  id,
  value = '',
  onChange,
  options,
  children,
  placeholder = '',
  prefix = null,
  ariaLabel,
  ariaLabelledBy,
  className = '',
  triggerClassName = '',
  menuClassName = '',
  disabled = false,
  align = 'start',
  minWidth = 148,
  maxHeight = 260,
  resetOnSelect = false,
  searchable,
  size = 'default',
  style,
  defaultValue,
  onSetDefault,
  canSetDefault,
}) {
  const generatedId = useId()
  const triggerId = id || `${generatedId}-trigger`
  const listId = `${generatedId}-listbox`
  const anchorRef = useRef(null)
  const triggerRef = useRef(null)
  const listRef = useRef(null)
  const searchRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)

  const parsedOptions = useMemo(() => {
    if (Array.isArray(options)) {
      return options.map((opt) => ({
        value: String(opt.value),
        label: String(opt.label ?? opt.value),
        meta: opt.meta ?? null,
        disabled: Boolean(opt.disabled),
        tone: opt.tone,
      }))
    }
    return parseOptionsFromChildren(children)
  }, [options, children])

  const menuOptions = useMemo(
    () => parsedOptions.filter((opt) => !(opt.disabled && opt.value === '' && (resetOnSelect || placeholder))),
    [parsedOptions, resetOnSelect, placeholder],
  )

  const isSearchable = typeof searchable === 'boolean' ? searchable : menuOptions.length > 10

  const filteredOptions = useMemo(() => {
    if (!isSearchable) return menuOptions
    const needle = query.trim().toLowerCase()
    if (!needle) return menuOptions
    return menuOptions.filter((opt) => opt.label.toLowerCase().includes(needle))
  }, [isSearchable, menuOptions, query])

  const stringValue = value === null || value === undefined ? '' : String(value)
  const selectedOption = resetOnSelect
    ? null
    : parsedOptions.find((opt) => opt.value === stringValue) || null

  const fallbackPlaceholder = useMemo(() => {
    if (placeholder) return placeholder
    const emptyOpt = parsedOptions.find((opt) => opt.value === '')
    return emptyOpt ? emptyOpt.label : ''
  }, [placeholder, parsedOptions])

  const displayLabel = selectedOption
    ? selectedOption.label
    : (fallbackPlaceholder || 'Select')
  const showingPlaceholder = !selectedOption || (stringValue === '' && resetOnSelect)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActiveIndex(-1)
      return
    }
    const initial = filteredOptions.findIndex((opt) => !opt.disabled && opt.value === stringValue)
    if (initial >= 0) {
      setActiveIndex(initial)
    } else {
      setActiveIndex(filteredOptions.findIndex((opt) => !opt.disabled))
    }
  }, [open, stringValue]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || activeIndex < 0) return
    const el = listRef.current?.querySelector(`[data-option-index="${activeIndex}"]`)
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [open, activeIndex])

  useEffect(() => {
    if (!open || !isSearchable) return
    const first = filteredOptions.findIndex((opt) => !opt.disabled)
    setActiveIndex((prev) => {
      if (prev >= 0 && prev < filteredOptions.length && !filteredOptions[prev]?.disabled) return prev
      return first
    })
  }, [open, isSearchable, query, filteredOptions])

  const moveHighlight = (step) => {
    const count = filteredOptions.length
    if (!count) return
    let idx = activeIndex
    for (let tries = 0; tries < count; tries += 1) {
      idx = (idx + step + count) % count
      if (!filteredOptions[idx]?.disabled) {
        setActiveIndex(idx)
        return
      }
    }
  }

  const jumpHighlight = (edge) => {
    if (!filteredOptions.length) return
    if (edge === 'start') {
      setActiveIndex(filteredOptions.findIndex((opt) => !opt.disabled))
    } else {
      for (let i = filteredOptions.length - 1; i >= 0; i -= 1) {
        if (!filteredOptions[i]?.disabled) {
          setActiveIndex(i)
          return
        }
      }
    }
  }

  const commitOption = (opt) => {
    if (!opt || opt.disabled) return
    setOpen(false)
    onChange?.(opt.value)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const handleKeyDown = (event) => {
    if (disabled) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) setOpen(true)
      else moveHighlight(1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) setOpen(true)
      else moveHighlight(-1)
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      jumpHighlight('start')
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      jumpHighlight('end')
    } else if (event.key === 'Enter' || (event.key === ' ' && event.currentTarget !== searchRef.current)) {
      event.preventDefault()
      if (!open) setOpen(true)
      else if (activeIndex >= 0) commitOption(filteredOptions[activeIndex])
    } else if (event.key === 'Tab' && open) {
      setOpen(false)
    }
  }

  const sizeClass = size === 'compact' ? ' is-compact' : size === 'bare' ? ' is-bare' : ''

  return (
    <div
      ref={anchorRef}
      className={`app-select${sizeClass}${open ? ' is-open' : ''}${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        data-placeholder={showingPlaceholder ? '' : undefined}
        className={`app-select-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`}
        onClick={() => {
          if (disabled) return
          setOpen((prev) => !prev)
        }}
        onKeyDown={handleKeyDown}
      >
        {prefix && <span className="app-select-prefix">{prefix}</span>}
        <span className="app-select-value">{displayLabel}</span>
        <svg
          className="app-select-chevron"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      <FloatingPanel
        open={open}
        anchorRef={anchorRef}
        onDismiss={() => setOpen(false)}
        align={align}
        minWidth={minWidth}
        maxHeight={maxHeight}
        className={`app-select-panel${menuClassName ? ` ${menuClassName}` : ''}`}
      >
        {isSearchable && (
          <input
            ref={searchRef}
            type="search"
            className="app-select-search"
            placeholder="Filter options…"
            aria-label={ariaLabel ? `Filter ${ariaLabel}` : 'Filter options'}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
          />
        )}
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className="app-select-options custom-scrollbar"
        >
          {filteredOptions.length > 0 ? (
            filteredOptions.map((opt, idx) => {
              const selected = !resetOnSelect && opt.value === stringValue
              const active = idx === activeIndex
              const optionBtn = (
                <button
                  key={onSetDefault ? undefined : `${opt.value}-${idx}`}
                  type="button"
                  role="option"
                  data-option-index={idx}
                  aria-selected={selected}
                  disabled={opt.disabled}
                  className={`app-select-option${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}${opt.tone === 'danger' ? ' is-danger' : ''}`}
                  onMouseEnter={() => { if (!opt.disabled) setActiveIndex(idx) }}
                  onClick={() => commitOption(opt)}
                >
                  <span className="app-select-option-label">{opt.label}</span>
                  {opt.meta != null && <span className="app-select-option-meta">{opt.meta}</span>}
                  {selected && (
                    <svg
                      className="app-select-check"
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 12.5 9.5 17 19 7" />
                    </svg>
                  )}
                </button>
              )
              if (!onSetDefault) return optionBtn
              const allowDefault = canSetDefault ? canSetDefault(opt) : !opt.disabled
              const isDefault = allowDefault && opt.value === String(defaultValue ?? '')
              return (
                <div
                  key={`${opt.value}-${idx}`}
                  className={`app-select-option-row${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}`}
                  onMouseEnter={() => { if (!opt.disabled) setActiveIndex(idx) }}
                >
                  {optionBtn}
                  {allowDefault ? (
                    <button
                      type="button"
                      className={`app-select-default-btn${isDefault ? ' is-default' : ''}`}
                      aria-label={isDefault ? `${opt.label} is default` : `Set ${opt.label} as default`}
                      aria-pressed={isDefault}
                      title={isDefault ? 'Default' : `Set ${opt.label} as default`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={(event) => {
                        event.stopPropagation()
                        onSetDefault(opt.value)
                      }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill={isDefault ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
                      </svg>
                    </button>
                  ) : (
                    <span className="app-select-default-spacer" aria-hidden="true" />
                  )}
                </div>
              )
            })
          ) : (
            <div className="app-select-empty">No matches</div>
          )}
        </div>
      </FloatingPanel>
    </div>
  )
}
