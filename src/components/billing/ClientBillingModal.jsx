import { useState } from 'react'
import { X, AlertTriangle } from 'lucide-react'
import { toast } from 'react-toastify'
import { updateClientBilling, formatApiError } from '../../api/billing'

/**
 * Coordonnées de facturation d'un client : raison sociale, matricule fiscal,
 * adresse, exonération. Recopiées sur chaque document à sa finalisation.
 *
 * Les champs montrent la valeur réellement imprimée : celle de la facturation
 * si elle existe, sinon celle de la fiche client. Une valeur laissée identique
 * à la fiche n'est pas enregistrée à part : elle suit la fiche si elle change.
 */
const formatAddress = (a = {}) =>
  [a.street, [a.city, a.governorate].filter(Boolean).join(', ')].filter(Boolean).join('\n')

export default function ClientBillingModal({ client, onClose, onSaved }) {
  const b = client?.billing || {}
  // Ce que le document reprend quand la facturation ne précise rien.
  const fallback = {
    legalName: client?.name || '',
    address:   formatAddress(client?.address),
    email:     client?.contacts?.[0]?.email || '',
  }
  const [form, setForm] = useState({
    legalName:    b.legalName || fallback.legalName,
    taxId:        b.taxId || '',
    address:      b.address || fallback.address,
    email:        b.email || fallback.email,
    vatExempt:    !!b.vatExempt,
    exemptionRef: b.exemptionRef || '',
    paymentDays:  b.paymentDays ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [error,  setError]  = useState('')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      // Identique à la fiche client : rien d'enregistré à part.
      const own = k => (form[k].trim() === fallback[k].trim() ? '' : form[k])
      const saved = await updateClientBilling(client._id, {
        ...form, legalName: own('legalName'), address: own('address'), email: own('email'),
      })
      toast.success('Coordonnées de facturation enregistrées.')
      onSaved(saved)
    } catch (err) {
      setError(formatApiError(err))
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title">Facturation — {client?.name}</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          <div className="bl-grid-2">
            <div className="bl-field">
              <label>Raison sociale</label>
              <input className="bl-input" value={form.legalName} onChange={e => set('legalName', e.target.value)}
                placeholder="Nom imprimé sur les documents" autoFocus />
            </div>
            <div className="bl-field">
              <label>Matricule fiscal</label>
              <input className="bl-input" value={form.taxId} onChange={e => set('taxId', e.target.value)}
                placeholder="1234567/A/M/000" />
            </div>
          </div>
          <div className="bl-field">
            <label>Adresse de facturation</label>
            <textarea className="bl-input" rows={2} value={form.address} onChange={e => set('address', e.target.value)}
              placeholder="Adresse imprimée sur les documents" />
          </div>
          <div className="bl-grid-2">
            <div className="bl-field">
              <label>Email de facturation</label>
              <input className="bl-input" type="email" value={form.email} onChange={e => set('email', e.target.value)}
                placeholder="compta@client.tn" />
            </div>
            <div className="bl-field">
              <label>Délai de paiement (jours)</label>
              <input className="bl-input bl-input--num" type="number" min={0} max={365} value={form.paymentDays}
                onChange={e => set('paymentDays', e.target.value)} placeholder="Par défaut" />
            </div>
          </div>
          <label className="bl-check" style={{ margin: '4px 0 10px' }}>
            <input type="checkbox" checked={form.vatExempt} onChange={e => set('vatExempt', e.target.checked)} />
            Client exonéré de TVA
          </label>
          {form.vatExempt && (
            <div className="bl-field">
              <label>N° d'attestation d'exonération</label>
              <input className="bl-input" value={form.exemptionRef} onChange={e => set('exemptionRef', e.target.value)} />
            </div>
          )}

          {error && <div className="login-error"><AlertTriangle size={13} /> {error}</div>}
          <div className="modal-footer">
            <button type="button" className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? <span className="login-btn-spinner" /> : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
