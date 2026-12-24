export default function DropdownToggleIcon({ open }) {
  return (
    <svg className="dropdown-toggle-icon" width="14" height="14" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={open ? 'm7 7 10 10M17 7 7 17' : 'm6 9 6 6 6-6'} />
    </svg>
  )
}
