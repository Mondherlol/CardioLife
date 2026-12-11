import { useState } from 'react'
import { X, PackageCheck, AlertTriangle, Package, PackageX } from 'lucide-react'
import { deliverDocument, formatApiError } from '../../api/billing'
import { toDateInput } from '../../lib/money'
import SerialPicker from './SerialPicker'

/**
 * « Marquer livré » : date, nom de qui a réceptionné, et sortie du stock.
 * Les n° de série se complètent ici si le bon a été préparé sans eux.
 */
export default function DeliverModal({ doc, onClose, onDone }) {
  const items = (doc.lines || []).filter(l => l.type === 'item')
  const stocked = items.filter(l => l.product)
  const [date, setDate]   = useState(toDateInput(new Date()))
  const [receivedBy, setReceivedBy] = useState('')
  const [stock, setStock] = useState(stocked.length > 0)
  const [serials, setSerials] = useState(() => Object.fromEntries(items.map(l => [l._id, l.serials || []])))
  const [busy, setBusy]   = useState(false)
  const [error, setError] = useState('')

  const others = id => Object.entries(serials).filter(([k]) => k !== id).flatMap(([, v]) => v)

  async function go() {
    setBusy(true)
    setError('')
    try {
      onDone(await deliverDocument(doc._id, { date, receivedBy: receivedBy.trim(), stock, serials }))
    } catch (err) {
      setError(formatApiError(err))
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal bl-deliver">
        <div className="modal-header">
          <h2 className="modal-title"><PackageCheck size={18} /> Marquer livré — {doc.number}</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">
          <div className="bl-grid-2">
            <div className="bl-field">
              <label>Date de livraison</label>
              <input type="date" className="bl-input" value={date} max={toDateInput(new Date())}
                onChange={e => setDate(e.target.value)} />
            </div>
            <div className="bl-field">
              <label>Réceptionné par</label>
              <input className="bl-input" value={receivedBy} maxLength={120} autoFocus
                placeholder="Nom de la personne qui a signé" onChange={e => setReceivedBy(e.target.value)} />
            </div>
          </div>

          <label className={`bl-deliver-stock${stock ? ' bl-deliver-stock--on' : ''}`}
            title={stocked.length ? '' : 'Aucune ligne n’est liée à un produit du stock.'}>
            <input type="checkbox" checked={stock} disabled={!stocked.length} onChange={e => setStock(e.target.checked)} />
            <span>
              <strong>Sortir les articles du stock</strong>
              <small>
                {stocked.length
                  ? 'Les exemplaires passent « Vendu » au nom du client ; sans n° de série, les plus anciens partent d’abord.'
                  : 'Aucune ligne n’est liée à un produit du stock.'}
              </small>
            </span>
          </label>

          <ul className="bl-deliver-lines">
            {items.map(l => (
              <li key={l._id}>
                <div className="bl-deliver-line">
                  {l.product ? <Package size={14} /> : <PackageX size={14} className="muted" />}
                  <span className="bl-deliver-label">{l.label}</span>
                  <strong>× {String(l.quantity).replace('.', ',')}</strong>
                  {!l.product && <small>hors stock</small>}
                </div>
                {(l.product || serials[l._id]?.length > 0) && (
                  <SerialPicker
                    product={l.product}
                    client={doc.client?._id || doc.client}
                    value={serials[l._id] || []}
                    max={Number.isInteger(l.quantity) ? l.quantity : undefined}
                    taken={others(l._id)}
                    onChange={v => setSerials(s => ({ ...s, [l._id]: v }))} />
                )}
              </li>
            ))}
          </ul>

          {error && <div className="login-error" style={{ marginTop: 10 }}><AlertTriangle size={13} /> {error}</div>}
          <div className="modal-footer">
            <button className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button className="btn btn--primary" onClick={go} disabled={busy}>
              {busy ? <span className="login-btn-spinner" /> : <><PackageCheck size={14} /> {stock ? 'Livré — sortir du stock' : 'Marquer livré'}</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
