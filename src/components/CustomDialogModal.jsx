import useToolDialog from './useToolDialog'
import { useState, useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'

let dialogHandler

export function showConfirm({
  title = 'Confirm action', message = 'Are you sure you want to proceed?',
  confirmText = 'Confirm', cancelText = 'Cancel', variant = 'danger',
} = {}) {
  return new Promise(resolve => {
    if (!dialogHandler) { resolve(false); return }
    dialogHandler({ type: 'confirm', title, message, confirmText, cancelText, variant, resolve })
  })
}

export function showAlert({
  title = 'Notice', message = '', buttonText = 'OK', variant = 'primary',
} = {}) {
  return new Promise(resolve => {
    if (!dialogHandler) { resolve(true); return }
    dialogHandler({ type: 'alert', title, message, confirmText: buttonText, variant, resolve })
  })
}

export function showPrompt({
  title = 'Enter a value', message = '', defaultValue = '', placeholder = '', inputType = 'text',
  confirmText = 'Confirm', cancelText = 'Cancel', variant = 'primary',
} = {}) {
  return new Promise(resolve => {
    if (!dialogHandler) { resolve(null); return }
    dialogHandler({ type: 'prompt', title, message, defaultValue, placeholder, inputType, confirmText, cancelText, variant, resolve })
  })
}

function cancelResult(type) {
  return type === 'prompt' ? null : type === 'alert'
}

export default function CustomDialogModal() {
  const id = useId()
  const pending = useRef([])
  const active = useRef(null)
  const [dialog, setDialog] = useState(null)
  const [inputValue, setInputValue] = useState('')
  const dialogRef = useToolDialog(() => close(false), Boolean(dialog))

  function display(next) {
    active.current = next
    setDialog(next)
    setInputValue(String(next?.defaultValue ?? ''))
  }

  function close(confirmed) {
    const current = active.current
    if (!current) return
    display(pending.current.shift() || null)
    if (confirmed) current.resolve(current.type === 'prompt' ? inputValue : true)
    else current.resolve(cancelResult(current.type))
  }

  useEffect(() => {
    dialogHandler = next => {
      if (active.current) pending.current.push(next)
      else display(next)
    }
    return () => {
      dialogHandler = undefined
      for (const outstanding of [active.current, ...pending.current].filter(Boolean)) {
        outstanding.resolve(cancelResult(outstanding.type))
      }
      active.current = null
      pending.current = []
    }
  }, [])

  if (!dialog) return null

  return createPortal(
    <div className="modal-overlay drawer-overlay confirmation-overlay">
      <div className="modal-backdrop" onClick={() => close(false)} />
      <form ref={dialogRef} tabIndex={-1} className="modal-container confirmation-drawer"
        role="alertdialog" aria-modal="true" aria-labelledby={id} aria-describedby={id + '-message'}
        onSubmit={event => { event.preventDefault(); close(true) }}>
        <div className="tool-dialog-header">
          <h3 id={id}>{dialog.title}</h3>
        </div>
        <div className="confirmation-body custom-scrollbar">
          <div id={id + '-message'}>{dialog.message}</div>
          {dialog.type === 'prompt' && (
            <input type={dialog.inputType} className="entry-control" value={inputValue}
              placeholder={dialog.placeholder} aria-label={dialog.placeholder || 'Value'}
              data-dialog-focus onChange={event => setInputValue(event.target.value)} />
          )}
        </div>
        <div className="confirmation-actions">
          {dialog.type !== 'alert' && (
            <button type="button" data-dialog-focus={dialog.type === 'confirm' && dialog.variant === 'danger' ? '' : undefined} onClick={() => close(false)}>{dialog.cancelText}</button>
          )}
          <button type="submit" className={`confirmation-submit is-${dialog.variant}`}>{dialog.confirmText}</button>
        </div>
      </form>
    </div>,
    document.body
  )
}
