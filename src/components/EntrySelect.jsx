import { useId } from 'react'
import AppSelect from './AppSelect.jsx'

export default function EntrySelect({ label, labelSuffix = null, value, onChange, inline = false, options, searchable, minWidth, defaultValue, onSetDefault, canSetDefault, children }) {
  const id = useId()
  const labelId = `${id}-label`
  return (
    <div className={`entry-field${inline ? ' entry-field-inline' : ''}`}>
      <span className="entry-select-wrap entry-float-field is-floated">
        <AppSelect
          id={id}
          ariaLabelledBy={labelId}
          value={value}
          onChange={onChange}
          options={options}
          searchable={searchable}
          defaultValue={defaultValue}
          onSetDefault={onSetDefault}
          canSetDefault={canSetDefault}
          className="entry-app-select"
          triggerClassName="entry-control"
          minWidth={minWidth ?? (inline ? 128 : 168)}
        >
          {children}
        </AppSelect>
        <span id={labelId} className="entry-float-label">
          {label}
          {labelSuffix}
        </span>
      </span>
    </div>
  )
}
