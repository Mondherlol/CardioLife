import { useEffect, useState } from 'react'
import { Save, Plus, Trash2, Percent, Hash, FileText, Landmark, Mail } from 'lucide-react'
import { toast } from 'react-toastify'
import { getBillingSettings, updateBillingSettings, formatApiError } from '../../api/billing'
import { millimesToInput, toMillimes } from '../../lib/money'
import '../../pages/billing/billing.css'

/**
 * Réglages de la facturation : TVA, timbre, numérotation, textes imprimés.
 * Les coordonnées de la société (logo, adresse, MF) restent dans l'onglet
 * « Société » : elles servent aussi aux bons et rapports.
 */
export default function BillingSettingsPanel() {
  const [s, setS]           = useState(null)
  const [next, setNext]     = useState({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    getBillingSettings()
      .then(data => {
        setS({ ...data, stampDuty: millimesToInput(data.stampDuty) })
        setNext(data.nextNumbers)
      })
      .catch(err => toast.error(formatApiError(err)))
  }, [])

  if (!s) return <div className="table-loading"><span className="spinner" /></div>

  const set = (k, v) => setS(x => ({ ...x, [k]: v }))
  const setPrefix = (k, v) => setS(x => ({ ...x, prefixes: { ...x.prefixes, [k]: v.toUpperCase() } }))
  const setRate = (i, patch) => setS(x => ({ ...x, taxRates: x.taxRates.map((r, j) => (j === i ? { ...r, ...patch } : r)) }))

  async function save() {
    setSaving(true)
    try {
      // On n'envoie la reprise de numérotation que si elle avance réellement.
      const nextNumbers = Object.fromEntries(Object.entries(next)
        .filter(([k, v]) => Number(v) !== s.nextNumbers[k]).map(([k, v]) => [k, Number(v)]))
      const data = await updateBillingSettings({
        taxRates: s.taxRates.map(r => ({ rate: Number(String(r.rate).replace(',', '.')), label: r.label })),
        defaultTaxRate: Number(s.defaultTaxRate),
        stampDuty: toMillimes(s.stampDuty),
        stampOnQuotes: s.stampOnQuotes,
        prefixes: s.prefixes,
        numberPadding: Number(s.numberPadding),
        quoteValidityDays: Number(s.quoteValidityDays),
        paymentDays: Number(s.paymentDays),
        bankDetails: s.bankDetails,
        emailSignature: s.emailSignature,
        quoteTerms: s.quoteTerms,
        invoiceTerms: s.invoiceTerms,
        nextNumbers,
      })
      setS({ ...data, stampDuty: millimesToInput(data.stampDuty) })
      setNext(data.nextNumbers)
      toast.success('Réglages de facturation enregistrés.')
    } catch (err) {
      toast.error(formatApiError(err))
    } finally {
      setSaving(false)
    }
  }

  const example = kind => `${s.prefixes[kind] || '??'}${String(s.year).slice(-2)}-${String(next[kind] || 1).padStart(Number(s.numberPadding) || 4, '0')}`

  return (
    <div>
      <h2 className="sp-section-title">Facturation</h2>
      <p className="sp-section-desc">
        Taux de TVA, timbre fiscal, numérotation et textes imprimés sur les devis et factures.
        Ces réglages s'appliquent aux nouveaux documents ; un document finalisé ne change plus.
      </p>

      <div className="settings-group">
        <div className="settings-group-title"><Percent size={15} /> TVA et timbre</div>
        <div className="bl-grid-2">
          <div>
            <div className="bl-rates">
              {s.taxRates.map((r, i) => (
                <div key={i} className="bl-rate-row">
                  <input className="bl-input bl-input--num" value={r.rate} onChange={e => setRate(i, { rate: e.target.value })} />
                  <input className="bl-input" value={r.label} onChange={e => setRate(i, { label: e.target.value })} placeholder="Libellé" />
                  <button type="button" className="bl-icon-btn bl-icon-btn--danger" title="Retirer" disabled={s.taxRates.length < 2}
                    onClick={() => set('taxRates', s.taxRates.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                </div>
              ))}
            </div>
            <button type="button" className="add-field-btn" style={{ marginTop: 8 }}
              onClick={() => set('taxRates', [...s.taxRates, { rate: '', label: '' }])}>
              <Plus size={12} /> Ajouter un taux
            </button>
          </div>
          <div>
            <div className="bl-field">
              <label>Taux par défaut</label>
              <select className="bl-input" value={s.defaultTaxRate} onChange={e => set('defaultTaxRate', e.target.value)}>
                {s.taxRates.filter(r => r.rate !== '').map(r => <option key={r.rate} value={r.rate}>{r.rate} %</option>)}
              </select>
            </div>
            <div className="bl-field">
              <label>Timbre fiscal par facture (DT)</label>
              <input className="bl-input bl-input--num" value={s.stampDuty} onChange={e => set('stampDuty', e.target.value)} placeholder="0" />
            </div>
            <label className="bl-check">
              <input type="checkbox" checked={!!s.stampOnQuotes} onChange={e => set('stampOnQuotes', e.target.checked)} />
              Afficher le timbre sur les devis
            </label>
          </div>
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-title"><Hash size={15} /> Numérotation {s.year}</div>
        <div className="bl-grid-2" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          {[['invoice', 'Factures'], ['quote', 'Devis'], ['creditNote', 'Avoirs'], ['deliveryNote', 'Livraisons']].map(([k, l]) => (
            <div key={k} className="bl-field">
              <label>{l}</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="bl-input" style={{ width: 80 }} value={s.prefixes[k]} maxLength={6}
                  onChange={e => setPrefix(k, e.target.value)} title="Préfixe" />
                <input className="bl-input bl-input--num" type="number" min={s.nextNumbers[k]} value={next[k]}
                  onChange={e => setNext(n => ({ ...n, [k]: e.target.value }))} title="Prochain numéro" />
              </div>
              <span className="form-hint">Prochain : <strong>{example(k)}</strong></span>
            </div>
          ))}
        </div>
        <span className="form-hint">
          Pour reprendre une numérotation existante, indiquez le prochain numéro (dernier numéro papier + 1).
          On ne peut qu'avancer : un numéro déjà attribué ne se réutilise jamais.
        </span>
      </div>

      <div className="settings-group">
        <div className="settings-group-title"><FileText size={15} /> Délais et textes</div>
        <div className="bl-grid-2">
          <div className="bl-field">
            <label>Validité d'un devis (jours)</label>
            <input className="bl-input bl-input--num" type="number" min={1} value={s.quoteValidityDays}
              onChange={e => set('quoteValidityDays', e.target.value)} />
          </div>
          <div className="bl-field">
            <label>Délai de paiement par défaut (jours)</label>
            <input className="bl-input bl-input--num" type="number" min={0} value={s.paymentDays}
              onChange={e => set('paymentDays', e.target.value)} />
          </div>
        </div>
        <div className="bl-field">
          <label>Conditions des devis</label>
          <textarea className="bl-input" rows={2} value={s.quoteTerms || ''} onChange={e => set('quoteTerms', e.target.value)} />
        </div>
        <div className="bl-field">
          <label>Conditions des factures</label>
          <textarea className="bl-input" rows={2} value={s.invoiceTerms || ''} onChange={e => set('invoiceTerms', e.target.value)} />
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-title"><Landmark size={15} /> Coordonnées bancaires</div>
        <div className="bl-field">
          <label>Imprimées dans le bloc « Règlement »</label>
          <textarea className="bl-input" rows={2} value={s.bankDetails || ''} onChange={e => set('bankDetails', e.target.value)}
            placeholder="Banque — RIB" />
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-title"><Mail size={15} /> Signature des emails</div>
        <div className="bl-field">
          <label>Signé au nom de</label>
          <input className="bl-input" value={s.emailSignature ?? ''} maxLength={120}
            onChange={e => set('emailSignature', e.target.value)} placeholder="L’équipe commerciale" />
          <small style={{ fontSize: 12, marginTop: 4, display: 'block', color: 'var(--gray-500)' }}>
            Suivi du logo, du nom de la société et de ses coordonnées (Paramètres → identité de l’entreprise).
          </small>
        </div>
      </div>

      <button className="btn btn--primary" style={{ marginTop: 8 }} onClick={save} disabled={saving}>
        {saving ? <span className="spinner spinner--sm" /> : <Save size={14} />} Enregistrer
      </button>
    </div>
  )
}
