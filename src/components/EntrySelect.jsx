import { useId } from 'react'

export default function EntrySelect({ label, value, onChange, inline = false, children }) {
  const id = useId()
  return (
    <div className={`entry-field${inline ? ' entry-field-inline' : ''}`}>
      <label className="entry-field-label" htmlFor={id}>{label}</label>
      <span className="entry-select-wrap">
        <select id={id} className="entry-control" value={value} onChange={event => onChange(event.target.value)}>
          {children}
        </select>
      </span>
    </div>
  )
}
