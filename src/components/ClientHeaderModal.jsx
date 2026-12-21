import { useRef, useState } from 'react'
import { X, AlertTriangle, Upload, Trash2, ImagePlus } from 'lucide-react'
import { toast } from 'react-toastify'
import { updateClient, uploadClientLogo, deleteClientLogo, clientLogoUrl } from '../api/clients'

function formatApiError(err) {
  if (err.errors?.length) return err.errors.map(e => e.msg).join(' · ')
  return err.message || 'Une erreur est survenue.'
}

function initials(name) {
  if (!name) return '?'
  return name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2)
}

const MAX_SIZE = 5 * 1024 * 1024

/**
 * Édition de l'identité du client : nom et image.
 *
 * L'image part immédiatement (elle a sa propre route), le nom est enregistré à
 * la validation du formulaire. Le contrat se gère depuis le bandeau de la fiche.
 *
 * Props :
 *  client  - client à modifier
 *  onClose - () => void
 *  onSaved - (client) => void — appelé à chaque changement enregistré
 */
export default function ClientHeaderModal({ client, onClose, onSaved }) {
  const fileRef = useRef(null)

  const [name,     setName]     = useState(client.name || '')
  /* Coordonnées de facturation : les mêmes que celles du devis / de la
     facture (`client.billing`) — modifiées ici, elles y sont reprises, et
     inversement. Vide = la valeur de la fiche (nom, adresse) s'imprime. */
  const b0 = client.billing || {}
  const [billing, setBillingState] = useState({
    legalName:    b0.legalName || '',
    taxId:        b0.taxId || '',
    address:      b0.address || '',
    email:        b0.email || '',
    vatExempt:    !!b0.vatExempt,
    exemptionRef: b0.exemptionRef || '',
    paymentDays:  b0.paymentDays ?? '',
  })
  const setBilling = (k, v) => setBillingState(f => ({ ...f, [k]: v }))
  const [logo,     setLogo]     = useState(client.logo || null)
  const [preview,  setPreview]  = useState(null)   // aperçu local pendant l'envoi
  const [uploading, setUploading] = useState(false)
  const [loading,  setLoading]  = useState(false)
  const [error,    setError]    = useState('')

  async function pickLogo(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    if (!file.type.startsWith('image/')) { setError('Le fichier doit être une image.'); return }
    if (file.size > MAX_SIZE)            { setError('Image trop lourde (5 Mo maximum).'); return }

    setError('')
    setPreview(URL.createObjectURL(file))
    setUploading(true)
    try {
      const updated = await uploadClientLogo(client._id, file)
      setLogo(updated.logo)
      onSaved(updated)
      toast.success('Image mise à jour.')
    } catch (err) {
      setError(formatApiError(err))
      setPreview(null)
    } finally {
      setUploading(false)
    }
  }

  async function removeLogo() {
    setError('')
    setUploading(true)
    try {
      const updated = await deleteClientLogo(client._id)
      setLogo(null)
      setPreview(null)
      onSaved(updated)
    } catch (err) {
      setError(formatApiError(err))
    } finally {
      setUploading(false)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      // Le statut contractuel n'est plus un réglage : il découle des contrats du
      // client, et se pilote depuis le bandeau de sa fiche.
      const days = String(billing.paymentDays).trim()
      if (days && !(Number(days) >= 0 && Number(days) <= 365)) {
        setError('Délai de paiement invalide (0 à 365 jours).')
        return
      }
      const updated = await updateClient(client._id, {
        name: name.trim(),
        billing: {
          legalName:    billing.legalName.trim(),
          taxId:        billing.taxId.trim(),
          address:      billing.address.trim(),
          email:        billing.email.trim(),
          vatExempt:    billing.vatExempt,
          exemptionRef: billing.vatExempt ? billing.exemptionRef.trim() : '',
          paymentDays:  days ? Math.round(Number(days)) : null,
        },
      })
      toast.success('Client mis à jour.')
      onSaved(updated)
      onClose()
    } catch (err) {
      setError(formatApiError(err))
    } finally {
      setLoading(false)
    }
  }

  const imageSrc = preview || (logo ? clientLogoUrl(logo) : null)

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title">Modifier le client</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body">

          {/* ── Image ── */}
          <div className="logo-edit">
            <div className={`logo-edit-preview${uploading ? ' logo-edit-preview--busy' : ''}`}>
              {imageSrc
                ? <img src={imageSrc} alt="" />
                : <span className="logo-edit-initials">{initials(name)}</span>}
              {uploading && <span className="logo-edit-spinner"><span className="spinner" /></span>}
            </div>

            <div className="logo-edit-actions">
              <button type="button" className="btn btn--ghost btn--sm"
                onClick={() => fileRef.current?.click()} disabled={uploading}>
                {logo ? <><Upload size={13} /> Remplacer</> : <><ImagePlus size={13} /> Ajouter une image</>}
              </button>
              {logo && (
                <button type="button" className="btn btn--ghost btn--sm logo-edit-remove"
                  onClick={removeLogo} disabled={uploading}>
                  <Trash2 size={13} /> Retirer
                </button>
              )}
              <p className="form-hint">JPG, PNG ou SVG · 5 Mo maximum</p>
            </div>

            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickLogo} />
          </div>

          {/* ── Nom ── */}
          <div className="form-group">
            <label className="form-label">Nom du client *</label>
            <input
              className="form-input form-input--plain"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ex : Clinique du Lac"
              autoFocus
              required
            />
          </div>

          {/* ── Facturation : les infos reprises sur les devis et factures ── */}
          <div className="form-section-title" style={{ margin: '14px 0 8px', fontWeight: 600, fontSize: 13 }}>
            Facturation
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Matricule fiscal</label>
              <input className="form-input form-input--plain" value={billing.taxId}
                onChange={e => setBilling('taxId', e.target.value)} placeholder="1234567/A/M/000" />
            </div>
            <div className="form-group">
              <label className="form-label">Raison sociale</label>
              <input className="form-input form-input--plain" value={billing.legalName}
                onChange={e => setBilling('legalName', e.target.value)}
                placeholder={name.trim() || 'Si différente du nom'} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">Adresse de facturation</label>
            <textarea className="form-input form-input--plain form-textarea" rows={2} value={billing.address}
              onChange={e => setBilling('address', e.target.value)}
              placeholder="Vide : l'adresse de la fiche client" />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Email de facturation</label>
              <input className="form-input form-input--plain" type="email" value={billing.email}
                onChange={e => setBilling('email', e.target.value)} placeholder="compta@client.tn" />
            </div>
            <div className="form-group">
              <label className="form-label">Délai de paiement (jours)</label>
              <input className="form-input form-input--plain" type="number" min={0} max={365}
                value={billing.paymentDays} onChange={e => setBilling('paymentDays', e.target.value)}
                placeholder="Par défaut" />
            </div>
          </div>
          <label className="form-check" style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '2px 0 8px' }}>
            <input type="checkbox" checked={billing.vatExempt}
              onChange={e => setBilling('vatExempt', e.target.checked)} />
            Client exonéré de TVA
          </label>
          {billing.vatExempt && (
            <div className="form-group">
              <label className="form-label">N° d'attestation d'exonération</label>
              <input className="form-input form-input--plain" value={billing.exemptionRef}
                onChange={e => setBilling('exemptionRef', e.target.value)} />
            </div>
          )}

          {error && <div className="login-error"><AlertTriangle size={13} /> {error}</div>}

          <div className="modal-footer">
            <button type="button" className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={loading || !name.trim()}>
              {loading ? <span className="login-btn-spinner" /> : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
