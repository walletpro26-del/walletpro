import { useState } from 'react'

export default function StatementPasswordPrompt({
  fileName = '',
  fileType = 'pdf',
  error = '',
  busy = false,
  onSubmit,
  onCancel,
}) {
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  const handleFormSubmit = (event) => {
    event.preventDefault()
    if (!password || busy) return
    onSubmit?.(password)
  }

  return (
    <form className="stmt-lock-card" onSubmit={handleFormSubmit} aria-label="Unlock password-protected statement">
      <div className="stmt-lock-head">
        <strong>Password-protected {fileType === 'excel' ? 'Excel' : 'PDF'}</strong>
        <span className="stmt-lock-file" title={fileName}>{fileName}</span>
      </div>
      <p className="stmt-lock-hint">
        Unlocked locally on this device only — your file and password are never uploaded or saved.
      </p>
      <div className="stmt-lock-row">
        <input
          type={showPassword ? 'text' : 'password'}
          className="entry-control"
          autoFocus
          autoComplete="off"
          placeholder="Enter statement password"
          aria-label="Statement password"
          value={password}
          disabled={busy}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          type="button"
          className="btn-outline stmt-lock-eye"
          onClick={() => setShowPassword((v) => !v)}
          aria-label={showPassword ? 'Hide password' : 'Show password'}
        >
          {showPassword ? 'Hide' : 'Show'}
        </button>
      </div>
      {error && <div className="stmt-lock-error" role="alert">{error}</div>}
      <div className="stmt-lock-actions">
        <button type="button" className="btn-outline" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={!password || busy}>
          {busy ? 'Unlocking…' : 'Unlock & parse'}
        </button>
      </div>
    </form>
  )
}
