import { useId } from 'react'

export default function EntrySelect({ label, value, onChange, inline = false, children }) {
  const id = useId()
  return (
    <div className={`entry-field${inline ? ' entry-field-inline' : ''}`}>
      <span className="entry-select-wrap entry-float-field">
        <select id={id} className="entry-control" value={value} onChange={event => onChange(event.target.value)}>
          {children}
        </select>
        <label className="entry-float-label" htmlFor={id}>{label}</label>
      </span>
    </div>
  )
}
