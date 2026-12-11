import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'react-toastify'
import { FolderTree, Plus, Pencil, Trash2, ChevronUp, ChevronDown, Eye, EyeOff, X, ImagePlus, ImageOff } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { commerceRights } from '../../lib/access'
import { formatApiError } from '../../api/billing'
import {
  listCatalogCategories, createCatalogCategory, updateCatalogCategory, deleteCatalogCategory,
  reorderCatalogCategories, uploadCommerceMedia, mediaSrc,
} from '../../api/commerce'
import './commerce.css'

const EMPTY = { name: { fr: '', en: '' }, description: { fr: '', en: '' }, slug: '', parent: '', image: '', isVisible: true }

function CategoryModal({ initial, categories, onClose, onSaved }) {
  const [form, setForm] = useState(initial?._id
    ? { name: { ...EMPTY.name, ...initial.name }, description: { ...EMPTY.description, ...initial.description }, slug: initial.slug, parent: initial.parent || '', image: initial.image || '', isVisible: initial.isVisible }
    : EMPTY)
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setLoc = (k, l, v) => setForm(f => ({ ...f, [k]: { ...f[k], [l]: v } }))

  async function pickImage(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const r = await uploadCommerceMedia(file)
      if (r.kind !== 'image') throw new Error('Choisissez une image.')
      set('image', r.path)
    } catch (err) { toast.error(formatApiError(err)) }
  }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const body = { ...form, parent: form.parent || null, slug: form.slug || undefined }
      if (initial?._id) await updateCatalogCategory(initial._id, body)
      else await createCatalogCategory(body)
      toast.success(initial?._id ? 'Catégorie mise à jour.' : 'Catégorie créée.')
      onSaved()
    } catch (err) {
      toast.error(formatApiError(err))
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <form className="modal modal--md" onSubmit={submit}>
        <div className="modal-header">
          <h2 className="modal-title">{initial?._id ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h2>
          <button type="button" className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body cm-grid">
          <div className="cm-row2">
            <div className="form-group">
              <label className="form-label">Nom</label>
              <input className="form-input" autoFocus required value={form.name.fr} onChange={e => setLoc('name', 'fr', e.target.value)} placeholder="Défibrillateurs" />
            </div>
            <div className="form-group">
              <label className="form-label">Nom (anglais)</label>
              <input className="form-input" value={form.name.en} onChange={e => setLoc('name', 'en', e.target.value)} placeholder={form.name.fr || 'Defibrillators'} />
            </div>
          </div>
          <div className="cm-row2">
            <div className="form-group">
              <label className="form-label">Description</label>
              <input className="form-input" value={form.description.fr} onChange={e => setLoc('description', 'fr', e.target.value)} placeholder="DAE automatiques et semi-automatiques" />
            </div>
            <div className="form-group">
              <label className="form-label">Description (anglais)</label>
              <input className="form-input" value={form.description.en} onChange={e => setLoc('description', 'en', e.target.value)} />
            </div>
          </div>
          <div className="cm-row2">
            <div className="form-group">
              <label className="form-label">Adresse</label>
              <div className="cm-slug"><span>?categorie=</span>
                <input className="form-input" value={form.slug} onChange={e => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} placeholder="générée depuis le nom" />
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Catégorie parente</label>
              <select className="form-input" value={form.parent} onChange={e => set('parent', e.target.value)}>
                <option value="">Aucune (rayon principal)</option>
                {categories.filter(c => c._id !== initial?._id && !c.parent).map(c => <option key={c._id} value={c._id}>{c.name.fr}</option>)}
              </select>
            </div>
          </div>
          <div className="cm-cat-image">
            <span className="cm-thumb cm-thumb--lg">{form.image ? <img src={mediaSrc(form.image)} alt="" /> : <ImageOff size={18} />}</span>
            <label className="btn btn--ghost btn--sm">
              <ImagePlus size={14} /> {form.image ? 'Changer l’image' : 'Ajouter une image'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pickImage} />
            </label>
            {form.image && <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('image', '')}>Retirer</button>}
          </div>
          <label className="cm-check-line">
            <input type="checkbox" checked={form.isVisible} onChange={e => set('isVisible', e.target.checked)} />
            Visible sur le site (masquée, ses produits disparaissent aussi du site)
          </label>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn--primary" disabled={busy}>{busy ? <span className="spinner" /> : null} Enregistrer</button>
        </div>
      </form>
    </div>
  )
}

export default function CommerceCategoriesPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = commerceRights(user)
  const [cats, setCats] = useState(null)
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')

  const load = () => listCatalogCategories().then(c => { setCats(c); setError('') }).catch(err => setError(formatApiError(err)))
  useEffect(() => { load() }, [])

  async function move(i, d) {
    const next = [...cats]
    const j = i + d
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    setCats(next)
    try { await reorderCatalogCategories(next.map(c => c._id)) } catch (err) { toast.error(formatApiError(err)); load() }
  }

  async function toggleVisible(c) {
    try { await updateCatalogCategory(c._id, { isVisible: !c.isVisible }); load() } catch (err) { toast.error(formatApiError(err)) }
  }

  async function remove(c) {
    if (!window.confirm(`Supprimer la catégorie « ${c.name.fr} » ?`)) return
    try { await deleteCatalogCategory(c._id); toast.success('Catégorie supprimée.'); load() } catch (err) { toast.error(formatApiError(err)) }
  }

  const parentName = id => cats?.find(c => c._id === id)?.name.fr

  return (
    <div className="page-content cm-page">
      <div className="page-header page-header--tight">
        <div>
          <h1 className="page-title"><FolderTree size={20} strokeWidth={1.8} /> Catégories du site</h1>
          <p className="page-subtitle">Les rayons de cardiolife.tn, dans l’ordre du menu.</p>
        </div>
        {rights.canEdit && (
          <button className="btn btn--primary" onClick={() => setEditing({})}><Plus size={15} /> Nouvelle catégorie</button>
        )}
      </div>

      {error && <div className="table-error">{error}</div>}
      {!cats && !error && <div className="table-loading"><span className="spinner" /></div>}

      {cats && (
        <div className="cm-cats">
          {cats.length === 0 && <p className="cm-side-note">Aucune catégorie. Créez-en une, ou reprenez l’ancien catalogue depuis la page Produits.</p>}
          {cats.map((c, i) => (
            <div key={c._id} className={`cm-cat${c.isVisible ? '' : ' cm-cat--hidden'}${c.parent ? ' cm-cat--child' : ''}`}>
              {rights.canEdit && (
                <div className="cm-cat-order">
                  <button type="button" disabled={i === 0} onClick={() => move(i, -1)} title="Monter"><ChevronUp size={14} /></button>
                  <button type="button" disabled={i === cats.length - 1} onClick={() => move(i, 1)} title="Descendre"><ChevronDown size={14} /></button>
                </div>
              )}
              <span className="cm-thumb">{c.image ? <img src={mediaSrc(c.image)} alt="" /> : <FolderTree size={16} />}</span>
              <div className="cm-cat-text">
                <strong>{c.name.fr}{c.name.en && <small> · {c.name.en}</small>}</strong>
                <span>{c.parent ? `Sous-catégorie de ${parentName(c.parent) || '—'} · ` : ''}{c.description?.fr || <em>Sans description</em>}</span>
              </div>
              <button type="button" className="cm-cat-count" onClick={() => navigate(`/commerce/produits?categorie=${c._id}`)}>
                <strong>{c.publishedCount}</strong> en ligne
                {c.productCount > c.publishedCount && <small> / {c.productCount}</small>}
              </button>
              <span className={`cm-status cm-status--${c.isVisible ? 'green' : 'gray'}`}>{c.isVisible ? 'Visible' : 'Masquée'}</span>
              {rights.canEdit && (
                <div className="cm-cat-actions">
                  <button type="button" className="cm-icon-btn" title={c.isVisible ? 'Masquer du site' : 'Afficher sur le site'} onClick={() => toggleVisible(c)}>
                    {c.isVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                  <button type="button" className="cm-icon-btn" title="Modifier" onClick={() => setEditing(c)}><Pencil size={15} /></button>
                  <button type="button" className="cm-icon-btn cm-icon-btn--danger" title="Supprimer" disabled={c.productCount > 0} onClick={() => remove(c)}><Trash2 size={15} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editing && (
        <CategoryModal initial={editing} categories={cats || []} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load() }} />
      )}
    </div>
  )
}
