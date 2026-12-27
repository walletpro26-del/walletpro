import { useState, useEffect, useMemo, useRef } from 'react'
import { compressImage, getAttachment, getBase64ByteSize } from '../api/attachments'
import { getPersonContactMap } from '../utils/commUtils'
import MultiSelectCombobox from './MultiSelectCombobox'
import EntryForm from './EntryForm'
import EntrySelect from './EntrySelect'
import { normalizePersonName } from '../api/entityNormalizer'
import { normalizeLendingType } from '../api/lending'
import {
  buildContactSyncPlan,
  formatContactSummary,
  getLendingRemarkSuggestions,
  personContactKey,
  resolvePersonContact,
} from '../utils/personContacts'

const NORM_TO_FORM_TYPE = {
  LEND: 'Lend',
  BORROW: 'Borrow',
  THEY_RETURN: 'They Return',
  I_RETURN: 'I Return',
  FORGIVE: 'Forgive',
}

export default function LendingForm({ suggestions, allLending = [], onSave, onSyncContacts, loading, editData, onCancelEdit, defaultType = 'Lend' }) {
  const today = new Date().toISOString().split('T')[0]
  const [transactionType, setTransactionType] = useState(() => {
    if (editData?.type || editData?.label) {
      return NORM_TO_FORM_TYPE[normalizeLendingType(editData.type || editData.label)] || defaultType
    }
    return defaultType
  })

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
  const [showContactsDir, setShowContactsDir] = useState(false)
  const [syncingContacts, setSyncingContacts] = useState(false)
  const rowTrayRef = useRef(null)
  const personSuggestions = useMemo(() => Array.from(new Set([
    'Father', 'Mother', 'Brother', 'Sister', 'Friend', 'Colleague', 'Spouse', 'Relative',
    ...(suggestions?.persons || [])
  ])), [suggestions?.persons])
  const contactSyncPlan = useMemo(() => buildContactSyncPlan(allLending), [allLending])
  const personContacts = contactSyncPlan.contactMap
  const getPersonOptionMeta = useMemo(() => {
    return (name) => formatContactSummary(personContacts[personContactKey(name)])
  }, [personContacts])
  const normalizedPersonKey = personContactKey(normalizePersonName(form.person || ''))
  const savedContact = personContacts[normalizedPersonKey]
  const resolvedContact = useMemo(() => {
    if (contactDirty) return { mobileNo: form.mobileNo.trim(), email: form.email.trim(), fromDirectory: false }
    return resolvePersonContact({
      person: normalizePersonName(form.person || ''),
      mobileNo: form.mobileNo,
      email: form.email,
      contactEdited: Boolean(editData?.contactEdited && personContactKey(editData?.person) === normalizedPersonKey),
    }, personContacts)
  }, [contactDirty, form.person, form.mobileNo, form.email, editData, normalizedPersonKey, personContacts])
  const contactSummary = formatContactSummary(resolvedContact)
  const hasSavedContact = Boolean(resolvedContact.mobileNo || resolvedContact.email)
  const showContactFields = Boolean(form.person.trim()) && (!hasSavedContact || editingContact)
  const remarkSuggestions = useMemo(() => getLendingRemarkSuggestions(allLending, form.person, transactionType), [allLending, form.person, transactionType])

  function changePerson(person) {
    if (person === form.person) return
    const contact = personContacts[personContactKey(normalizePersonName(person))]
    setForm(previous => ({ ...previous, person, mobileNo: contact?.mobileNo || '', email: contact?.email || '' }))
    setEditingContact(false)
    setContactDirty(false)
  }

  useEffect(() => {
    if (editingContact || contactDirty || !savedContact) return
    if (editData?.contactEdited && personContactKey(editData?.person) === normalizedPersonKey) return
    setForm(previous => {
      const nextMobile = previous.mobileNo || savedContact.mobileNo || ''
      const nextEmail = previous.email || savedContact.email || ''
      if (nextMobile === previous.mobileNo && nextEmail === previous.email) return previous
      return { ...previous, mobileNo: nextMobile, email: nextEmail }
    })
  }, [savedContact, editingContact, contactDirty, editData, normalizedPersonKey])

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
    const cleanPerson = normalizePersonName(form.person)
    const cleanMobile = (contactDirty ? form.mobileNo : (form.mobileNo || resolvedContact.mobileNo || '')).trim()
    const cleanEmail = (contactDirty ? form.email : (form.email || resolvedContact.email || '')).trim()
    onSave({
      ...form,
      person: cleanPerson,
      mobileNo: cleanMobile,
      email: cleanEmail,
      contactChanged: contactDirty,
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

  async function handleManualSyncContacts() {
    if (!onSyncContacts || syncingContacts) return
    setSyncingContacts(true)
    try {
      await onSyncContacts()
    } finally {
      setSyncingContacts(false)
    }
  }

  return (
    <div className="lending-entry">
      {editData && onCancelEdit && (
        <div className="edit-banner">
          <span><i className="fas fa-edit"></i> Editing Record</span>
          <button className="btn-outline" onClick={onCancelEdit} style={{ padding: '4px 12px', fontSize: 11 }}>Cancel</button>
        </div>
      )}

      <EntryForm onSubmit={handleSubmit} submitLabel={editData ? 'Update Record' : 'Save Record'}
        loading={loading} isSubmitting={isSubmitting} editing={Boolean(editData)}>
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

        <div className="entry-field-row">
          <EntrySelect label="Transaction type" value={transactionType} onChange={setTransactionType}>
            <option value="Lend">I lent</option>
            <option value="Borrow">I borrowed</option>
            <option value="They Return">They repaid</option>
            <option value="I Return">I repaid</option>
            <option value="Forgive">Forgive loan</option>
          </EntrySelect>
          <MultiSelectCombobox
            label="Person name"
            placeholder="Type name, phone or email"
            value={form.person}
            onChange={changePerson}
            allowMulti={false}
            inlineContainer={rowTrayRef}
            suggestions={personSuggestions}
            getOptionMeta={getPersonOptionMeta}
          />
        </div>
        <div ref={rowTrayRef} className="entry-inline-tray" />

        {form.person.trim() && (
          <div className="lending-contact-heading">
            <span className="lending-contact-summary">
              {hasSavedContact
                ? `${form.person.trim()} · ${contactSummary}`
                : 'Add mobile & email (auto-saved for future entries)'}
            </span>
            {hasSavedContact && (
              <button
                type="button"
                className="details-text-action"
                aria-expanded={editingContact}
                onClick={() => setEditingContact(!editingContact)}
              >
                {editingContact ? 'Done' : 'Edit contact'}
              </button>
            )}
          </div>
        )}
        {showContactFields && (
          <div className="entry-field-row">
            <label className="entry-field entry-float-field">
              <input type="tel" className="entry-control" placeholder="e.g. 98765 43210" value={form.mobileNo}
                onChange={event => { setContactDirty(true); set('mobileNo', event.target.value) }} />
              <span className="entry-float-label">Mobile number</span>
            </label>
            <label className="entry-field entry-float-field">
              <input type="email" className="entry-control" placeholder="name@example.com" value={form.email}
                onChange={event => { setContactDirty(true); set('email', event.target.value) }} />
              <span className="entry-float-label">Email</span>
            </label>
          </div>
        )}

        {/* Remarks */}
        <MultiSelectCombobox label="Remarks" placeholder="Write or reuse a remark" value={form.remarks} onChange={value => set('remarks', value)} suggestions={remarkSuggestions} allowMulti={false} />

        {contactSyncPlan.totalPeople > 0 && !editData && (
          <div className="lending-contacts-dir-wrap">
            <div className="lending-contacts-dir-bar">
              <button
                type="button"
                className="details-text-action"
                aria-expanded={showContactsDir}
                onClick={() => setShowContactsDir((prev) => !prev)}
              >
                {showContactsDir ? 'Hide contacts' : `Contacts mapped: ${contactSyncPlan.peopleWithContacts}/${contactSyncPlan.totalPeople}`}
              </button>
              {contactSyncPlan.updates.length > 0 && onSyncContacts && (
                <button
                  type="button"
                  className="lending-sync-contacts-btn"
                  disabled={syncingContacts}
                  onClick={handleManualSyncContacts}
                >
                  {syncingContacts ? 'Mapping…' : `Map ${contactSyncPlan.updates.length} records`}
                </button>
              )}
            </div>
            {showContactsDir && (
              <div className="lending-contacts-dir-list custom-scrollbar" role="list" aria-label="Saved person contacts">
                {contactSyncPlan.people.map((entry) => {
                  const summary = formatContactSummary(entry)
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      role="listitem"
                      className={`lending-contacts-dir-row${entry.hasContact ? ' has-contact' : ''}`}
                      onClick={() => {
                        changePerson(entry.person)
                        setEditingContact(true)
                        setShowContactsDir(false)
                      }}
                    >
                      <span className="lending-contacts-dir-copy">
                        <strong>{entry.person}</strong>
                        <span>{summary || 'No mobile or email yet'}</span>
                      </span>
                      <span className="lending-contacts-dir-badge">
                        {entry.missingRecords > 0
                          ? `${entry.missingRecords} unmapped`
                          : entry.hasContact
                          ? `${entry.totalRecords} mapped`
                          : 'Add'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

      </EntryForm>
    </div>
  )
}
