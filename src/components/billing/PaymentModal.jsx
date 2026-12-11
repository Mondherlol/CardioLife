import { useState } from 'react'
import { X, AlertTriangle, Plus, Landmark, FileCheck, Banknote, FileText, CreditCard, MoreHorizontal } from 'lucide-react'
import { addPayment, PAYMENT_METHODS, formatApiError } from '../../api/billing'
import { formatAmount, millimesToInput, toMillimes, toDateInput } from '../../lib/money'

const METHOD_ICONS = {
  virement: Landmark, cheque: FileCheck, especes: Banknote, traite: FileText, carte: CreditCard, autre: MoreHorizontal,
}

/**
 * Enregistre un règlement sur une facture. Le montant est pré-rempli avec le
 * reste à payer, et des raccourcis le remettent en un clic. La retenue à la
 * source, quand le client en opère une, solde la facture au même titre que
 * l'argent reçu.
 */
export default function PaymentModal({ invoice, onClose, onSaved }) {
  const balance = invoice.balanceDue ?? invoice.totals?.totalTTC ?? 0
  const [form, setForm] = useState({
    date: toDateInput(new Date()),
    amount: millimesToInput(balance),
    withholding: '',
    method: 'virement',
    reference: '',
    bank: '',
    notes: '',
  })
  const [showWithholding, setShowWithholding] = useState(false)
  const [showNote, setShowNote] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const withholding = showWithholding ? toMillimes(form.withholding) : 0
  const total = toMillimes(form.amount) + withholding
  const rest  = balance - total
  const needsRef  = ['cheque', 'traite', 'virement'].includes(form.method)
  const needsBank = ['cheque', 'traite'].includes(form.method)

  // Raccourcis : le montant reçu, retenue déduite.
  const quick = [
    { label: 'Tout', value: balance - withholding },
    { label: 'Moitié', value: Math.round(balance / 2) },
  ].filter(q => q.value > 0)
  const pick = v => set('amount', millimesToInput(v))

  // Retenue saisie : si le montant soldait la facture, il s'ajuste pour la solder encore.
  function setWithholding(v) {
    const w = toMillimes(v)
    setForm(f => ({
      ...f,
      withholding: v,
      amount: toMillimes(f.amount) + toMillimes(f.withholding) === balance && w <= balance
        ? millimesToInput(balance - w)
        : f.amount,
    }))
  }

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const updated = await addPayment(invoice._id, {
        ...form,
        amount: toMillimes(form.amount),
        withholding,
        notes: showNote ? form.notes : '',
      })
      onSaved(updated)
    } catch (err) {
      setError(formatApiError(err))
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal modal--sm bl-paym">
        <div className="modal-header">
          <h2 className="modal-title">Règlement · {invoice.number}</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          {/* Montant : grand, avec les raccourcis juste dessous */}
          <div className="bl-paym-amount">
            <input inputMode="decimal" value={form.amount} autoFocus onFocus={e => e.target.select()}
              onChange={e => set('amount', e.target.value)} aria-label="Montant reçu" />
            <span>DT</span>
          </div>
          <div className="bl-paym-quick">
            {quick.map(q => (
              <button key={q.label} type="button"
                className={toMillimes(form.amount) === q.value ? 'on' : ''}
                onClick={() => pick(q.value)}>
                {q.label} · {formatAmount(q.value)}
              </button>
            ))}
          </div>
          <div className="bl-paym-due">
            Reste à payer : <strong>{formatAmount(balance)} DT</strong>
          </div>

          {/* Mode de règlement */}
          <div className="bl-paym-methods">
            {PAYMENT_METHODS.map(m => {
              const Icon = METHOD_ICONS[m.value] || MoreHorizontal
              return (
                <button key={m.value} type="button" className={form.method === m.value ? 'on' : ''}
                  onClick={() => set('method', m.value)}>
                  <Icon size={15} /> {m.label}
                </button>
              )
            })}
          </div>

          <div className="bl-paym-fields">
            <label className="bl-paym-field">
              <span>Date</span>
              <input type="date" className="bl-input" value={form.date} onChange={e => set('date', e.target.value)} />
            </label>
            {needsRef && (
              <label className="bl-paym-field">
                <span>{form.method === 'virement' ? 'Référence' : form.method === 'cheque' ? 'N° de chèque' : 'N° de traite'}</span>
                <input className="bl-input" value={form.reference} placeholder="Facultatif" onChange={e => set('reference', e.target.value)} />
              </label>
            )}
            {needsBank && (
              <label className="bl-paym-field">
                <span>Banque</span>
                <input className="bl-input" value={form.bank} onChange={e => set('bank', e.target.value)} placeholder="BIAT, STB…" />
              </label>
            )}
            {showWithholding && (
              <label className="bl-paym-field">
                <span>Retenue à la source</span>
                <input className="bl-input bl-input--num" inputMode="decimal" value={form.withholding} placeholder="0,000" autoFocus
                  onChange={e => setWithholding(e.target.value)} />
              </label>
            )}
            {showNote && (
              <label className="bl-paym-field bl-paym-field--wide">
                <span>Note</span>
                <input className="bl-input" value={form.notes} autoFocus onChange={e => set('notes', e.target.value)} />
              </label>
            )}
          </div>

          {(!showWithholding || !showNote) && (
            <div className="bl-paym-extras">
              {!showWithholding && (
                <button type="button" onClick={() => setShowWithholding(true)}><Plus size={13} /> Retenue à la source</button>
              )}
              {!showNote && <button type="button" onClick={() => setShowNote(true)}><Plus size={13} /> Note</button>}
            </div>
          )}

          <div className={`bl-pay-rest${rest < 0 ? ' bl-pay-rest--ko' : rest === 0 ? ' bl-pay-rest--ok' : ''}`}>
            {rest < 0
              ? `Le règlement dépasse le reste à payer de ${formatAmount(-rest)} DT.`
              : rest === 0
                ? 'La facture sera entièrement réglée.'
                : `Il restera ${formatAmount(rest)} DT à payer.`}
          </div>

          {error && <div className="login-error" style={{ marginTop: 10 }}><AlertTriangle size={13} /> {error}</div>}
          <div className="modal-footer">
            <button type="button" className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={saving || total <= 0 || rest < 0}>
              {saving ? <span className="login-btn-spinner" /> : 'Enregistrer le règlement'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
