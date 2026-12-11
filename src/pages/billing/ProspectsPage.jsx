import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'react-toastify'
import { Sparkles, Search, X, FileSignature, UserCheck, Trash2, AlertTriangle, ExternalLink, Phone, Mail, Copy } from 'lucide-react'
import ContextMenu from '../../components/ContextMenu'
import { useAuth } from '../../context/AuthContext'
import { billingRights } from '../../lib/access'
import { listProspects, convertProspect, deleteProspect } from '../../api/billing'
import { formatAmount, formatDate } from '../../lib/money'
import { useLoadingBar } from '../../hooks/useLoadingBar'
import { useDebouncedValue } from '../../hooks/useInfiniteList'
import { ConfirmModal } from './SalesDocumentPage'
import './billing.css'

/**
 * Prospects : créés depuis un devis, ils n'apparaissent pas dans la liste des
 * clients tant qu'ils ne sont pas passés clients.
 */
export default function ProspectsPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = billingRights(user)

  const [items, setItems]     = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')
  const [search, setSearch]   = useState('')
  const [confirm, setConfirm] = useState(null)   // { type: 'convert' | 'delete', prospect }
  const query = useDebouncedValue(search.trim(), 250)
  const [menu, setMenu] = useState(null)   // { x, y, prospect }
  const closeMenu = useCallback(() => setMenu(null), [])

  useLoadingBar(loading)

  const load = useCallback(() => {
    setLoading(true)
    return listProspects(query)
      .then(list => { setItems(list); setError('') })
      .catch(err => setError(err.message || 'Chargement impossible.'))
      .finally(() => setLoading(false))
  }, [query])

  useEffect(() => { load() }, [load])

  async function run() {
    const { type, prospect } = confirm
    try {
      if (type === 'delete') {
        await deleteProspect(prospect._id)
        toast.success('Prospect supprimé.')
      } else {
        await convertProspect(prospect._id)
        toast.success(`${prospect.name} est maintenant client.`)
      }
      setItems(list => list.filter(p => p._id !== prospect._id))
      setConfirm(null)
    } catch (err) {
      toast.error(err.message || 'Action impossible.')
    }
  }

  const stop = fn => e => { e.stopPropagation(); fn() }
  const copyText = (text, what) => navigator.clipboard?.writeText(text).then(() => toast.success(`${what} copié.`))

  function menuItems(p) {
    const c = p.contacts?.[0] || {}
    const groups = [
      [
        { key: 'open', label: 'Ouvrir la fiche', icon: ExternalLink, onClick: () => navigate(`/prospects/${p._id}`) },
        rights.canEdit && { key: 'quote', label: 'Nouveau devis', icon: FileSignature,
          onClick: () => navigate(`/facturation/nouveau?kind=quote&client=${p._id}`) },
      ],
      [
        c.phone && { key: 'call', label: `Appeler ${c.phone}`, icon: Phone, onClick: () => { window.location.href = `tel:${c.phone.replace(/\s+/g, '')}` } },
        c.email && { key: 'mail', label: 'Copier l’email', icon: Mail, onClick: () => copyText(c.email, 'Email') },
        { key: 'name', label: 'Copier le nom', icon: Copy, onClick: () => copyText(p.name, 'Nom') },
      ],
      [
        rights.canEdit && { key: 'conv', label: 'Passer en client', icon: UserCheck, onClick: () => setConfirm({ type: 'convert', prospect: p }) },
        rights.canEdit && { key: 'del', label: 'Supprimer', icon: Trash2, danger: true, disabled: p.documents > 0,
          onClick: () => setConfirm({ type: 'delete', prospect: p }) },
      ],
    ].map(g => g.filter(Boolean)).filter(g => g.length)
    return groups.flatMap((g, i) => (i ? [{ separator: true }, ...g] : g))
  }
  const contact = p => p.contacts?.[0] && [p.contacts[0].name, p.contacts[0].phone || p.contacts[0].email].filter(Boolean).join(' · ')

  return (
    <div className="page-content page-content--table-scroll">
      <div className="page-header page-header--tight">
        <h1 className="page-title"><Sparkles size={20} strokeWidth={1.8} /> Prospects</h1>
        {rights.canEdit && (
          <button className="btn btn--primary" onClick={() => navigate('/facturation/nouveau?kind=quote')}>
            <FileSignature size={15} /> Nouveau devis
          </button>
        )}
      </div>

      <div className="table-toolbar bl-list-toolbar">
        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input className="search-input" placeholder="Rechercher un prospect…"
            value={search} onChange={e => setSearch(e.target.value)} />
          {search && <button className="search-clear" onClick={() => setSearch('')}><X size={13} /></button>}
        </div>
        {!loading && (
          <div className="bl-list-sum"><span>{items.length} prospect{items.length > 1 ? 's' : ''}</span></div>
        )}
      </div>

      <div className="table-wrap">
        {error && <div className="table-error"><AlertTriangle size={15} /> {error}</div>}
        {loading ? (
          <div className="table-loading"><span className="spinner" /></div>
        ) : items.length === 0 ? (
          <div className="table-empty">
            <Sparkles size={36} color="var(--gray-300)" />
            <p>{query ? `Aucun prospect « ${query} ».` : 'Aucun prospect. Ils se créent depuis un devis.'}</p>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th style={{ minWidth: 200 }}>Prospect</th>
                <th>Contact</th>
                <th>Devis</th>
                <th>Dernier document</th>
                <th>Créé le</th>
                {rights.canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {items.map(p => (
                <tr key={p._id} className={['mv-row--clickable', menu?.prospect._id === p._id && 'bl-row--menu'].filter(Boolean).join(' ') || undefined}
                  onClick={() => navigate(`/prospects/${p._id}`)}
                  onContextMenu={e => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, prospect: p }) }}>
                  <td>
                    <div className="cell-primary">{p.name}</div>
                    {p.address?.city && <div className="cell-muted" style={{ fontSize: 12 }}>{p.address.city}</div>}
                  </td>
                  <td className="cell-muted">{contact(p) || '—'}</td>
                  <td>
                    {p.quotes
                      ? <>{p.quotes} · <span className="bl-amount">{formatAmount(p.quotesTotal)} DT</span></>
                      : <span className="cell-muted">Aucun</span>}
                  </td>
                  <td className="cell-muted">{p.lastDocument ? formatDate(p.lastDocument) : '—'}</td>
                  <td className="cell-muted">{formatDate(p.createdAt)}</td>
                  {rights.canEdit && (
                    <td>
                      <div className="bl-row-actions">
                        <button type="button" className="bl-icon-btn" title="Nouveau devis"
                          onClick={stop(() => navigate(`/facturation/nouveau?kind=quote&client=${p._id}`))}>
                          <FileSignature size={15} />
                        </button>
                        <button type="button" className="bl-icon-btn" title="Passer en client"
                          onClick={stop(() => setConfirm({ type: 'convert', prospect: p }))}>
                          <UserCheck size={15} />
                        </button>
                        <button type="button" className="bl-icon-btn bl-icon-btn--danger"
                          title={p.documents ? 'A des documents : suppression impossible' : 'Supprimer'}
                          disabled={p.documents > 0}
                          onClick={stop(() => setConfirm({ type: 'delete', prospect: p }))}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} title={menu.prospect.name} items={menuItems(menu.prospect)} onClose={closeMenu} />
      )}

      {confirm && (
        <ConfirmModal
          title={confirm.type === 'delete' ? 'Supprimer le prospect' : 'Passer en client'}
          body={confirm.type === 'delete'
            ? `« ${confirm.prospect.name} » et ses sites seront supprimés définitivement.`
            : `« ${confirm.prospect.name} » apparaîtra dans la liste des clients.`}
          confirmLabel={confirm.type === 'delete' ? 'Supprimer' : 'Passer en client'}
          danger={confirm.type === 'delete'}
          onClose={() => setConfirm(null)}
          onConfirm={run}
        />
      )}
    </div>
  )
}
