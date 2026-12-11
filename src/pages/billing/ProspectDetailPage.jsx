import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  ArrowLeft, Sparkles, FileSignature, UserCheck, Trash2, MapPin, Hash, Mail, Phone, Pencil,
  UserPlus, Users, TrendingUp,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { billingRights, canAccess } from '../../lib/access'
import { getBillingClient, listDocuments, convertProspect, deleteProspect, formatApiError } from '../../api/billing'
import { formatAmount, formatDate } from '../../lib/money'
import { useLoadingBar } from '../../hooks/useLoadingBar'
import ClientSalesTab from '../../components/billing/ClientSalesTab'
import ClientBillingModal from '../../components/billing/ClientBillingModal'
import { QuickContact } from '../../components/billing/ReminderModal'
import { ConfirmModal } from './SalesDocumentPage'
import './billing.css'

const formatAddress = (a = {}) => [a.street, [a.city, a.governorate].filter(Boolean).join(', ')].filter(Boolean).join(', ')

/** Où en est le prospect : ses devis, par issue. */
function pipeline(docs) {
  const quotes = docs.filter(d => d.kind === 'quote' && !['draft', 'replaced'].includes(d.status))
  const sum = list => list.reduce((s, d) => s + (d.totals?.totalTTC || 0), 0)
  const by = st => quotes.filter(d => st.includes(d.status))
  return {
    sent: quotes.length,
    proposed: sum(quotes),
    open: by(['sent']),
    won: by(['accepted', 'invoiced']),
    lost: by(['refused']),
    drafts: docs.filter(d => d.status === 'draft').length,
    last: docs[0]?.issueDate || docs[0]?.createdAt,
    blocking: docs.filter(d => ['invoice', 'creditNote', 'deliveryNote'].includes(d.kind) && d.status !== 'draft').length,
    total: docs.length,
  }
}

/**
 * Fiche d'un prospect : pas une fiche client. Ses coordonnées, ses contacts,
 * ses devis, et ce qu'on en fait : le transformer en client, ou l'effacer.
 */
export default function ProspectDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = billingRights(user)
  const canOpenClients = canAccess(user, 'clients')

  const [ctx, setCtx]       = useState(null)
  const [docs, setDocs]     = useState([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal]   = useState(null)   // 'convert' | 'delete' | 'billing'
  const [adding, setAdding] = useState(false)
  useLoadingBar(loading)

  const load = useCallback(async () => {
    try {
      const [c, list] = await Promise.all([
        getBillingClient(id),
        listDocuments({ client: id, limit: 200, sort: 'date', dir: 'desc' }),
      ])
      // Déjà passé client : sa place est sur la fiche client.
      if (!c.client.prospect) {
        navigate(canOpenClients ? `/clients/${id}?tab=ventes` : '/prospects', { replace: true })
        return
      }
      setCtx(c)
      setDocs(list.data || [])
    } catch (err) {
      toast.error(formatApiError(err))
      navigate('/prospects', { replace: true })
    } finally {
      setLoading(false)
    }
  }, [id, navigate, canOpenClients])

  useEffect(() => { load() }, [load])

  if (loading || !ctx) return <div className="page-content"><div className="table-loading"><span className="spinner" /></div></div>

  const p = ctx.client
  const b = p.billing || {}
  const st = pipeline(docs)
  const address = b.address || formatAddress(p.address)
  const contacts = [
    ...(p.contacts || []).map(c => ({ ...c, where: '' })),
    ...(ctx.sites || []).flatMap(s => (s.contacts || []).map(c => ({ ...c, where: s.name }))),
  ].filter(c => c.name || c.phone || c.email)
  const billingEmail = b.email && !contacts.some(c => c.email === b.email) ? b.email : ''

  async function convert() {
    try {
      await convertProspect(id)
      toast.success(`${p.name} est maintenant client.`)
      navigate(canOpenClients ? `/clients/${id}?tab=ventes` : '/prospects')
    } catch (err) {
      toast.error(formatApiError(err))
    }
  }
  async function remove() {
    try {
      await deleteProspect(id)
      toast.success('Prospect supprimé.')
      navigate('/prospects')
    } catch (err) {
      toast.error(formatApiError(err))
    }
  }

  return (
    <div className="page-content">
      <Link to="/prospects" className="bl-pr-back"><ArrowLeft size={14} /> Prospects</Link>

      {/* ── En-tête ── */}
      <div className="bl-pr-hero">
        <span className="bl-pr-avatar">{(p.name || '?').trim().charAt(0).toUpperCase()}</span>
        <div className="bl-pr-id">
          <h1>{p.name} <span className="bl-prospect"><Sparkles size={11} /> Prospect</span></h1>
          <small>
            {[p.address?.city, p.createdAt && `ajouté le ${formatDate(p.createdAt)}`].filter(Boolean).join(' · ')}
          </small>
        </div>
        {rights.canEdit && (
          <div className="bl-pr-actions">
            <button className="btn btn--ghost" onClick={() => navigate(`/facturation/nouveau?kind=quote&client=${id}`)}>
              <FileSignature size={14} /> Nouveau devis
            </button>
            <button className="btn btn--primary" onClick={() => setModal('convert')}>
              <UserCheck size={14} /> Transformer en client
            </button>
            <button className="bl-icon-btn bl-icon-btn--danger" onClick={() => setModal('delete')}
              disabled={st.blocking > 0}
              title={st.blocking ? 'A des factures ou bons de livraison : transformez-le plutôt en client' : 'Supprimer le prospect'}>
              <Trash2 size={16} />
            </button>
          </div>
        )}
      </div>

      {/* ── Où on en est ── */}
      <div className="bl-pr-stats">
        <div><span>Devis envoyés</span><strong>{st.sent}</strong>{st.drafts > 0 && <small>+ {st.drafts} brouillon{st.drafts > 1 ? 's' : ''}</small>}</div>
        <div><span>Montant proposé</span><strong>{formatAmount(st.proposed)} <small>DT</small></strong></div>
        <div className="bl-pr-stat--open"><span>En attente de réponse</span><strong>{st.open.length}</strong>
          {st.open.length > 0 && <small>{formatAmount(st.open.reduce((s, d) => s + (d.totals?.totalTTC || 0), 0))} DT</small>}</div>
        <div className="bl-pr-stat--won"><span>Acceptés</span><strong>{st.won.length}</strong>
          {st.lost.length > 0 && <small>{st.lost.length} refusé{st.lost.length > 1 ? 's' : ''}</small>}</div>
        <div><span>Dernier échange</span><strong className="bl-pr-stat-date">{st.last ? formatDate(st.last) : '—'}</strong></div>
      </div>
      {st.won.length > 0 && rights.canEdit && (
        <div className="bl-pr-hint">
          <TrendingUp size={15} />
          <span>{st.won.length > 1 ? `${st.won.length} devis acceptés` : 'Un devis accepté'} : c’est le moment de le <strong>transformer en client</strong>.</span>
          <button className="btn btn--primary btn--sm" onClick={() => setModal('convert')}><UserCheck size={13} /> Transformer</button>
        </div>
      )}

      <div className="bl-pr-grid">
        {/* ── Coordonnées et contacts ── */}
        <aside className="bl-pr-side">
          <section className="bl-panel-card">
            <div className="bl-pr-card-head">
              <span className="bl-panel-kicker">Coordonnées</span>
              {rights.canEdit && (
                <button type="button" className="bl-remind-add" onClick={() => setModal('billing')}><Pencil size={12} /> Modifier</button>
              )}
            </div>
            <ul className="bl-pr-facts">
              {b.legalName && b.legalName !== p.name && <li><Hash size={13} /> {b.legalName}</li>}
              <li><MapPin size={13} /> {address || <span className="muted">Adresse non renseignée</span>}</li>
              <li><Hash size={13} /> {b.taxId ? `MF ${b.taxId}` : <span className="muted">Matricule fiscal non renseigné</span>}</li>
              {billingEmail && <li><Mail size={13} /> <a href={`mailto:${billingEmail}`}>{billingEmail}</a></li>}
            </ul>
          </section>

          <section className="bl-panel-card">
            <div className="bl-pr-card-head">
              <span className="bl-panel-kicker"><Users size={11} /> Contacts</span>
              {rights.canEdit && !adding && (
                <button type="button" className="bl-remind-add" onClick={() => setAdding(true)}><UserPlus size={13} /> Ajouter</button>
              )}
            </div>
            {adding && (
              <QuickContact clientId={id} onCancel={() => setAdding(false)}
                onSaved={fresh => { setCtx(fresh); setAdding(false); toast.success('Contact ajouté.') }} />
            )}
            {contacts.length === 0 && !adding ? (
              <p className="bl-pr-empty">Aucun contact.</p>
            ) : (
              <ul className="bl-pr-contacts">
                {contacts.map((c, i) => (
                  <li key={i}>
                    <strong>{c.name || c.email || c.phone}</strong>
                    {(c.role || c.where) && <small>{[c.role, c.where].filter(Boolean).join(' · ')}</small>}
                    <div>
                      {c.phone && <a href={`tel:${c.phone.replace(/\s+/g, '')}`}><Phone size={12} /> {c.phone}</a>}
                      {c.email && <a href={`mailto:${c.email}`}><Mail size={12} /> {c.email}</a>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>

        {/* ── Devis et documents ── */}
        <section className="bl-panel-card bl-pr-docs">
          <span className="bl-panel-kicker"><FileSignature size={11} /> Devis et documents</span>
          <ClientSalesTab clientId={id} />
        </section>
      </div>

      {modal === 'billing' && (
        <ClientBillingModal client={p} onClose={() => setModal(null)}
          onSaved={() => { setModal(null); load() }} />
      )}
      {modal === 'convert' && (
        <ConfirmModal title="Transformer en client" confirmLabel="Transformer en client"
          body={`« ${p.name} » quitte les prospects et rejoint la liste des clients, avec ses ${st.total} document${st.total > 1 ? 's' : ''}. Vous pourrez ensuite lui ajouter ses sites, son matériel et ses contrats.`}
          onClose={() => setModal(null)} onConfirm={convert} />
      )}
      {modal === 'delete' && (
        <ConfirmModal title="Supprimer le prospect" confirmLabel="Supprimer" danger
          body={st.total
            ? `« ${p.name} » sera supprimé définitivement, avec ses ${st.total} devis et brouillons.`
            : `« ${p.name} » sera supprimé définitivement.`}
          onClose={() => setModal(null)} onConfirm={remove} />
      )}
    </div>
  )
}
