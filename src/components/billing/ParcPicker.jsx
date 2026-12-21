import { useState } from 'react'
import { X, HeartPulse, Check } from 'lucide-react'

/**
 * Parc du client, à citer dans une ligne de devis ou de facture.
 *
 * Une formation, un contrôle, un remplacement de consommables se facturent
 * « sur le DAE Zoll AED Plus N° X… » : plutôt que de recopier le modèle et le
 * numéro de série depuis la fiche client, on coche les appareils concernés et
 * leur référence s'ajoute à la désignation ou à la description de la ligne.
 *
 * Props :
 *  sites    - sites du client, avec leurs `deas` ({ model, serialNumber, location })
 *  siteId   - site du document : ses appareils sont proposés en premier, cochés
 *  onInsert - (target: 'label' | 'description', deas[]) => void
 *  onClose  - () => void
 */
export default function ParcPicker({ sites = [], siteId, onInsert, onClose }) {
  const withDeas = sites
    .filter(s => (s.deas || []).length)
    .sort((a, b) => (String(a._id) === String(siteId) ? -1 : String(b._id) === String(siteId) ? 1 : 0))
  const multiSite = withDeas.length > 1

  const [picked, setPicked] = useState(() => {
    // Un seul appareil, ou ceux du site du document : c'est d'eux qu'on parle.
    const all = withDeas.flatMap(s => s.deas)
    const own = withDeas.find(s => String(s._id) === String(siteId))?.deas || []
    return new Set((all.length === 1 ? all : own).map(d => String(d._id)))
  })

  const toggle = id => setPicked(cur => {
    const next = new Set(cur)
    next.has(id) ? next.delete(id) : next.add(id)
    return next
  })

  const chosen = withDeas.flatMap(s => s.deas
    .filter(d => picked.has(String(d._id)))
    .map(d => ({ ...d, siteName: s.name, multiSite })))

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title"><HeartPulse size={16} /> Parc du client</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">
          {withDeas.length === 0 ? (
            <p className="cd-empty-hint">Aucun défibrillateur enregistré pour ce client.</p>
          ) : (
            <div className="bl-parc-list">
              {withDeas.map(s => (
                <div key={s._id} className="bl-parc-site">
                  {multiSite && <div className="bl-parc-site-name">{s.name}</div>}
                  {s.deas.map(d => {
                    const on = picked.has(String(d._id))
                    return (
                      <button key={d._id} type="button"
                        className={`bl-parc-dea${on ? ' bl-parc-dea--on' : ''}`}
                        onClick={() => toggle(String(d._id))}>
                        <span className="bl-parc-check">{on && <Check size={12} />}</span>
                        <span className="bl-parc-model">{d.model}</span>
                        {d.serialNumber
                          ? <span className="inst-sn-chip">{d.serialNumber}</span>
                          : <span className="cell-muted">sans n° de série</span>}
                        {d.location && <span className="cell-muted">{d.location}</span>}
                        {d.status === 'a_installer' && <span className="cell-muted">(à installer)</span>}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
          <p className="form-hint">
            Ex. : « Formation » devient « Formation — {chosen[0] ? deaRef(chosen[0]) : 'Zoll AED Plus N° 234323'} ».
          </p>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Annuler</button>
          <button type="button" className="btn btn--ghost" disabled={!chosen.length}
            onClick={() => onInsert('description', chosen)}>
            Ajouter à la description
          </button>
          <button type="button" className="btn btn--primary" disabled={!chosen.length}
            onClick={() => onInsert('label', chosen)}>
            Ajouter à la désignation
          </button>
        </div>
      </div>
    </div>
  )
}

/** « Zoll AED Plus N° 234323 » — la référence d'un appareil dans une ligne. */
export function deaRef(d) {
  return [d.model, d.serialNumber && `N° ${d.serialNumber}`].filter(Boolean).join(' ')
}

/**
 * Texte de la ligne une fois les appareils cités.
 * Désignation : à la suite du libellé (« Formation — Zoll AED Plus N° … »).
 * Description : un appareil par ligne, avec son site et son emplacement.
 */
export function withParc(target, current, deas) {
  if (target === 'label') {
    const refs = deas.map(deaRef).join(', ')
    const base = String(current || '').trim()
    return base ? `${base} — ${refs}` : `Défibrillateur ${refs}`
  }
  const rows = deas.map(d => '- ' + [
    `DAE ${deaRef(d)}`,
    d.multiSite && d.siteName,
    d.location,
  ].filter(Boolean).join(' · '))
  const base = String(current || '').replace(/\s+$/, '')
  return [base, ...rows].filter(Boolean).join('\n')
}
