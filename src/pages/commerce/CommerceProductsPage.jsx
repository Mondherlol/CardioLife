import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  ShoppingBag, Plus, Search, X, PackagePlus, Globe, EyeOff, Archive, Trash2, FolderInput, ImageOff,
  DownloadCloud, CheckCircle2, AlertCircle,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { commerceRights } from '../../lib/access'
import { formatAmount } from '../../lib/money'
import { formatApiError } from '../../api/billing'
import {
  listCatalogProducts, listCatalogCategories, bulkCatalogProducts, importLegacyCatalog,
  mediaSrc, STATUS_META, MODE_LABELS, BADGE_LABELS,
} from '../../api/commerce'
import StockImportModal from './StockImportModal'
import './commerce.css'

const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

const STATUS_TABS = [
  { id: 'all', label: 'Tous' },
  { id: 'published', label: 'En ligne' },
  { id: 'draft', label: 'Brouillons' },
  { id: 'archived', label: 'Archivés' },
]

function Completeness({ value }) {
  const tone = value.score >= 80 ? 'good' : value.score >= 50 ? 'mid' : 'low'
  const title = value.missing.length ? `À compléter : ${value.missing.map(m => m.label).join(', ')}` : 'Fiche complète'
  return (
    <div className={`cm-score cm-score--${tone}`} title={title}>
      <div className="cm-score-bar"><span style={{ width: `${value.score}%` }} /></div>
      <span className="cm-score-value">{value.score}%</span>
    </div>
  )
}

function Price({ price }) {
  if (price?.mode === 'shown' && price.amount > 0) return <span className="cm-price">{formatAmount(price.amount)} <small>DT</small></span>
  if (price?.mode === 'hidden') return <span className="cell-muted">Masqué</span>
  return <span className="cm-price-quote">Sur devis</span>
}

export default function CommerceProductsPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = commerceRights(user)

  const [items, setItems] = useState(null)
  const [categories, setCategories] = useState([])
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [params] = useSearchParams()
  const [category, setCategory] = useState(params.get('categorie') || '')
  const [selected, setSelected] = useState(new Set())
  const [busy, setBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  function load() {
    return Promise.all([listCatalogProducts(), listCatalogCategories()])
      .then(([p, c]) => { setItems(p.items); setCategories(c); setError('') })
      .catch(err => setError(formatApiError(err)))
  }
  useEffect(() => { load() }, [])

  const counts = useMemo(() => {
    const c = { all: 0, published: 0, draft: 0, archived: 0 }
    for (const p of items || []) { c.all++; c[p.status]++ }
    return c
  }, [items])

  const avgScore = useMemo(() => {
    const live = (items || []).filter(p => p.status !== 'archived')
    return live.length ? Math.round(live.reduce((s, p) => s + p.completeness.score, 0) / live.length) : 0
  }, [items])

  const filtered = useMemo(() => {
    const terms = fold(q).split(/\s+/).filter(Boolean)
    return (items || []).filter(p => {
      if (status !== 'all' && p.status !== status) return false
      if (category === 'none' ? p.category : category && p.category?._id !== category) return false
      if (!terms.length) return true
      const hay = fold(`${p.name.fr} ${p.name.en} ${p.brand} ${p.reference} ${p.category?.name?.fr || ''}`)
      return terms.every(t => hay.includes(t))
    })
  }, [items, q, status, category])

  const allChecked = filtered.length > 0 && filtered.every(p => selected.has(p._id))
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(filtered.map(p => p._id)))
  const toggleOne = id => setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  async function runBulk(action, ids = [...selected], extra = {}) {
    setBusy(true)
    try {
      const r = await bulkCatalogProducts(ids, action, extra)
      if (r.rejected?.length) {
        toast.warn(r.rejected.length === 1
          ? `« ${r.rejected[0].name} » reste hors ligne : ${r.rejected[0].missing.join(', ')}.`
          : `${r.rejected.length} fiches incomplètes restent hors ligne.`)
      }
      if (r.updated) {
        const labels = { publish: 'mise(s) en ligne', unpublish: 'retirée(s) du site', archive: 'archivée(s)', delete: 'supprimée(s)', category: 'déplacée(s)' }
        toast.success(`${r.updated} fiche(s) ${labels[action]}.`)
      }
      setSelected(new Set())
      await load()
    } catch (err) {
      toast.error(formatApiError(err))
    } finally {
      setBusy(false)
      setConfirmDelete(false)
    }
  }

  async function togglePublished(e, p) {
    e.stopPropagation()
    await runBulk(p.status === 'published' ? 'unpublish' : 'publish', [p._id])
  }

  async function importLegacy() {
    setBusy(true)
    try {
      const r = await importLegacyCatalog()
      toast.success(`${r.productsCreated} produits et ${r.categoriesCreated} catégories repris de l’ancien site.`)
      await load()
    } catch (err) {
      toast.error(formatApiError(err))
    } finally {
      setBusy(false)
    }
  }

  const empty = items && items.length === 0

  return (
    <div className="page-content page-content--table-scroll cm-page">
      <div className="page-header page-header--tight">
        <div>
          <h1 className="page-title"><ShoppingBag size={20} strokeWidth={1.8} /> Produits du site</h1>
          <p className="page-subtitle">Le catalogue publié sur cardiolife.tn, indépendant du stock.</p>
        </div>
        {rights.canEdit && (
          <div className="page-header-actions">
            <button className="btn btn--ghost" onClick={() => setImportOpen(true)}>
              <PackagePlus size={15} /> Importer depuis le stock
            </button>
            <button className="btn btn--primary" onClick={() => navigate('/commerce/produits/nouveau')}>
              <Plus size={15} /> Nouveau produit
            </button>
          </div>
        )}
      </div>

      {items && !empty && (
        <div className="cm-stats">
          <div className="cm-stat">
            <span className="cm-stat-icon cm-stat-icon--green"><Globe size={16} /></span>
            <div><div className="cm-stat-value">{counts.published}</div><div className="cm-stat-label">En ligne</div></div>
          </div>
          <div className="cm-stat">
            <span className="cm-stat-icon cm-stat-icon--gray"><EyeOff size={16} /></span>
            <div><div className="cm-stat-value">{counts.draft}</div><div className="cm-stat-label">Brouillons</div></div>
          </div>
          <div className="cm-stat">
            <span className="cm-stat-icon cm-stat-icon--blue"><FolderInput size={16} /></span>
            <div><div className="cm-stat-value">{categories.length}</div><div className="cm-stat-label">Catégories</div></div>
          </div>
          <div className="cm-stat">
            <span className={`cm-stat-icon ${avgScore >= 80 ? 'cm-stat-icon--green' : 'cm-stat-icon--amber'}`}>
              {avgScore >= 80 ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            </span>
            <div><div className="cm-stat-value">{avgScore}%</div><div className="cm-stat-label">Complétude moyenne</div></div>
          </div>
        </div>
      )}

      {!empty && (
        <div className="table-toolbar cm-toolbar">
          <div className="search-wrap">
            <Search size={15} className="search-icon" />
            <input className="search-input" placeholder="Nom, marque, référence…" value={q} onChange={e => setQ(e.target.value)} />
            {q && <span className="search-clear" onClick={() => setQ('')}><X size={14} /></span>}
          </div>
          <div className="cm-tabs" role="tablist">
            {STATUS_TABS.map(t => (
              <button key={t.id} type="button" role="tab" aria-selected={status === t.id}
                className={`cm-tab${status === t.id ? ' cm-tab--active' : ''}`} onClick={() => setStatus(t.id)}>
                {t.label} <span className="cm-tab-count">{counts[t.id]}</span>
              </button>
            ))}
          </div>
          <select className="form-input cm-select" value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">Toutes les catégories</option>
            {categories.map(c => <option key={c._id} value={c._id}>{c.name.fr}</option>)}
            <option value="none">Sans catégorie</option>
          </select>
        </div>
      )}

      {selected.size > 0 && rights.canEdit && (
        <div className="cm-bulk">
          <strong>{selected.size} sélectionné{selected.size > 1 ? 's' : ''}</strong>
          <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => runBulk('publish')}><Globe size={13} /> Mettre en ligne</button>
          <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => runBulk('unpublish')}><EyeOff size={13} /> Retirer du site</button>
          <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => runBulk('archive')}><Archive size={13} /> Archiver</button>
          <select className="form-input cm-select cm-select--sm" value="" disabled={busy}
            onChange={e => e.target.value && runBulk('category', [...selected], { category: e.target.value === 'none' ? null : e.target.value })}>
            <option value="">Déplacer vers…</option>
            {categories.map(c => <option key={c._id} value={c._id}>{c.name.fr}</option>)}
            <option value="none">Sans catégorie</option>
          </select>
          {confirmDelete
            ? <>
                <span className="cm-bulk-warn">Supprimer définitivement ?</span>
                <button className="btn btn--danger btn--sm" disabled={busy} onClick={() => runBulk('delete')}>Oui, supprimer</button>
                <button className="btn btn--ghost btn--sm" onClick={() => setConfirmDelete(false)}>Annuler</button>
              </>
            : <button className="btn btn--danger-ghost btn--sm" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 size={13} /> Supprimer</button>}
          <button className="cm-bulk-close" onClick={() => setSelected(new Set())} title="Tout désélectionner"><X size={15} /></button>
        </div>
      )}

      <div className="table-wrap">
        {error && <div className="table-error">{error}</div>}
        {!items && !error && <div className="table-loading"><span className="spinner" /></div>}

        {empty && (
          <div className="cm-empty">
            <ShoppingBag size={40} strokeWidth={1.4} />
            <h3>Aucun produit sur le site pour l’instant</h3>
            <p>Reprenez les 35 fiches de l’ancien cardiolife.tn (textes, images, catégories), ou partez de vos produits du stock.</p>
            {rights.canEdit && (
              <div className="cm-empty-actions">
                {rights.isAdmin && (
                  <button className="btn btn--primary" disabled={busy} onClick={importLegacy}>
                    {busy ? <span className="spinner" /> : <DownloadCloud size={15} />} Reprendre l’ancien catalogue
                  </button>
                )}
                <button className="btn btn--ghost" onClick={() => setImportOpen(true)}><PackagePlus size={15} /> Importer depuis le stock</button>
              </div>
            )}
          </div>
        )}

        {items && !empty && (
          <table className="table cm-table">
            <thead>
              <tr>
                {rights.canEdit && <th className="cm-col-check"><input type="checkbox" checked={allChecked} onChange={toggleAll} /></th>}
                <th>Produit</th>
                <th>Catégorie</th>
                <th>Prix</th>
                <th>Complétude</th>
                <th className="cm-col-status">En ligne</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="table-empty">Aucun produit ne correspond.</td></tr>
              )}
              {filtered.map(p => (
                <tr key={p._id} className={`mv-row--clickable${selected.has(p._id) ? ' cm-row--selected' : ''}`}
                  onClick={() => navigate(`/commerce/produits/${p._id}`)}>
                  {rights.canEdit && (
                    <td className="cm-col-check" onClick={e => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(p._id)} onChange={() => toggleOne(p._id)} />
                    </td>
                  )}
                  <td>
                    <div className="cm-product">
                      <div className="cm-thumb">
                        {p.image ? <img src={mediaSrc(p.image)} alt="" loading="lazy" /> : <ImageOff size={16} />}
                      </div>
                      <div className="cm-product-text">
                        <span className="cm-product-name">
                          {p.name.fr}
                          {p.badge && <span className={`cm-badge cm-badge--${p.badge}`}>{BADGE_LABELS[p.badge]}</span>}
                        </span>
                        <span className="cm-product-meta">
                          {[p.brand, p.mode && MODE_LABELS[p.mode], p.reference].filter(Boolean).join(' · ') || '—'}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>{p.category ? p.category.name.fr : <span className="cm-warn-text">À ranger</span>}</td>
                  <td><Price price={p.price} /></td>
                  <td><Completeness value={p.completeness} /></td>
                  <td className="cm-col-status" onClick={e => e.stopPropagation()}>
                    {p.status === 'archived'
                      ? <span className={`cm-status cm-status--${STATUS_META.archived.tone}`}>{STATUS_META.archived.label}</span>
                      : (
                        <button type="button" role="switch" aria-checked={p.status === 'published'} disabled={!rights.canEdit || busy}
                          className={`cm-switch${p.status === 'published' ? ' cm-switch--on' : ''}`}
                          title={p.status === 'published' ? 'Retirer du site' : 'Mettre en ligne'}
                          onClick={e => togglePublished(e, p)}>
                          <span />
                        </button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {importOpen && (
        <StockImportModal
          onClose={() => setImportOpen(false)}
          onDone={async r => {
            setImportOpen(false)
            await load()
            if (r.created === 1) navigate(`/commerce/produits/${r.ids[0]}`)
          }}
        />
      )}
    </div>
  )
}
