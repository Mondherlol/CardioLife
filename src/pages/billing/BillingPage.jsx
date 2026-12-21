import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  Receipt, FileText, FileMinus, Plus, Search, X, AlertTriangle,
  TrendingUp, Wallet, Clock, ArrowUp, ArrowDown, ArrowUpDown, Send, CheckCircle2, FilePen, BellRing,
  ExternalLink, Pencil, GitBranch, XCircle, Copy, Printer, Mail, Trash2, User, Lock, Hash, Truck, PackageCheck,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { billingRights } from '../../lib/access'
import {
  listDocuments, getBillingStats, LIST_PATHS, STATUS_META, statusLabel,
  setDocumentStatus, convertToInvoice, duplicateDocument, newQuoteVersion, deleteDocument, formatApiError,
} from '../../api/billing'
import ContextMenu from '../../components/ContextMenu'
import { formatAmount, formatDate } from '../../lib/money'
import { useLoadingBar } from '../../hooks/useLoadingBar'
import { useInfiniteList, useDebouncedValue } from '../../hooks/useInfiniteList'
import ListFooter from '../../components/ListFooter'
import ListFilters, {
  EMPTY_FILTERS, filtersToParams, activeCount, DateRangeInline,
} from '../../components/billing/ListFilters'
import './billing.css'

/* Onglets de l'entrée « Factures » : un avoir corrige toujours une facture. */
const INVOICE_TABS = [
  { kind: 'invoice',    label: 'Factures', icon: Receipt },
  { kind: 'creditNote', label: 'Avoirs',   icon: FileMinus },
]

const KIND_TITLES_SHORT = { quote: 'Devis', invoice: 'Facture', creditNote: 'Avoir', deliveryNote: 'BL' }

const NOUNS = {
  quote:      ['devis', 'devis'],
  invoice:    ['facture', 'factures'],
  creditNote: ['avoir', 'avoirs'],
  deliveryNote: ['bon de livraison', 'bons de livraison'],
}

const todayUTC = () => {
  const d = new Date()
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
}

export function StatusBadge({ doc }) {
  const overdue = doc.kind === 'invoice' && ['issued', 'partial'].includes(doc.status) && doc.dueDate
    && new Date(doc.dueDate).getTime() < todayUTC()
  if (overdue) return <span className="bl-status bl-status--late">En retard</span>
  const meta = STATUS_META[doc.status]
  return <span className={`bl-status ${meta?.cls || ''}`}>{statusLabel(doc.kind, doc.status)}</span>
}

/* Depuis combien de temps un devis envoyé attend sa réponse : la couleur
   passe du gris à l'orange (une semaine) puis au rouge (deux semaines). */
function waitingDays(doc) {
  const from = new Date(doc.finalizedAt || doc.issueDate)
  const start = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())
  return Math.max(0, Math.round((todayUTC() - start) / 86400000))
}

function agoLabel(n) {
  if (n === 0) return "aujourd'hui"
  if (n === 1) return 'hier'
  if (n < 7) return `il y a ${n} jours`
  if (n < 30) { const w = Math.floor(n / 7); return `il y a ${w} semaine${w > 1 ? 's' : ''}` }
  const m = Math.floor(n / 30)
  return `il y a ${m} mois`
}

/* Facture non soldée : temps avant l'échéance, ou retard. Gris, puis orange
   (échéance proche ou retard de moins d'une semaine), puis rouge. */
function DueAge({ doc }) {
  const due = new Date(doc.dueDate)
  const n = Math.round((Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()) - todayUTC()) / 86400000)
  const span = d => (d < 7 ? `${d} jour${d > 1 ? 's' : ''}` : d < 30 ? `${Math.floor(d / 7)} sem.` : `${Math.floor(d / 30)} mois`)
  const tone = n < -7 ? 'late' : n < 0 ? 'warn' : n <= 3 ? 'warn' : 'fresh'
  const text = n < 0 ? `en retard de ${span(-n)}` : n === 0 ? 'échéance aujourd’hui' : `échéance dans ${span(n)}`
  return (
    <span className={`bl-age bl-age--${tone}`} title={`Échéance le ${formatDate(doc.dueDate)}`}>
      <Clock size={11} /> {text}
    </span>
  )
}

function WaitingAge({ doc }) {  const n = waitingDays(doc)
  const tone = n >= 14 ? 'late' : n >= 7 ? 'warn' : 'fresh'
  return (
    <span className={`bl-age bl-age--${tone}`} title={`Envoyé le ${formatDate(doc.finalizedAt || doc.issueDate)}`}>
      <Clock size={11} /> {agoLabel(n)}
    </span>
  )
}
/**
 * Liste des devis (entrée « Devis » du menu) ou des factures et avoirs
 * (entrée « Factures »). `kind` vient de la route.
 */
function SortTh({ id, label, sort, onSort, first = 'desc', align, style }) {
  const on = sort.key === id
  const Icon = !on ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th style={{ ...style, textAlign: align }} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={`bl-th-sort${on ? ' bl-th-sort--on' : ''}${align === 'right' ? ' bl-th-sort--right' : ''}`}
        onClick={() => onSort(id, first)}>
        {label}<Icon size={12} />
      </button>
    </th>
  )
}

export default function BillingPage({ kind }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights   = billingRights(user)
  const isQuotes = kind === 'quote'
  const isDelivery = kind === 'deliveryNote'

  const [search,  setSearch]  = useState('')
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [sort,    setSort]    = useState({ key: '', dir: 'desc' })
  // Compteurs par statut et total de la sélection, renvoyés avec le premier lot.
  const [meta,    setMeta]    = useState(null)
  const [stats,   setStats]   = useState(null)
  const query = useDebouncedValue(search.trim(), 300)
  const wrapRef = useRef(null)

  useEffect(() => { setFilters(EMPTY_FILTERS); setSearch(''); setSort({ key: '', dir: 'desc' }) }, [kind])

  function onSort(key, first) {
    setSort(s => {
      if (s.key !== key) return { key, dir: first }
      if (s.dir === first) return { key, dir: first === 'asc' ? 'desc' : 'asc' }
      return { key: '', dir: 'desc' }   // troisième clic : ordre par défaut
    })
  }
  const nFilters   = activeCount(filters)
  const hasFilters = nFilters > 0 || !!query

  useEffect(() => {
    getBillingStats().then(setStats).catch(() => {})
  }, [])

  const fetchPage = useCallback(({ skip, limit }) => {
    const params = { kind, skip, limit, search: query, ...filtersToParams(filters) }
    if (sort.key) { params.sort = sort.key; params.dir = sort.dir }
    return listDocuments(params).then(res => {
      if (skip === 0) setMeta({ counts: res.counts || {}, sum: res.sum || { ttc: 0, due: 0 } })
      return res
    })
  }, [kind, query, filters, sort])

  const { items, total, loading, loadingMore, error, hasMore, retry, reload, sentinelRef } =
    useInfiniteList(fetchPage, [fetchPage], { pageSize: 30 })

  useLoadingBar(loading)
  useEffect(() => { if (error) toast.error(error) }, [error])
  useEffect(() => { if (wrapRef.current) wrapRef.current.scrollTop = 0 }, [fetchPage])

  const create = k => navigate(`/facturation/nouveau?kind=${k}`)

  /* ── Clic droit sur une ligne ── */
  const [menu, setMenu] = useState(null)   // { x, y, doc }
  const closeMenu = useCallback(() => setMenu(null), [])
  const openDoc = (d, action) => navigate(`/facturation/document/${d._id}${action ? `?action=${action}` : ''}`)
  const editDoc = d => navigate(`/facturation/document/${d._id}/modifier`)

  async function act(fn, success, after) {
    try {
      const res = await fn()
      if (success) toast.success(success)
      if (after) after(res)
      else { reload(); getBillingStats().then(setStats).catch(() => {}) }
    } catch (err) {
      toast.error(formatApiError(err))
    }
  }

  function menuItems(d) {
    // Droit du type de document : factures / avoirs, ou devis / BL.
    const can = rights.canEditKind(d.kind)
    const isQuote = d.kind === 'quote'
    const isInvoice = d.kind === 'invoice'
    const isBL = d.kind === 'deliveryNote'
    const open = isInvoice && ['issued', 'partial'].includes(d.status)
    const draft = d.status === 'draft'
    const revisable = isQuote && ['sent', 'accepted', 'refused'].includes(d.status)
    const items = [
      { key: 'open', label: 'Ouvrir', icon: FileText, onClick: () => openDoc(d) },
      { key: 'tab', label: 'Ouvrir dans un nouvel onglet', icon: ExternalLink,
        onClick: () => window.open(`/facturation/document/${d._id}`, '_blank') },
    ]
    const actions = [
      can && draft && { key: 'edit', label: 'Modifier', icon: Pencil, onClick: () => editDoc(d) },
      can && draft && { key: 'fin', label: 'Finaliser…', icon: Lock, onClick: () => openDoc(d, 'finalize') },
      can && revisable && { key: 'ver', label: 'Nouvelle version', icon: GitBranch,
        onClick: () => act(() => newQuoteVersion(d._id), null, editDoc) },
      can && isQuote && d.status === 'sent' && { key: 'acc', label: 'Marquer accepté', icon: CheckCircle2,
        onClick: () => act(() => setDocumentStatus(d._id, 'accepted'), 'Devis accepté.') },
      can && isQuote && d.status === 'sent' && { key: 'ref', label: 'Marquer refusé', icon: XCircle,
        onClick: () => act(() => setDocumentStatus(d._id, 'refused'), 'Devis refusé.') },
      rights.canEditInvoices && isQuote && ['sent', 'accepted'].includes(d.status) && { key: 'inv', label: 'Transformer en facture', icon: Receipt,
        onClick: () => act(() => convertToInvoice(d._id), 'Facture brouillon créée.', editDoc) },
      can && isBL && d.status === 'pending' && { key: 'deliver', label: 'Marquer livré…', icon: PackageCheck, onClick: () => openDoc(d, 'deliver') },
      rights.canEdit && ((isQuote && ['sent', 'accepted', 'invoiced'].includes(d.status)) || (isInvoice && ['issued', 'partial', 'paid'].includes(d.status)))
        && { key: 'bl', label: 'Créer un bon de livraison', icon: Truck, onClick: () => openDoc(d, 'delivery') },
      can && open && { key: 'pay', label: 'Enregistrer un règlement', icon: Wallet, onClick: () => openDoc(d, 'payment') },
      can && open && { key: 'rem', label: 'Relancer le client', icon: BellRing, onClick: () => openDoc(d, 'reminder') },
      can && !draft && (!isQuote || d.status === 'sent') && d.status !== 'cancelled' && { key: 'mail', label: 'Envoyer par email', icon: Mail,
        onClick: () => openDoc(d, 'email') },
    ].filter(Boolean)
    const tools = [
      { key: 'print', label: 'Imprimer / PDF', icon: Printer,
        onClick: () => window.open(`/facturation/document/${d._id}/imprimer`, '_blank') },
      can && { key: 'dup', label: 'Dupliquer', icon: Copy,
        onClick: () => act(() => duplicateDocument(d._id), 'Copie créée en brouillon.', editDoc) },
      d.number && { key: 'num', label: 'Copier le numéro', icon: Hash,
        onClick: () => navigator.clipboard?.writeText(d.number).then(() => toast.success(`${d.number} copié.`)) },
      d.client && { key: 'client', label: 'Voir le client', icon: User,
        onClick: () => navigate(`/clients/${d.client}?tab=ventes`) },
    ].filter(Boolean)
    const danger = [
      can && draft && !d.number && { key: 'del', label: 'Supprimer le brouillon', icon: Trash2, danger: true,
        onClick: () => window.confirm('Supprimer définitivement ce brouillon ?')
          && act(() => deleteDocument(d._id), 'Brouillon supprimé.') },
    ].filter(Boolean)
    return [items, actions, tools, danger]
      .filter(g => g.length)
      .flatMap((g, i) => (i ? [{ separator: true }, ...g] : g))
  }

  return (
    <div className="page-content page-content--table-scroll">
      <div className="page-header page-header--tight">
        <h1 className="page-title">
          {isQuotes
            ? <><FileText size={20} strokeWidth={1.8} /> Devis</>
            : isDelivery
              ? <><Truck size={20} strokeWidth={1.8} /> Bons de livraison</>
              : <><Receipt size={20} strokeWidth={1.8} /> Factures</>}
        </h1>
        {rights.canEditKind(isQuotes ? 'quote' : isDelivery ? 'deliveryNote' : 'invoice') && (
          <button className="btn btn--primary" onClick={() => create(isQuotes ? 'quote' : isDelivery ? 'deliveryNote' : 'invoice')}>
            <Plus size={15} /> {isQuotes ? 'Nouveau devis' : isDelivery ? 'Nouveau bon de livraison' : 'Nouvelle facture'}
          </button>
        )}
      </div>

      {stats && !isQuotes && !isDelivery && (
        <div className="bl-stats">
          <div className="bl-stat">
            <div className="bl-stat-label"><TrendingUp size={14} color="var(--orange-500)" /> CA HT du mois</div>
            <div className="bl-stat-value">{formatAmount(stats.revenueMonthHT)} <small>DT</small></div>
            <div className="bl-stat-sub">Année : {formatAmount(stats.revenueYearHT)} DT</div>
          </div>
          <div className="bl-stat">
            <div className="bl-stat-label"><Wallet size={14} color="var(--blue-600)" /> À encaisser</div>
            <div className="bl-stat-value">{formatAmount(stats.unpaid.amount)} <small>DT</small></div>
            <div className="bl-stat-sub">{stats.unpaid.count} facture{stats.unpaid.count > 1 ? 's' : ''} non soldée{stats.unpaid.count > 1 ? 's' : ''}</div>
          </div>
          <div className={`bl-stat${stats.overdue.count ? ' bl-stat--alert' : ''}`}>
            <div className="bl-stat-label"><Clock size={14} color="var(--red-600)" /> En retard</div>
            <div className="bl-stat-value">{formatAmount(stats.overdue.amount)} <small>DT</small></div>
            <div className="bl-stat-sub">{stats.overdue.count} facture{stats.overdue.count > 1 ? 's' : ''} échue{stats.overdue.count > 1 ? 's' : ''}</div>
          </div>
        </div>
      )}

      {stats?.quotes && isQuotes && (
        <div className="bl-stats bl-stats--4">
          {[
            { key: 'sent', icon: Send, color: 'var(--blue-600)', label: 'En attente',
              value: stats.quotes.sent.count, amount: stats.quotes.sent.amount,
              sub: stats.quotes.stale ? `dont ${stats.quotes.stale} depuis plus de 15 jours` : 'sans réponse du client',
              alert: stats.quotes.stale > 0 },
            { key: 'accepted', icon: CheckCircle2, color: 'var(--green-600)', label: 'Acceptés à facturer',
              value: stats.quotes.accepted.count, amount: stats.quotes.accepted.amount, sub: 'prêts à transformer' },
            { key: 'draft', icon: FilePen, color: 'var(--gray-500)', label: 'Brouillons',
              value: stats.quotes.draft.count, amount: stats.quotes.draft.amount, sub: 'pas encore envoyés' },
          ].map(c => {
            const on = filters.statuses.length === 1 && filters.statuses[0] === c.key
            return (
              <button key={c.key} type="button"
                className={`bl-stat bl-stat--click${on ? ' bl-stat--on' : ''}${c.alert ? ' bl-stat--warn' : ''}`}
                title={on ? 'Retirer le filtre' : `Afficher les devis : ${c.label.toLowerCase()}`}
                onClick={() => setFilters(f => ({ ...f, statuses: on ? [] : [c.key] }))}>
                <div className="bl-stat-label"><c.icon size={14} color={c.color} /> {c.label}</div>
                <div className="bl-stat-value">{c.value} <small>· {formatAmount(c.amount)} DT</small></div>
                <div className="bl-stat-sub">{c.sub}</div>
              </button>
            )
          })}
          <div className="bl-stat">
            <div className="bl-stat-label"><TrendingUp size={14} color="var(--orange-500)" /> Taux d’acceptation</div>
            <div className="bl-stat-value">{stats.quotes.acceptRate == null ? '—' : `${stats.quotes.acceptRate} %`}</div>
            <div className="bl-stat-sub">
              {stats.quotes.accepted.count + stats.quotes.invoiced.count} acceptés · {stats.quotes.refused.count} refusés
            </div>
          </div>
        </div>
      )}
      {!isQuotes && !isDelivery && (
        <div className="mt-tabs bl-list-tabs">
          {INVOICE_TABS.map(t => {
            const Icon = t.icon
            return (
              <button key={t.kind} type="button"
                className={`mt-tab${t.kind === kind ? ' mt-tab--active' : ''}`}
                onClick={() => navigate(LIST_PATHS[t.kind])}>
                <Icon size={14} /> {t.label}
              </button>
            )
          })}
        </div>
      )}

      <div className="table-toolbar bl-list-toolbar">
        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input className="search-input" placeholder="Rechercher par n°, client, objet…"
            value={search} onChange={e => setSearch(e.target.value)} />
          {search && <button className="search-clear" onClick={() => setSearch('')}><X size={13} /></button>}
        </div>
        <DateRangeInline value={filters.date} onChange={date => setFilters(f => ({ ...f, date }))} />
        <ListFilters kind={kind} filters={filters} onChange={setFilters} counts={meta?.counts} />
        {nFilters > 0 && (
          <button type="button" className="bl-filter-reset" onClick={() => setFilters(EMPTY_FILTERS)}>
            <X size={13} /> Effacer les filtres ({nFilters})
          </button>
        )}
        {meta && !loading && (
          <div className="bl-list-sum">
            <span>{total} {total > 1 ? NOUNS[kind][1] : NOUNS[kind][0]}</span>
            {!isDelivery && <span>Total TTC <strong>{formatAmount(meta.sum.ttc)} DT</strong></span>}
            {kind === 'invoice' && meta.sum.due > 0 && (
              <span>Reste dû <strong className="bl-list-sum-due">{formatAmount(meta.sum.due)} DT</strong></span>
            )}
          </div>
        )}
      </div>

      <div className="table-wrap" ref={wrapRef}>
        {error && !items.length && <div className="table-error"><AlertTriangle size={15} /> {error}</div>}
        {loading ? (
          <div className="table-loading"><span className="spinner" /></div>
        ) : items.length === 0 ? (
          <div className="table-empty">
            <Receipt size={36} color="var(--gray-300)" />
            <p>{hasFilters ? 'Aucun document pour ces critères.' : `Aucun ${NOUNS[kind][0]} pour l'instant.`}</p>
            {hasFilters && (
              <button className="btn btn--ghost" onClick={() => { setFilters(EMPTY_FILTERS); setSearch('') }}>
                <X size={14} /> Effacer les filtres
              </button>
            )}
            {rights.canEditKind(kind) && kind !== 'creditNote' && !hasFilters && (
              <button className="btn btn--primary" onClick={() => create(kind)}>
                <Plus size={14} /> {{ quote: 'Créer un devis', deliveryNote: 'Créer un bon de livraison' }[kind] || 'Créer une facture'}
              </button>
            )}
            {isDelivery && !hasFilters && (
              <p className="cell-muted" style={{ fontSize: 12.5 }}>Ou depuis un devis ou une facture : clic droit › « Créer un bon de livraison ».</p>
            )}
            {kind === 'creditNote' && !query && (
              <p className="cell-muted" style={{ fontSize: 12.5 }}>Un avoir se crée depuis la facture qu'il corrige.</p>
            )}
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <SortTh id="number" label="Numéro" sort={sort} onSort={onSort} style={{ minWidth: 150 }} />
                <SortTh id="client" label="Client" sort={sort} onSort={onSort} first="asc" style={{ minWidth: 220 }} />
                <SortTh id="date" label="Date" sort={sort} onSort={onSort} />
                {kind === 'invoice' && <SortTh id="due" label="Échéance" sort={sort} onSort={onSort} first="asc" />}
                {kind === 'quote' && <SortTh id="due" label="Validité" sort={sort} onSort={onSort} first="asc" />}
                {isDelivery && <th>Commande</th>}
                {isDelivery && <th style={{ textAlign: 'right' }}>Articles</th>}
                {isDelivery && <th>Livré le</th>}
                {!isDelivery && <SortTh id="amount" label="Montant TTC" sort={sort} onSort={onSort} align="right" />}
                <SortTh id="status" label="Statut" sort={sort} onSort={onSort} first="asc" />
              </tr>
            </thead>
            <tbody>
              {items.map(d => {
                const late = d.kind === 'invoice' && ['issued', 'partial'].includes(d.status) && d.dueDate
                  && new Date(d.dueDate).getTime() < todayUTC()
                return (
                  <tr key={d._id} className={`mv-row--clickable${menu?.doc._id === d._id ? ' bl-row--menu' : ''}`}
                    onClick={() => navigate(`/facturation/document/${d._id}`)}
                    onContextMenu={e => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, doc: d }) }}>
                    <td className="cell-primary">{d.number || <span className="cell-muted">Brouillon</span>}</td>
                    <td>{d.clientName || '—'}</td>
                    <td className="cell-muted">{formatDate(d.issueDate)}</td>
                    {kind === 'invoice' && <td className={late ? 'bl-late' : 'cell-muted'}>{d.dueDate ? formatDate(d.dueDate) : '—'}</td>}
                    {kind === 'quote' && <td className="cell-muted">{formatDate(d.validUntil)}</td>}
                    {isDelivery && <td className="cell-muted">{d.reference || '—'}</td>}
                    {isDelivery && <td className="bl-amount">{String(d.itemsQty ?? 0).replace('.', ',')}</td>}
                    {isDelivery && <td className="cell-muted">{d.deliveredAt ? formatDate(d.deliveredAt) : '—'}</td>}
                    {!isDelivery && <td className="bl-amount">
                      {formatAmount(d.totals?.totalTTC)} DT
                      {d.status === 'partial' && d.balanceDue > 0 && (
                        <div className="bl-amount-rest">reste {formatAmount(d.balanceDue)}</div>
                      )}
                    </td>}
                    <td>
                      <span className="bl-status-cell">
                        <StatusBadge doc={d} />
                        {d.kind === 'quote' && d.status === 'sent' && <WaitingAge doc={d} />}
                        {d.kind === 'invoice' && ['issued', 'partial'].includes(d.status) && d.dueDate && <DueAge doc={d} />}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {menu && (
          <ContextMenu x={menu.x} y={menu.y} title={menu.doc.number || `${KIND_TITLES_SHORT[menu.doc.kind]} brouillon`}
            items={menuItems(menu.doc)} onClose={closeMenu} />
        )}
        {!loading && items.length > 0 && (
          <ListFooter sentinelRef={sentinelRef} shown={items.length} total={total} hasMore={hasMore}
            loadingMore={loadingMore} error={error} onRetry={retry} noun={NOUNS[kind]} />
        )}
      </div>
    </div>
  )
}
