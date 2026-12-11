import { useState } from 'react'
import { X, AlertTriangle, Copy } from 'lucide-react'
import { toast } from 'react-toastify'
import { updateDocDefaults, formatApiError } from '../../api/billing'
import { numberToInput } from '../../lib/money'

/**
 * Modèle des nouveaux devis (ou factures) : valeurs reprises à chaque
 * création. Ne change pas le document en cours, seulement les prochains.
 * `current` : valeurs du document ouvert, pour « Reprendre ce document ».
 */
export default function DocDefaultsModal({ kind, settings, current, onClose, onSaved }) {
  const isQuote = kind === 'quote'
  const d = settings.docDefaults?.[kind] || {}
  const [v, setV] = useState({
    showValidity: isQuote ? d.showValidity !== false : true,
    validityDays: String(settings.quoteValidityDays ?? 30),
    paymentDays: String(settings.paymentDays ?? 30),
    globalDiscountPct: numberToInput(d.globalDiscountPct),
    notes: d.notes || '',
    terms: (isQuote ? settings.quoteTerms : settings.invoiceTerms) || '',
    internalNotes: d.internalNotes || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')
  const [bad, setBad]       = useState('')   // champ en erreur

  const set = (k, val) => { setV(x => ({ ...x, [k]: val })); if (bad === k) { setBad(''); setError('') } }

  function takeCurrent() {
    setV(x => ({
      ...x,
      showValidity: isQuote ? current.showValidity : x.showValidity,
      validityDays: isQuote && current.validityDays > 0 ? String(current.validityDays) : x.validityDays,
      paymentDays: !isQuote && current.paymentDays !== '' ? String(current.paymentDays) : x.paymentDays,
      globalDiscountPct: current.globalDiscountPct || '',
      notes: current.notes,
      terms: current.terms,
      internalNotes: current.internalNotes,
    }))
    setBad(''); setError('')
  }

  async function submit(e) {
    e.preventDefault()
    const num = s => Number(String(s).replace(',', '.'))
    const fail = (k, msg) => { setBad(k); setError(msg) }
    if (isQuote && v.showValidity) {
      const n = num(v.validityDays)
      if (!Number.isInteger(n) || n < 1 || n > 365) return fail('validityDays', 'La durée de validité doit être entre 1 et 365 jours.')
    }
    if (!isQuote) {
      const n = num(v.paymentDays)
      if (!Number.isInteger(n) || n < 0 || n > 365) return fail('paymentDays', 'Le délai de paiement doit être entre 0 et 365 jours.')
    }
    const p = v.globalDiscountPct === '' ? 0 : num(v.globalDiscountPct)
    if (!Number.isFinite(p) || p < 0 || p > 100) return fail('globalDiscountPct', 'La remise globale doit être entre 0 et 100 %.')

    setSaving(true)
    setError('')
    try {
      const body = {
        globalDiscountPct: p, notes: v.notes, terms: v.terms, internalNotes: v.internalNotes,
        ...(isQuote
          ? { showValidity: v.showValidity, ...(v.showValidity ? { validityDays: num(v.validityDays) } : {}) }
          : { paymentDays: num(v.paymentDays) }),
      }
      const s = await updateDocDefaults(kind, body)
      toast.success('Modèle enregistré : il s\'applique aux prochains documents.')
      onSaved(s)
    } catch (err) {
      setError(formatApiError(err))
      setSaving(false)
    }
  }

  const cls = k => `bl-input${bad === k ? ' bl-input--error' : ''}`
  const noun = isQuote ? 'devis' : 'factures'

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title">Modèle des {noun}</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          <div className="bl-defaults-intro">
            <span>Ces valeurs sont reprises à chaque {isQuote ? 'nouveau devis' : 'nouvelle facture'}.
              Un champ vide n'apparaît pas par défaut.</span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={takeCurrent}>
              <Copy size={12} /> Reprendre {isQuote ? 'ce devis' : 'cette facture'}
            </button>
          </div>

          {isQuote ? (
            <div className="bl-field">
              <div className="bl-label-row">
                <label>Date de validité</label>
                <label className="bl-switch" title="Afficher une date de validité">
                  <input type="checkbox" checked={v.showValidity} onChange={e => set('showValidity', e.target.checked)} />
                  <span />
                </label>
              </div>
              {v.showValidity ? (
                <div className="bl-inline" style={{ alignItems: 'center' }}>
                  <input className={`${cls('validityDays')} bl-input--num`} style={{ width: 90 }} inputMode="numeric"
                    value={v.validityDays} onChange={e => set('validityDays', e.target.value)} />
                  <span className="cell-muted">jours après la date du devis</span>
                </div>
              ) : <div className="bl-muted-box">Pas de date de validité</div>}
            </div>
          ) : (
            <div className="bl-field">
              <label>Délai de paiement</label>
              <div className="bl-inline" style={{ alignItems: 'center' }}>
                <input className={`${cls('paymentDays')} bl-input--num`} style={{ width: 90 }} inputMode="numeric"
                  value={v.paymentDays} onChange={e => set('paymentDays', e.target.value)} />
                <span className="cell-muted">jours (sauf délai propre au client)</span>
              </div>
            </div>
          )}

          <div className="bl-field">
            <label>Remise globale</label>
            <div className="bl-inline" style={{ alignItems: 'center' }}>
              <input className={`${cls('globalDiscountPct')} bl-input--num`} style={{ width: 90 }} inputMode="decimal"
                placeholder="0" value={v.globalDiscountPct} onChange={e => set('globalDiscountPct', e.target.value)} />
              <span className="cell-muted">%</span>
            </div>
          </div>

          <div className="bl-field">
            <label>Notes</label>
            <textarea className="bl-input" rows={2} value={v.notes} onChange={e => set('notes', e.target.value)}
              placeholder="Délai de livraison, garantie…" />
          </div>
          <div className="bl-field">
            <label>Conditions</label>
            <textarea className="bl-input" rows={3} value={v.terms} onChange={e => set('terms', e.target.value)} />
          </div>
          <div className="bl-field">
            <label>Note interne <small className="cell-muted">(jamais imprimée)</small></label>
            <textarea className="bl-input" rows={2} value={v.internalNotes} onChange={e => set('internalNotes', e.target.value)} />
          </div>

          {error && <div className="login-error" style={{ marginTop: 10 }}><AlertTriangle size={13} /> {error}</div>}
          <div className="modal-footer">
            <button type="button" className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? <span className="login-btn-spinner" /> : 'Enregistrer le modèle'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
