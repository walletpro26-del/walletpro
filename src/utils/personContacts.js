export const personContactKey = person => String(person || '').trim().replace(/\s+/g, ' ').toLowerCase()
const trimStr = value => String(value ?? '').trim()
const timestamp = value => value?.toDate ? value.toDate().getTime() : (new Date(value).getTime() || 0)

export function splitExpenseRecipients(value) {
  const names = String(value || '').split('|||').map(name => name.trim()).filter(Boolean)
  return names.length ? names : ['Self']
}

export function formatContactSummary(contact = {}) {
  const mobileNo = trimStr(contact?.mobileNo || contact?.phone)
  const email = trimStr(contact?.email)
  return [mobileNo, email].filter(Boolean).join(' · ')
}

export function formatPersonWithContact(person, contact = {}) {
  const cleanName = trimStr(person)
  const summary = formatContactSummary(contact)
  if (!cleanName) return summary
  return summary ? `${cleanName} · ${summary}` : cleanName
}

function computeContactDirectory(records = []) {
  const map = Object.create(null)
  const edited = new Map()
  if (!Array.isArray(records)) return { map, edited }
  const chronological = [...records].sort((a, b) => timestamp(a?.dateObj || a?.date) - timestamp(b?.dateObj || b?.date))
  for (const record of chronological) {
    const key = personContactKey(record?.person)
    if (!key) continue
    if (!map[key]) map[key] = { mobileNo: '', email: '' }
    const mobile = trimStr(record?.mobileNo || record?.phone)
    const email = trimStr(record?.email)
    if (mobile) map[key].mobileNo = mobile
    if (email) map[key].email = email
    if (record?.contactEdited) {
      const previous = edited.get(key)
      if (!previous || timestamp(record.contactUpdatedAt || record.dateObj || record.date) >= timestamp(previous.contactUpdatedAt || previous.dateObj || previous.date)) {
        edited.set(key, record)
      }
    }
  }
  // A correction to an older transaction is still the newest contact edit.
  // Explicitly cleared fields stay empty instead of reviving stale contacts.
  for (const [key, record] of edited) {
    map[key] = {
      mobileNo: trimStr(record?.mobileNo || record?.phone),
      email: trimStr(record?.email),
    }
  }
  return { map, edited }
}

export function buildPersonContactMap(records = []) {
  return computeContactDirectory(records).map
}

export function resolvePersonContact(recordOrPerson, personContactMap = {}) {
  if (!recordOrPerson) return { mobileNo: '', email: '', fromDirectory: false }
  if (typeof recordOrPerson === 'string') {
    const saved = personContactMap?.[personContactKey(recordOrPerson)] || {}
    return {
      mobileNo: trimStr(saved.mobileNo || saved.phone),
      email: trimStr(saved.email),
      fromDirectory: Boolean(trimStr(saved.mobileNo || saved.phone) || trimStr(saved.email)),
    }
  }
  const key = personContactKey(recordOrPerson.person)
  const saved = (key && personContactMap?.[key]) || {}
  const ownMobile = trimStr(recordOrPerson.mobileNo || recordOrPerson.phone)
  const ownEmail = trimStr(recordOrPerson.email)
  if (recordOrPerson.contactEdited) {
    return { mobileNo: ownMobile, email: ownEmail, fromDirectory: false }
  }
  const savedMobile = trimStr(saved.mobileNo || saved.phone)
  const savedEmail = trimStr(saved.email)
  const mobileNo = ownMobile || savedMobile
  const email = ownEmail || savedEmail
  return {
    mobileNo,
    email,
    fromDirectory: (!ownMobile && Boolean(savedMobile)) || (!ownEmail && Boolean(savedEmail)),
  }
}

export function applyContactToRecords(records = [], person = '', contact = {}, {
  mode = 'overwrite',
  contactUpdatedAt = '',
} = {}) {
  const targetKey = personContactKey(person)
  if (!targetKey || !Array.isArray(records)) return { updated: records, changedCount: 0 }
  const nextMobile = trimStr(contact?.mobileNo || contact?.phone)
  const nextEmail = trimStr(contact?.email)
  let changedCount = 0

  const updated = records.map((record) => {
    if (personContactKey(record?.person) !== targetKey) return record
    const curMobile = trimStr(record?.mobileNo || record?.phone)
    const curEmail = trimStr(record?.email)
    const resolvedMobile = mode === 'overwrite' ? nextMobile : (curMobile || nextMobile)
    const resolvedEmail = mode === 'overwrite' ? nextEmail : (curEmail || nextEmail)
    const needsContactUpdate = resolvedMobile !== curMobile || resolvedEmail !== curEmail
    const needsEditMeta = mode === 'overwrite' && (!record.contactEdited || (contactUpdatedAt && record.contactUpdatedAt !== contactUpdatedAt))
    if (!needsContactUpdate && !needsEditMeta) return record
    changedCount += 1
    return {
      ...record,
      mobileNo: resolvedMobile,
      email: resolvedEmail,
      ...(mode === 'overwrite' ? {
        contactEdited: true,
        contactUpdatedAt: contactUpdatedAt || record.contactUpdatedAt || new Date().toISOString(),
      } : {}),
    }
  })

  return { updated, changedCount }
}

export function buildContactSyncPlan(records = []) {
  const { map: contactMap, edited } = computeContactDirectory(records)
  const peopleMap = new Map()
  const updates = []

  for (const record of Array.isArray(records) ? records : []) {
    const cleanName = trimStr(record?.person)
    const key = personContactKey(cleanName)
    if (!key) continue
    const saved = contactMap[key] || { mobileNo: '', email: '' }
    const isEditedKey = edited.has(key)
    const curMobile = trimStr(record?.mobileNo || record?.phone)
    const curEmail = trimStr(record?.email)
    const nextMobile = isEditedKey ? saved.mobileNo : (curMobile || saved.mobileNo)
    const nextEmail = isEditedKey ? saved.email : (curEmail || saved.email)
    const needsSync = Boolean(record?.id) && (nextMobile !== curMobile || nextEmail !== curEmail)

    if (!peopleMap.has(key)) {
      peopleMap.set(key, {
        key,
        person: cleanName,
        mobileNo: saved.mobileNo,
        email: saved.email,
        hasContact: Boolean(saved.mobileNo || saved.email),
        totalRecords: 0,
        missingRecords: 0,
      })
    }
    const bucket = peopleMap.get(key)
    bucket.totalRecords += 1
    if (needsSync) {
      bucket.missingRecords += 1
      const editedRecord = edited.get(key)
      updates.push({
        id: record.id,
        parentDocId: record.parentDocId || null,
        person: record.person || cleanName,
        mobileNo: nextMobile,
        email: nextEmail,
        contactEdited: isEditedKey ? true : Boolean(record.contactEdited),
        contactUpdatedAt: isEditedKey
          ? (editedRecord?.contactUpdatedAt || record.contactUpdatedAt || '')
          : (record.contactUpdatedAt || ''),
      })
    }
  }

  const people = [...peopleMap.values()].sort((a, b) => {
    if (a.hasContact !== b.hasContact) return a.hasContact ? -1 : 1
    return a.person.localeCompare(b.person)
  })
  const peopleWithContacts = people.filter((p) => p.hasContact).length
  const peopleWithoutContacts = people.length - peopleWithContacts

  return {
    contactMap,
    updates,
    people,
    peopleWithContacts,
    peopleWithoutContacts,
    totalPeople: people.length,
    totalRecords: Array.isArray(records) ? records.length : 0,
  }
}

export function getLendingRemarkSuggestions(records = [], person = '', type = '') {
  const groups = new Map()
  for (const record of records) {
    const text = String(record.remarks || record.details || '').trim()
    if (!text) continue
    const key = text.toLowerCase()
    const samePerson = !!personContactKey(person) && personContactKey(record.person) === personContactKey(person)
    const sameType = personContactKey(record.type || record.lendType) === personContactKey(type)
    const priority = (samePerson ? 2 : 0) + (sameType ? 1 : 0)
    const date = timestamp(record.date)
    const item = groups.get(key)
    if (!item) groups.set(key, {text, priority, date, count:1})
    else { item.count++; item.priority = Math.max(item.priority, priority); if (date > item.date) {item.date = date; item.text = text} }
  }
  return [...groups.values()].sort((a,b) => b.priority - a.priority || b.count - a.count || b.date - a.date).slice(0, 20).map(item => item.text)
}
