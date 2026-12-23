import { useState, useEffect, useMemo } from 'react'
import { compressImage, getAttachment, getBase64ByteSize } from '../api/attachments'
import { getPersonContactMap } from '../utils/commUtils'
import MultiSelectCombobox from './MultiSelectCombobox'
import { normalizePersonName } from '../api/entityNormalizer'
import { getLendingRemarkSuggestions } from '../utils/personContacts'

export default function LendingForm({ suggestions, allLending = [], onSave, loading, editData, onCancelEdit }) {
  const today = new Date().toISOString().split('T')[0]
  const [transactionType, setTransactionType] = useState(
    ['Lend', 'They Return', 'Borrow', 'I Return', 'Forgive'].includes(editData?.type) ? editData.type : 'Lend'
  )

  const [form, setForm] = useState({
    date: editData?.date?.split('T')[0] || today,
    person: editData?.person || '',
    mobileNo: editData?.mobileNo || editData?.phone || '',
    email: editData?.email || '',
    amount: editData?.amount || '',
    remarks: editData?.remarks || '',
    fileData: null,
    fileName: '',
    mimeType: '',
  })
  const [fileLabel, setFileLabel] = useState(editData?.fileName ? (editData.fileName.length > 5 ? editData.fileName.slice(0, 5) + '…' : editData.fileName) : 'File')
  const [existingAttachmentPreview, setExistingAttachmentPreview] = useState(null)
  const [loadingAttachment, setLoadingAttachment] = useState(false)
  const [attachmentError, setAttachmentError] = useState('')
  const [attachmentSuccess, setAttachmentSuccess] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [editingContact, setEditingContact] = useState(false)
  const [contactDirty, setContactDirty] = useState(false)
  const personContacts = useMemo(() => getPersonContactMap(allLending), [allLending])
  const savedContact = personContacts[normalizePersonName(form.person || '').trim().toLowerCase()]
  const hasSavedContact = !!(savedContact?.mobileNo || savedContact?.email || (editData?.person === form.person && (editData?.mobileNo || editData?.phone || editData?.email)))
  const showContactFields = !!form.person.trim() && (!hasSavedContact || editingContact)
  const remarkSuggestions = useMemo(() => getLendingRemarkSuggestions(allLending, form.person, transactionType), [allLending, form.person, transactionType])

  function changePerson(person) {
    if (person === form.person) return
    const contact = personContacts[normalizePersonName(person).trim().toLowerCase()]
    setForm(previous => ({ ...previous, person, mobileNo: contact?.mobileNo || '', email: contact?.email || '' }))
    setEditingContact(false)
    setContactDirty(false)
  }

  useEffect(() => {
    if (editingContact || contactDirty || editData || !savedContact) return
    setForm(previous => ({ ...previous, mobileNo: savedContact.mobileNo || '', email: savedContact.email || '' }))
  }, [savedContact, editingContact, contactDirty, editData])

  useEffect(() => {
    if (!loading) {
      setIsSubmitting(false)
    }
  }, [loading])

  // Load existing attachment preview when editing
  useEffect(() => {
    if (editData?.hasAttachment && !editData?.fileData) {
      setLoadingAttachment(true)
      setAttachmentError('')
      setAttachmentSuccess('')
      getAttachment('lending', editData.id)
        .then((data) => {
          if (data) {
            setExistingAttachmentPreview(data)
            setAttachmentSuccess('✔ Attachment fetched successfully')
          } else {
            setAttachmentError('⚠ Attachment file could not be retrieved.')
          }
        })
        .catch((err) => {
          setAttachmentError('⚠ Failed to fetch attachment: ' + (err?.message || 'Error'))
        })
        .finally(() => setLoadingAttachment(false))
    } else if (editData?.fileData) {
      setExistingAttachmentPreview(editData.fileData)
      setAttachmentSuccess('✔ Attachment fetched successfully')
    }
  }, [editData?.id])

  function set(key, val) { setForm((s) => ({ ...s, [key]: val })) }

  async function handleFile(e) {
    const f = e.target.files?.[0]
    if (!f) {
      set('fileData', null); set('fileName', ''); set('mimeType', ''); setFileLabel('None')
      setAttachmentError('')
      setAttachmentSuccess('')
      return
    }
    setAttachmentError('')
    setAttachmentSuccess('')
    try {
      const dataUrl = await compressImage(f)
      const sizeKB = (getBase64ByteSize(dataUrl) / 1024).toFixed(1)
      setForm((s) => ({ ...s, fileData: dataUrl, fileName: f.name, mimeType: f.type || 'application/octet-stream' }))
      setFileLabel(f.name.length > 5 ? f.name.slice(0, 5) + '…' : f.name)
      setAttachmentSuccess(`✔ Attached: ${f.name} (${sizeKB} KB)`)
    } catch (err) {
      setFileLabel('Error')
      setAttachmentError(`⚠ ${err?.message || 'Failed to process attachment.'}`)
      e.target.value = ''
    }
  }

  function clearFile() {
    set('fileData', null); set('fileName', ''); set('mimeType', ''); setFileLabel('None')
    setAttachmentError('')
    setAttachmentSuccess('')
  }

  function handleSubmit(e) {
    e.preventDefault()
    setIsSubmitting(true)
    onSave({
      ...form,
      person: normalizePersonName(form.person),
      contactEdited: contactDirty || !!editData?.contactEdited,
      contactUpdatedAt: contactDirty ? new Date().toISOString() : (editData?.contactUpdatedAt || ''),
      formType: 'lending',
      type: transactionType,
      lendType: transactionType,
      id: editData?.id,
      existingFileName: editData?.fileName,
      existingMimeType: editData?.mimeType,
      hasAttachment: editData?.hasAttachment,
      hasChunkedAttachment: editData?.hasChunkedAttachment,
    })
    if (!editData) {
      setForm({
        date: today,
        person: '',
        mobileNo: '',
        email: '',
        amount: '',
        remarks: '',
        fileData: null,
        fileName: '',
        mimeType: '',
      })
      setFileLabel('None')
      setContactDirty(false)
      setEditingContact(false)
    }
  }

  return (
    <div className="lending-entry animate-fade-in" style={{ position: 'relative', zIndex: 10 }}>
      {editData && (
        <div className="edit-banner">
          <span><i className="fas fa-edit"></i> Editing Record</span>
          <button className="btn-outline" onClick={onCancelEdit} style={{ padding: '4px 12px', fontSize: 11 }}>Cancel</button>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <label className="lending-type-field">
          <span>Transaction type</span>
          <select value={transactionType} onChange={event => setTransactionType(event.target.value)}>
            <option value="Lend">I lent money</option>
            <option value="Borrow">I borrowed money</option>
            <option value="They Return">They repaid me</option>
            <option value="I Return">I repaid them</option>
            <option value="Forgive">Forgive a loan</option>
          </select>
        </label>

        {/* Attachment Preview & Status */}
        {(form.fileData || existingAttachmentPreview || loadingAttachment || attachmentError) && (
          <div style={{ marginTop: 12, padding: 10, background: 'var(--bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 9, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Attachment Preview
              </span>
              {attachmentSuccess && (
                <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--emerald-600)' }}>
                  {attachmentSuccess}
                </span>
              )}
            </div>

            {loadingAttachment && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0' }}>
                <i className="fas fa-spinner fa-spin"></i> Loading attachment data...
              </div>
            )}

            {attachmentError && (
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--red-600)', background: 'var(--red-50)', padding: '6px 10px', borderRadius: 'var(--radius-sm)' }}>
                {attachmentError}
              </div>
            )}

            {!loadingAttachment && (form.fileData || existingAttachmentPreview) && (
              <div style={{ borderRadius: 'var(--radius-sm)', overflow: 'hidden', border: '1px solid var(--border-color)', marginTop: 4 }}>
                {(form.fileData || existingAttachmentPreview).includes('application/pdf') ? (
                  <div style={{ padding: 12, textAlign: 'center', background: '#fff' }}>
                    <i className="fas fa-file-pdf" style={{ fontSize: 32, color: 'var(--red-500)' }}></i>
                    <div style={{ fontSize: 11, marginTop: 4, fontWeight: 600 }}>
                      {form.fileName || editData?.fileName || 'PDF Document'}
                    </div>
                  </div>
                ) : (
                  <img
                    src={form.fileData || existingAttachmentPreview}
                    alt="Attachment receipt"
                    style={{ width: '100%', maxHeight: 160, objectFit: 'cover' }}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {/* Date + Amount + Attach */}
        <div className="lending-amount-row">
          <div className="compact-input-block entry-compact-block date-input-block">
            <label htmlFor="lending-date-input">Date</label>
            <input
              id="lending-date-input"
              type="date"
              aria-label="Lending date"
              value={form.date}
              onChange={(e) => set('date', e.target.value)}
              required
            />
          </div>
          <div className="compact-input-block entry-compact-block amount-input-block">
            <label htmlFor="lending-amount-input">Amount</label>
            <div className="amount-row">
              <span className="currency-sym">₹</span>
              <input
                id="lending-amount-input"
                aria-label="Lending amount"
                type="number"
                step="0.01"
                className="amount-input"
                placeholder="0"
                value={form.amount}
                onChange={(e) => set('amount', e.target.value)}
                required
              />
            </div>
          </div>
          <label className={`attach-btn entry-attach-btn${form.fileData ? ' has-file' : ''}`} title="Attach an image or PDF">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21 11-8.5 8.5a6 6 0 0 1-8.5-8.5L13 2a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.5-8.5" /></svg>
            <span className="attach-label">{form.fileData ? fileLabel : 'File'}</span>
            <input type="file" aria-label="Attach lending receipt" accept="image/*,application/pdf" onChange={handleFile} />
            {form.fileData && <button type="button" className="attach-remove" aria-label="Remove lending receipt" onClick={event => {event.preventDefault(); clearFile()}}>×</button>}
          </label>
        </div>

        {/* Person */}
        <MultiSelectCombobox 
          label="Person name"
          placeholder="Choose or type a name"
          value={form.person}
          onChange={changePerson}
          allowMulti={false}
          suggestions={Array.from(new Set([
            'Father', 'Mother', 'Brother', 'Sister', 'Friend', 'Colleague', 'Spouse', 'Relative',
            ...(suggestions?.persons || [])
          ]))}
        />

        {form.person.trim() && <div className="lending-contact-heading"><span>{hasSavedContact ? 'Contact saved' : 'Contact details (optional)'}</span>{hasSavedContact && <button type="button" className="details-text-action" aria-expanded={editingContact} onClick={() => setEditingContact(!editingContact)}>{editingContact ? 'Done' : 'Edit contact'}</button>}</div>}
        {showContactFields && <div className="lending-contact-fields">
          <div className="float-group" style={{ flex: '0 0 42%' }} title="WhatsApp number for sending payment reminders">
            <input
              type="tel"
              aria-label="Mobile number"
              className="float-input"
              placeholder=" "
              value={form.mobileNo}
              onChange={(e) => { setContactDirty(true); set('mobileNo', e.target.value) }}
            />
            <label className="float-label">
              <i className="fab fa-whatsapp" style={{ color: '#25D366', fontSize: 12 }} /> Mobile
            </label>
          </div>
          <div className="float-group" style={{ flex: 1 }} title="Email address for digital receipt or notifications">
            <input
              type="email"
              aria-label="Contact email"
              className="float-input"
              placeholder=" "
              value={form.email}
              onChange={(e) => { setContactDirty(true); set('email', e.target.value) }}
            />
            <label className="float-label">
              <i className="fas fa-envelope" style={{ color: '#3b82f6', fontSize: 11 }} /> Email
            </label>
          </div>
        </div>}

        {/* Remarks */}
        <MultiSelectCombobox label="Remarks" placeholder="Write or reuse a remark" value={form.remarks} onChange={value => set('remarks', value)} suggestions={remarkSuggestions} allowMulti={false} />

        <button
          type="submit"
          className="btn-primary emerald"
          disabled={loading}
          style={{
            background: 'var(--accent-600)',
            boxShadow: '0 2px 8px rgba(40, 99, 72, 0.2)',
            fontWeight: 650,
            fontSize: 14,
            padding: '12px 18px',
            borderRadius: 10,
            letterSpacing: '0',
          }}
        >
          {loading ? (
            isSubmitting ? (
              <><i className="fas fa-circle-notch fa-spin" style={{ marginRight: 6 }} /> {editData ? 'Updating...' : 'Saving...'}</>
            ) : (
              <><i className="fas fa-circle-notch fa-spin" style={{ marginRight: 6 }} /> Loading...</>
            )
          ) : (
            editData ? 'Update Record' : 'Save Record'
          )}
        </button>
      </form>
    </div>
  )
}
