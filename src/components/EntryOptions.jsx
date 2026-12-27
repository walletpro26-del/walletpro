import { useLayoutEffect, useRef } from 'react'

export default function EntryOptions({
  id, label, options, activeIndex, selected = [], multiple, onSelect, customOption, emptyText, getOptionMeta,
}) {
  const list = useRef(null)
  useLayoutEffect(() => {
    if (activeIndex < 0) return
    const container = list.current
    const option = container?.children[activeIndex]
    if (!option) return
    const bottom = option.offsetTop + option.offsetHeight
    if (option.offsetTop < container.scrollTop) container.scrollTop = option.offsetTop
    else if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight
  }, [activeIndex, options[activeIndex]])

  return (
    <div ref={list} id={id} role="listbox" aria-label={label} aria-multiselectable={multiple || undefined}
      className="combobox-options entry-options custom-scrollbar">
      {options.map((item, index) => {
        const checked = selected.includes(item)
        const meta = item !== customOption && typeof getOptionMeta === 'function' ? getOptionMeta(item) : ''
        return (
          <button key={item} id={`${id}-${index}`} type="button" role="option" tabIndex={-1}
            aria-selected={checked}
            className={`combobox-option${index === activeIndex ? ' is-active' : ''}`}
            onMouseDown={event => event.preventDefault()} onClick={() => onSelect(item)}>
            <span className="combobox-option-copy">
              <span>{item === customOption ? `Add “${item}”` : item}</span>
              {meta && <span className="combobox-option-meta">{meta}</span>}
            </span>
            {multiple ? <span className="entry-option-check" aria-hidden="true">{checked ? '✓' : ''}</span> : checked && <span aria-hidden="true">✓</span>}
          </button>
        )
      })}
      {!options.length && emptyText && <p className="combobox-empty" role="status">{emptyText}</p>}
    </div>
  )
}
