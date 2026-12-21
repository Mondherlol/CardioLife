import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Receipt, AlertTriangle } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { billingRights } from '../../lib/access'
import { listDocuments, KIND_LABELS } from '../../api/billing'
import { formatAmount, formatDate } from '../../lib/money'
import { StatusBadge } from '../../pages/billing/BillingPage'
import '../../pages/billing/billing.css'

const FILTERS = [
  { id: 'all',        label: 'Tout' },
  { id: 'quote',      label: 'Devis' },
  { id: 'invoice',    label: 'Factures' },
  { id: 'creditNote', label: 'Avoirs' },
  { id: 'deliveryNote', label: 'Livraisons' },
]

/** Onglet « Factures & devis » d'une fiche client (ou d'un prospect). */
export default function ClientSalesTab({ clientId }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = billingRights(user)
  const [docs, setDocs]       = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')
  const [filter, setFilter]   = useState('all')

  useEffect(() => {
    let alive = true
    setLoading(true)
    listDocuments({ client: clientId, limit: 200, sort: 'date', dir: 'desc' })
      .then(res => { if (alive) setDocs(res.data || []) })
      .catch(err => { if (alive) setError(err.message || 'Chargement impossible.') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [clientId])

  const counts = useMemo(() => docs.reduce((c, d) => ({ ...c, [d.kind]: (c[d.kind] || 0) + 1 }), {}), [docs])
  const shown  = filter === 'all' ? docs : docs.filter(d => d.kind === filter)
  const billed = docs.filter(d => d.kind === 'invoice' && !['draft', 'cancelled'].includes(d.status))
    .reduce((s, d) => s + (d.totals?.totalTTC || 0), 0)
  const due = docs.filter(d => d.kind === 'invoice' && ['issued', 'partial'].includes(d.status))
    .reduce((s, d) => s + (d.balanceDue ?? d.totals?.totalTTC ?? 0), 0)

  const create = kind => navigate(`/facturation/nouveau?kind=${kind}&client=${clientId}`)

  return (
    <div className="bl-csales">
      <div className="bl-csales-bar">
        <div className="bl-csales-filters">
          {FILTERS.filter(f => f.id === 'all' || counts[f.id]).map(f => (
            <button key={f.id} type="button"
              className={`bl-csales-filter${filter === f.id ? ' bl-csales-filter--on' : ''}`}
              onClick={() => setFilter(f.id)}>
              {f.label}
              <span>{f.id === 'all' ? docs.length : counts[f.id]}</span>
            </button>
          ))}
        </div>
        {docs.length > 0 && (
          <div className="bl-csales-sum">
            <span>Facturé <strong>{formatAmount(billed)} DT</strong></span>
            {due > 0 && <span>Reste dû <strong className="bl-list-sum-due">{formatAmount(due)} DT</strong></span>}
          </div>
        )}
        {(rights.canEdit || rights.canEditInvoices) && (
          <div className="bl-csales-actions">
            {rights.canEdit && <button className="btn btn--ghost" onClick={() => create('quote')}><Plus size={14} /> Devis</button>}
            {rights.canEditInvoices && <button className="btn btn--primary" onClick={() => create('invoice')}><Plus size={14} /> Facture</button>}
          </div>
        )}
      </div>

      {loading ? (
        <div className="table-loading"><span className="spinner" /></div>
      ) : error ? (
        <div className="table-error"><AlertTriangle size={15} /> {error}</div>
      ) : shown.length === 0 ? (
        <div className="table-empty">
          <Receipt size={36} color="var(--gray-300)" />
          <p>Aucun devis ni facture pour ce client.</p>
          {rights.canEdit && (
            <button className="btn btn--primary" onClick={() => create('quote')}><Plus size={14} /> Créer un devis</button>
          )}
        </div>
      ) : (
        <div className="table-wrap bl-csales-table">
          <table className="table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Date</th>
                <th>Objet</th>
                <th style={{ textAlign: 'right' }}>Montant TTC</th>
                <th>Statut</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(d => (
                <tr key={d._id} className="mv-row--clickable" onClick={() => navigate(`/facturation/document/${d._id}`)}>
                  <td>
                    <span className="bl-csales-kind">{KIND_LABELS[d.kind]}</span>
                    <span className="cell-primary">{d.number || <span className="cell-muted">Brouillon</span>}</span>
                  </td>
                  <td className="cell-muted">{formatDate(d.issueDate)}</td>
                  <td className="cell-muted">{d.subject || '—'}</td>
                  <td className="bl-amount">
                    {d.kind === 'deliveryNote' && !d.showPrices ? <span className="cell-muted">—</span> : `${formatAmount(d.totals?.totalTTC)} DT`}
                    {d.status === 'partial' && d.balanceDue > 0 && (
                      <div className="bl-amount-rest">reste {formatAmount(d.balanceDue)}</div>
                    )}
                  </td>
                  <td><StatusBadge doc={d} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
