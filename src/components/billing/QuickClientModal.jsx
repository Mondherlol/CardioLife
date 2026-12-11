import { useState } from 'react'
import { X, AlertTriangle, Building2, MapPin } from 'lucide-react'
import { toast } from 'react-toastify'
import { quickCreateClient, quickCreateSite, formatApiError } from '../../api/billing'

const EMPTY_ADDR = { street: '', city: '' }
const EMPTY_PERSON = { name: '', phone: '', email: '' }

/**
 * Création rapide depuis un devis ou une facture, sans quitter la page.
 *
 *  - `clientId` absent : nouveau client (souvent un prospect), avec un site
 *    d'intervention facultatif. `onSaved({ client, sites })`.
 *  - `clientId` présent : nouveau site pour ce client. `onSaved(site)`.
 *
 * Mêmes informations que la création normale : nom, adresse, contact ; le
 * matricule fiscal en plus, puisqu'il figure sur le document.
 *
 * `deferred` : rien n'est enregistré ici. `onSaved({ pending })` rend la fiche
 * préparée ; l'éditeur la crée avec le brouillon, et rien ne reste si on part.
 */
export default function QuickClientModal({ clientId, clientName, initialName = '', prospect, deferred = false, onClose, onSaved }) {
  const siteOnly = !!clientId
  // `prospect` donné : le type est déjà choisi, la case est masquée.
  const fixedType = typeof prospect === 'boolean'

  const [client, setClient] = useState({
    name: initialName, address: { ...EMPTY_ADDR }, contact: { ...EMPTY_PERSON }, taxId: '', prospect: fixedType ? prospect : true,
  })
  const [withSite, setWithSite] = useState(siteOnly)
  const [site, setSite] = useState({ name: '', address: { ...EMPTY_ADDR }, contact: { ...EMPTY_PERSON, role: '' } })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  const setC = (k, v) => setClient(c => ({ ...c, [k]: v }))
  const setCSub = (k, f, v) => setClient(c => ({ ...c, [k]: { ...c[k], [f]: v } }))
  const setS = (k, v) => setSite(s => ({ ...s, [k]: v }))
  const setSSub = (k, f, v) => setSite(s => ({ ...s, [k]: { ...s[k], [f]: v } }))

  // Le site reprend l'adresse du client tant qu'on ne l'a pas saisie.
  const siteAddress = !siteOnly && !site.address.street && !site.address.city ? client.address : site.address

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      if (siteOnly) {
        const created = await quickCreateSite(clientId, { ...site, address: siteAddress })
        toast.success('Site ajouté.')
        onSaved(created)
      } else if (deferred) {
        if (!client.name.trim()) throw new Error('Le nom est requis.')
        const email = client.contact.email.trim()
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Adresse email invalide.')
        onSaved({
          pending: {
            ...client,
            name: client.name.trim(),
            site: withSite && site.name.trim() ? { ...site, address: siteAddress } : undefined,
          },
        })
      } else {
        const created = await quickCreateClient({
          ...client,
          site: withSite && site.name.trim() ? { ...site, address: siteAddress } : undefined,
        })
        toast.success(client.prospect ? 'Prospect créé.' : 'Client créé.')
        onSaved(created)
      }
    } catch (err) {
      setError(formatApiError(err))
      setSaving(false)
    }
  }

  const siteFields = (
    <>
      <div className="bl-field">
        <label>Nom du site *</label>
        <input className="bl-input" value={site.name} onChange={e => setS('name', e.target.value)}
          placeholder="Ex : Siège, Agence Sfax, Bâtiment B" autoFocus={siteOnly} required={siteOnly} />
      </div>
      <div className="bl-grid-2">
        <div className="bl-field">
          <label>Adresse</label>
          <input className="bl-input" value={siteAddress.street} onChange={e => setS('address', { ...siteAddress, street: e.target.value })}
            placeholder="12 Av. Habib Bourguiba" />
        </div>
        <div className="bl-field">
          <label>Ville</label>
          <input className="bl-input" value={siteAddress.city} onChange={e => setS('address', { ...siteAddress, city: e.target.value })}
            placeholder="Tunis" />
        </div>
      </div>
      <div className="bl-grid-2">
        <div className="bl-field">
          <label>Responsable du site</label>
          <input className="bl-input" value={site.contact.name} onChange={e => setSSub('contact', 'name', e.target.value)}
            placeholder="Prénom Nom" />
        </div>
        <div className="bl-field">
          <label>Téléphone</label>
          <input className="bl-input" value={site.contact.phone} onChange={e => setSSub('contact', 'phone', e.target.value)}
            placeholder="+216 xx xxx xxx" />
        </div>
      </div>
    </>
  )

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title">{siteOnly ? `Nouveau site — ${clientName}` : client.prospect ? 'Nouveau prospect' : 'Nouveau client'}</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          {siteOnly ? siteFields : (
            <>
              <div className="form-section-title" style={{ marginTop: 0 }}><Building2 size={13} /> {client.prospect ? 'Prospect' : 'Client'}</div>
              <div className="bl-grid-2">
                <div className="bl-field">
                  <label>Nom *</label>
                  <input className="bl-input" value={client.name} onChange={e => setC('name', e.target.value)}
                    placeholder="Ex : Hôtel X" autoFocus required />
                </div>
                <div className="bl-field">
                  <label>Matricule fiscal</label>
                  <input className="bl-input" value={client.taxId} onChange={e => setC('taxId', e.target.value)}
                    placeholder="1234567/A/M/000" />
                </div>
              </div>
              <div className="bl-grid-2">
                <div className="bl-field">
                  <label>Adresse</label>
                  <input className="bl-input" value={client.address.street} onChange={e => setCSub('address', 'street', e.target.value)}
                    placeholder="12 Av. Habib Bourguiba" />
                </div>
                <div className="bl-field">
                  <label>Ville</label>
                  <input className="bl-input" value={client.address.city} onChange={e => setCSub('address', 'city', e.target.value)}
                    placeholder="Tunis" />
                </div>
              </div>
              <div className="bl-grid-2" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                <div className="bl-field">
                  <label>Contact</label>
                  <input className="bl-input" value={client.contact.name} onChange={e => setCSub('contact', 'name', e.target.value)}
                    placeholder="Prénom Nom" />
                </div>
                <div className="bl-field">
                  <label>Téléphone</label>
                  <input className="bl-input" value={client.contact.phone} onChange={e => setCSub('contact', 'phone', e.target.value)}
                    placeholder="+216 xx xxx xxx" />
                </div>
                <div className="bl-field">
                  <label>Email</label>
                  <input className="bl-input" type="email" value={client.contact.email}
                    onChange={e => setCSub('contact', 'email', e.target.value)} placeholder="contact@entreprise.tn" />
                </div>
              </div>
              {!fixedType && (
                <label className="bl-check" style={{ marginBottom: 14 }}>
                  <input type="checkbox" checked={client.prospect} onChange={e => setC('prospect', e.target.checked)} />
                  Prospect (pas encore client)
                </label>
              )}

              <label className="bl-check" style={{ marginBottom: withSite ? 12 : 0 }}>
                <input type="checkbox" checked={withSite} onChange={e => setWithSite(e.target.checked)} />
                <MapPin size={13} /> Ajouter un site d'intervention
              </label>
              {withSite && siteFields}
            </>
          )}

          {error && <div className="login-error" style={{ marginTop: 10 }}><AlertTriangle size={13} /> {error}</div>}
          <div className="modal-footer">
            <button type="button" className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? <span className="login-btn-spinner" /> : siteOnly ? 'Ajouter le site' : deferred ? 'Utiliser' : 'Créer et utiliser'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
