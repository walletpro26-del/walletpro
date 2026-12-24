export default function EntryForm({ onSubmit, submitLabel, loading, isSubmitting, editing, children }) {
  const pendingLabel = isSubmitting ? (editing ? 'Updating…' : 'Saving…') : 'Loading…'
  return (
    <form className="entry-form" onSubmit={onSubmit}>
      <div className="entry-form-fields custom-scrollbar">{children}</div>
      <footer className="entry-form-footer">
        <button type="submit" className="btn-primary" disabled={loading}>
          {loading ? <><i className="fas fa-circle-notch fa-spin" aria-hidden="true" /> {pendingLabel}</> : submitLabel}
        </button>
      </footer>
    </form>
  )
}
