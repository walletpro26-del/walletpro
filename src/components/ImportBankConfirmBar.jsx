import { useState } from 'react'
import AppSelect from './AppSelect.jsx'
import { BANK_NAME_OPTIONS, assessBankImportConfirmation } from '../utils/bankStatementParsers.js'
import { formatGatewayBadge } from '../utils/importHistory.js'

const CUSTOM_VALUE = '__custom__'

export default function ImportBankConfirmBar({
  items = [],
  bankConfident = true,
  bankConfirmed = false,
  fileGateway = '',
  onApplyBank,
}) {
  const [customMode, setCustomMode] = useState(false)
  const [customName, setCustomName] = useState('')

  const info = assessBankImportConfirmation(items, { bankConfident, gateway: fileGateway })
  const needsAction = (info.unknownCount > 0 || !info.primaryBank || (!info.isMultiBank && !bankConfident)) && !bankConfirmed
  const scopeUnknownOnly = info.isMultiBank && info.unknownCount > 0

  const optionSet = [...new Set([...info.bankNames, ...BANK_NAME_OPTIONS])]
  const selectOptions = [
    ...optionSet.map((name) => ({ value: name, label: name })),
    { value: CUSTOM_VALUE, label: 'Other bank (type name)…' },
  ]

  const currentSelectValue = info.isMultiBank && info.unknownCount === 0
    ? ''
    : (info.unknownCount > 0 && !scopeUnknownOnly ? '' : (scopeUnknownOnly ? '' : info.primaryBank))

  const gatewaySummary = info.gateways
    .map((g) => `${formatGatewayBadge(g.name)} (${g.count})`)
    .join(', ')

  function handleSelect(val) {
    if (val === CUSTOM_VALUE) {
      setCustomMode(true)
      return
    }
    setCustomMode(false)
    if (val) onApplyBank?.(val, { onlyUnknown: scopeUnknownOnly })
  }

  function handleApplyCustom() {
    const clean = customName.trim()
    if (!clean) return
    onApplyBank?.(clean, { onlyUnknown: scopeUnknownOnly })
    setCustomMode(false)
    setCustomName('')
  }

  return (
    <div
      className={`import-bank-confirm${needsAction ? ' is-warn' : ' is-ok'}`}
      role="region"
      aria-label="Confirm bank and gateway"
    >
      <div className="import-bank-confirm-row">
        <div className="import-bank-confirm-copy">
          <strong>
            {info.unknownCount > 0
              ? `Confirm bank · ${info.unknownCount} ${info.unknownCount === 1 ? 'row' : 'rows'} missing bank`
              : needsAction
              ? 'Confirm bank before import'
              : info.isMultiBank
              ? `Banks detected: ${info.bankNames.join(', ')}`
              : `Bank: ${info.primaryBank}`}
          </strong>
          <span className="import-bank-confirm-gw">
            Gateway auto: {gatewaySummary || 'Direct Bank'}
          </span>
        </div>

        {!customMode ? (
          <AppSelect
            size="compact"
            ariaLabel={scopeUnknownOnly ? 'Assign bank to unknown rows' : 'Confirm statement bank'}
            placeholder={scopeUnknownOnly ? 'Assign unknown…' : 'Select bank…'}
            value={currentSelectValue}
            onChange={handleSelect}
            options={selectOptions}
            searchable
            align="end"
            minWidth={176}
          />
        ) : (
          <div className="import-bank-custom">
            <input
              type="text"
              placeholder="Enter bank name"
              aria-label="Custom bank name"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleApplyCustom()
                }
              }}
            />
            <button type="button" className="import-chip-btn is-primary" onClick={handleApplyCustom}>
              Apply
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
