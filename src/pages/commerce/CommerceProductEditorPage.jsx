import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  ArrowLeft, Save, Copy, Trash2, ExternalLink, Globe, EyeOff, Archive, Check, X, ImagePlus, FileUp,
  ChevronLeft, ChevronRight, Star, Plus, GripVertical, Heading2, Bold, List, ListOrdered, Package,
  FileText, Search, ImageOff, Link2,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { commerceRights } from '../../lib/access'
import { toMillimes, millimesToInput, formatAmount, formatDate } from '../../lib/money'
import { RichText } from '../../lib/richText'
import { formatApiError } from '../../api/billing'
import {
  getCatalogProduct, createCatalogProduct, updateCatalogProduct, deleteCatalogProduct, duplicateCatalogProduct,
  listCatalogCategories, listCatalogProducts, getCommerceMeta, uploadCommerceMedia, mediaSrc,
  STATUS_META, MODE_LABELS, BADGE_LABELS, PRICE_MODE_LABELS, AVAILABILITY_LABELS, DOCUMENT_KIND_LABELS,
} from '../../api/commerce'
import './commerce.css'

const SHOP_URL = (import.meta.env.VITE_SHOP_URL || 'https://cardiolife.tn').replace(/\/+$/, '')

const TABS = [
  { id: 'general', label: 'Général' },
  { id: 'content', label: 'Description' },
  { id: 'media',   label: 'Médias' },
  { id: 'specs',   label: 'Caractéristiques' },
  { id: 'price',   label: 'Prix & disponibilité' },
  { id: 'related', label: 'Produits associés' },
  { id: 'seo',     label: 'Référencement' },
]

const SPEC_SUGGESTIONS = [
  'Énergie de choc', 'Mode', 'Garantie', 'Indice de protection', 'Batterie', 'Électrodes',
  'Auto-test', 'Dimensions', 'Poids', 'Langues', 'Normes',
]

/* Miroir de backend/modules/commerce/services/completeness.js, pour un retour immédiat. */
const filled = s => typeof s === 'string' && s.trim().length > 0
const CHECKS = [
  { key: 'name',        label: 'Nom',                 required: true, tab: 'general', test: f => filled(f.name.fr) },
  { key: 'category',    label: 'Catégorie',           required: true, tab: null,      test: f => !!f.category },
  { key: 'image',       label: 'Image principale',    required: true, tab: 'media',   test: f => f.images.length > 0 },
  { key: 'summary',     label: 'Accroche',            required: true, tab: 'general', test: f => filled(f.summary.fr) },
  { key: 'price',       label: 'Prix affiché',        required: true, tab: 'price',   test: f => f.price.mode !== 'shown' || toMillimes(f.price.amount) > 0 },
  { key: 'description', label: 'Description',         tab: 'content', test: f => filled(f.description.fr) },
  { key: 'brand',       label: 'Marque',              tab: null,      test: f => filled(f.brand) },
  { key: 'specs',       label: 'Caractéristiques',    tab: 'specs',   test: f => f.specs.some(s => filled(s.label.fr) && filled(s.value.fr)) },
  { key: 'english',     label: 'Traduction anglaise', tab: 'general', test: f => filled(f.name.en) && filled(f.summary.en) },
  { key: 'gallery',     label: 'Galerie (2 images)',  tab: 'media',   test: f => f.images.length > 1 },
]

const L = () => ({ fr: '', en: '' })
const BLANK = {
  slug: '', status: 'draft', category: '', brand: '', reference: '', mode: '', badge: '', featured: false,
  name: L(), summary: L(), description: L(), highlights: { fr: [], en: [] }, specs: [], images: [], documents: [],
  price: { mode: 'quote', amount: '', compareAt: '' }, availability: { mode: 'on_order', leadTime: '' },
  stockProduct: null, related: [], seo: { title: L(), description: L() }, legacy: null, publishedAt: null,
}

const loc = o => ({ fr: o?.fr || '', en: o?.en || '' })

function fromProduct(p) {
  return {
    ...BLANK,
    slug: p.slug, status: p.status, category: p.category?._id || '', brand: p.brand || '', reference: p.reference || '',
    mode: p.mode || '', badge: p.badge || '', featured: !!p.featured,
    name: loc(p.name), summary: loc(p.summary), description: loc(p.description),
    highlights: { fr: p.highlights?.fr || [], en: p.highlights?.en || [] },
    specs: (p.specs || []).map(s => ({ label: loc(s.label), value: loc(s.value) })),
    images: (p.images || []).map(i => ({ path: i.path, alt: i.alt || '' })),
    documents: (p.documents || []).map(d => ({ path: d.path, name: d.name, kind: d.kind })),
    price: { mode: p.price?.mode || 'quote', amount: millimesToInput(p.price?.amount), compareAt: millimesToInput(p.price?.compareAt) },
    availability: { mode: p.availability?.mode || 'on_order', leadTime: p.availability?.leadTime || '' },
    stockProduct: p.stockProduct || null,
    related: (p.related || []).map(r => ({ _id: r._id, name: r.name, images: r.images, status: r.status })),
    seo: { title: loc(p.seo?.title), description: loc(p.seo?.description) },
    legacy: p.legacy || null, publishedAt: p.publishedAt || null,
  }
}

function toPayload(f) {
  return {
    slug: f.slug || undefined,
    status: f.status,
    category: f.category || null,
    brand: f.brand, reference: f.reference,
    mode: f.mode || null, badge: f.badge || null, featured: f.featured,
    name: f.name, summary: f.summary, description: f.description,
    highlights: { fr: f.highlights.fr.filter(filled), en: f.highlights.en.filter(filled) },
    specs: f.specs.filter(s => filled(s.label.fr) && filled(s.value.fr)),
    images: f.images, documents: f.documents,
    price: { mode: f.price.mode, amount: toMillimes(f.price.amount) || null, compareAt: toMillimes(f.price.compareAt) || null },
    availability: f.availability,
    stockProduct: f.stockProduct?._id || null,
    related: f.related.map(r => r._id),
    seo: f.seo,
  }
}

/* ── Petits composants ─────────────────────────────────────────── */

function LangSwitch({ lang, setLang, form }) {
  const enMissing = !filled(form.name.en) || !filled(form.summary.en)
  return (
    <div className="cm-lang" role="tablist" aria-label="Langue de saisie">
      {['fr', 'en'].map(l => (
        <button key={l} type="button" role="tab" aria-selected={lang === l}
          className={`cm-lang-btn${lang === l ? ' cm-lang-btn--on' : ''}`} onClick={() => setLang(l)}>
          {l === 'fr' ? 'Français' : 'English'}
          {l === 'en' && enMissing && <span className="cm-lang-dot" title="Traduction incomplète" />}
        </button>
      ))}
    </div>
  )
}

function Field({ label, hint, counter, max, children }) {
  return (
    <div className="form-group cm-field">
      <div className="cm-field-head">
        <label className="form-label">{label}</label>
        {max && <span className={`cm-counter${counter > max ? ' cm-counter--over' : ''}`}>{counter}/{max}</span>}
      </div>
      {children}
      {hint && <p className="form-hint">{hint}</p>}
    </div>
  )
}

/* ── Page ──────────────────────────────────────────────────────── */

export default function CommerceProductEditorPage() {
  const { id } = useParams()
  const isNew = !id
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = commerceRights(user)
  const readOnly = !rights.canEdit

  const [form, setForm] = useState(BLANK)
  const [saved, setSaved] = useState(null)       // payload enregistré, pour savoir s'il reste des modifications
  const [loading, setLoading] = useState(!isNew)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState('general')
  const [lang, setLang] = useState('fr')
  const [categories, setCategories] = useState([])
  const [brands, setBrands] = useState([])
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    listCatalogCategories().then(setCategories).catch(() => {})
    getCommerceMeta().then(m => setBrands(m.brands)).catch(() => {})
  }, [])

  useEffect(() => {
    if (isNew) { setForm(BLANK); setSaved(null); return }
    setLoading(true)
    getCatalogProduct(id)
      .then(p => { const f = fromProduct(p); setForm(f); setSaved(JSON.stringify(toPayload(f))); setError('') })
      .catch(err => setError(formatApiError(err)))
      .finally(() => setLoading(false))
  }, [id, isNew])

  const payload = useMemo(() => toPayload(form), [form])
  const dirty = isNew ? filled(form.name.fr) : saved !== null && JSON.stringify(payload) !== saved
  const checks = useMemo(() => CHECKS.map(c => ({ ...c, ok: c.test(form) })), [form])
  const score = Math.round((checks.filter(c => c.ok).length / checks.length) * 100)
  const publishable = checks.every(c => c.ok || !c.required)

  const set = useCallback((path, value) => {
    setForm(f => {
      const next = structuredClone(f)
      const keys = path.split('.')
      let o = next
      for (const k of keys.slice(0, -1)) o = o[k]
      o[keys[keys.length - 1]] = typeof value === 'function' ? value(o[keys[keys.length - 1]]) : value
      return next
    })
  }, [])

  const save = useCallback(async (overrides = {}) => {
    if (readOnly || saving) return
    if (!filled(form.name.fr)) { setTab('general'); toast.error('Le nom du produit est obligatoire.'); return }
    setSaving(true)
    try {
      const body = { ...payload, ...overrides }
      if (isNew) {
        const p = await createCatalogProduct(body)
        toast.success('Fiche créée.')
        navigate(`/commerce/produits/${p._id}`, { replace: true })
      } else {
        const p = await updateCatalogProduct(id, body)
        const f = fromProduct(p)
        setForm(f)
        setSaved(JSON.stringify(toPayload(f)))
        toast.success(overrides.status === 'published' ? 'Fiche en ligne.' : overrides.status ? 'Statut mis à jour.' : 'Modifications enregistrées.')
      }
    } catch (err) {
      toast.error(formatApiError(err))
    } finally {
      setSaving(false)
    }
  }, [readOnly, saving, form.name.fr, payload, isNew, id, navigate])

  // Ctrl+S enregistre ; quitter la page avec des modifications demande confirmation.
  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save() }
    }
    const onUnload = e => { if (dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('keydown', onKey)
    window.addEventListener('beforeunload', onUnload)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onUnload) }
  }, [save, dirty])

  function back() {
    if (dirty && !window.confirm('Des modifications ne sont pas enregistrées. Quitter quand même ?')) return
    navigate('/commerce/produits')
  }

  async function duplicate() {
    try {
      const p = await duplicateCatalogProduct(id)
      toast.success('Copie créée en brouillon.')
      navigate(`/commerce/produits/${p._id}`)
    } catch (err) { toast.error(formatApiError(err)) }
  }

  async function remove() {
    try {
      await deleteCatalogProduct(id)
      toast.success('Fiche supprimée.')
      navigate('/commerce/produits')
    } catch (err) { toast.error(formatApiError(err)) }
  }

  if (loading) return <div className="page-content"><div className="table-loading"><span className="spinner" /></div></div>
  if (error) return <div className="page-content"><div className="table-error">{error}</div></div>

  const category = categories.find(c => c._id === form.category)
  const statusMeta = STATUS_META[form.status]

  return (
    <div className="page-content cm-page cm-editor">
      {/* En-tête */}
      <div className="cm-editor-head">
        <button className="back-btn" onClick={back} title="Retour aux produits"><ArrowLeft size={16} /></button>
        <div className="cm-editor-title">
          <h1>{form.name.fr || (isNew ? 'Nouveau produit' : 'Sans nom')}</h1>
          <div className="cm-editor-sub">
            {!isNew && <span className={`cm-status cm-status--${statusMeta.tone}`}>{statusMeta.label}</span>}
            {form.slug && <span className="cm-editor-url">cardiolife.tn/produit/{form.slug}</span>}
            {dirty && <span className="cm-dirty">Modifications non enregistrées</span>}
          </div>
        </div>
        <div className="page-header-actions">
          {!isNew && form.status === 'published' && (
            <a className="btn btn--ghost" href={`${SHOP_URL}/produit/${form.slug}`} target="_blank" rel="noreferrer">
              <ExternalLink size={14} /> Voir sur le site
            </a>
          )}
          {!isNew && rights.canEdit && (
            <>
              <button className="btn btn--ghost" onClick={duplicate} title="Dupliquer"><Copy size={14} /></button>
              <button className="btn btn--danger-ghost" onClick={() => setConfirmDelete(true)} title="Supprimer"><Trash2 size={14} /></button>
            </>
          )}
          {rights.canEdit && (
            <button className="btn btn--primary" onClick={() => save()} disabled={saving || (!dirty && !isNew)}>
              {saving ? <span className="spinner" /> : <Save size={15} />} Enregistrer
            </button>
          )}
        </div>
      </div>

      <div className="cm-editor-layout">
        {/* Colonne principale */}
        <div className="cm-editor-main">
          <div className="cm-card cm-card--flush">
            <div className="cm-tabs-bar">
              <div className="cm-etabs" role="tablist">
                {TABS.map(t => {
                  const warn = checks.some(c => c.tab === t.id && c.required && !c.ok)
                  return (
                    <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
                      className={`cm-etab${tab === t.id ? ' cm-etab--on' : ''}`} onClick={() => setTab(t.id)}>
                      {t.label}{warn && <span className="cm-etab-dot" />}
                    </button>
                  )
                })}
              </div>
              {['general', 'content', 'specs', 'seo'].includes(tab) && <LangSwitch lang={lang} setLang={setLang} form={form} />}
            </div>

            <fieldset className="cm-tab-body" disabled={readOnly} key={tab}>
              {tab === 'general' && <GeneralTab form={form} set={set} lang={lang} />}
              {tab === 'content' && <ContentTab form={form} set={set} lang={lang} />}
              {tab === 'media' && <MediaTab form={form} set={set} />}
              {tab === 'specs' && <SpecsTab form={form} set={set} lang={lang} />}
              {tab === 'price' && <PriceTab form={form} set={set} />}
              {tab === 'related' && <RelatedTab form={form} set={set} selfId={id} />}
              {tab === 'seo' && <SeoTab form={form} set={set} lang={lang} />}
            </fieldset>
          </div>
        </div>

        {/* Colonne latérale */}
        <aside className="cm-editor-side">
          {/* Publication */}
          <div className="cm-card">
            <h3 className="cm-card-title">Publication</h3>
            <div className="cm-pub">
              {[
                { id: 'draft', icon: EyeOff, label: 'Brouillon', sub: 'Invisible sur le site' },
                { id: 'published', icon: Globe, label: 'En ligne', sub: publishable ? 'Visible sur cardiolife.tn' : 'Fiche incomplète' },
                { id: 'archived', icon: Archive, label: 'Archivé', sub: 'Retiré, conservé ici' },
              ].map(o => {
                const Icon = o.icon
                const blocked = o.id === 'published' && !publishable
                return (
                  <button key={o.id} type="button" disabled={readOnly || blocked}
                    className={`cm-pub-opt${form.status === o.id ? ' cm-pub-opt--on' : ''} cm-pub-opt--${o.id}`}
                    onClick={() => (isNew ? set('status', o.id) : save({ status: o.id }))}>
                    <Icon size={15} />
                    <span><strong>{o.label}</strong><small>{o.sub}</small></span>
                    {form.status === o.id && <Check size={14} className="cm-pub-check" />}
                  </button>
                )
              })}
            </div>
            {form.publishedAt && <p className="cm-side-note">En ligne depuis le {formatDate(form.publishedAt)}</p>}
          </div>

          {/* Complétude */}
          <div className="cm-card">
            <div className="cm-quality-head">
              <h3 className="cm-card-title">Qualité de la fiche</h3>
              <span className={`cm-quality-score cm-quality-score--${score >= 80 ? 'good' : score >= 50 ? 'mid' : 'low'}`}>{score}%</span>
            </div>
            <div className={`cm-score-bar cm-score-bar--lg cm-score--${score >= 80 ? 'good' : score >= 50 ? 'mid' : 'low'}`}><span style={{ width: `${score}%` }} /></div>
            <ul className="cm-checks">
              {checks.map(c => (
                <li key={c.key} className={c.ok ? 'cm-check--ok' : c.required ? 'cm-check--req' : 'cm-check--opt'}>
                  {c.ok ? <Check size={13} /> : <X size={13} />}
                  {c.tab && !c.ok
                    ? <button type="button" onClick={() => setTab(c.tab)}>{c.label}</button>
                    : <span>{c.label}</span>}
                  {!c.ok && c.required && <em>obligatoire</em>}
                </li>
              ))}
            </ul>
          </div>

          {/* Organisation */}
          <fieldset className="cm-card" disabled={readOnly}>
            <h3 className="cm-card-title">Organisation</h3>
            <Field label="Catégorie">
              <select className={`form-input${!form.category ? ' form-input--warn' : ''}`} value={form.category} onChange={e => set('category', e.target.value)}>
                <option value="">— Choisir —</option>
                {categories.map(c => <option key={c._id} value={c._id}>{c.name.fr}</option>)}
              </select>
            </Field>
            <Field label="Marque">
              <input className="form-input" list="cm-brands" value={form.brand} onChange={e => set('brand', e.target.value)} placeholder="ZOLL, Cardiac Science…" />
              <datalist id="cm-brands">{brands.map(b => <option key={b} value={b} />)}</datalist>
            </Field>
            <div className="cm-row2">
              <Field label="Mode">
                <select className="form-input" value={form.mode} onChange={e => set('mode', e.target.value)}>
                  <option value="">—</option>
                  {Object.entries(MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Badge">
                <select className="form-input" value={form.badge} onChange={e => set('badge', e.target.value)}>
                  <option value="">Aucun</option>
                  {Object.entries(BADGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
            </div>
            <label className="cm-check-line">
              <input type="checkbox" checked={form.featured} onChange={e => set('featured', e.target.checked)} />
              Mettre en avant sur la page d’accueil
            </label>
          </fieldset>

          {/* Aperçu de la carte sur le site */}
          <div className="cm-card">
            <h3 className="cm-card-title">Aperçu sur le site</h3>
            <div className="cm-preview">
              <div className="cm-preview-img">
                {form.images[0] ? <img src={mediaSrc(form.images[0].path)} alt="" /> : <ImageOff size={28} />}
                {form.badge && <span className={`cm-badge cm-badge--${form.badge} cm-preview-badge`}>{BADGE_LABELS[form.badge]}</span>}
              </div>
              <div className="cm-preview-body">
                <span className="cm-preview-brand">{form.brand || 'Marque'}</span>
                <strong>{form.name.fr || 'Nom du produit'}</strong>
                <p>{form.summary.fr || 'L’accroche apparaît ici.'}</p>
                <div className="cm-preview-foot">
                  {category && <span>{category.name.fr}</span>}
                  <span className="cm-preview-price">
                    {form.price.mode === 'shown' && toMillimes(form.price.amount) > 0
                      ? `${formatAmount(toMillimes(form.price.amount))} DT`
                      : form.price.mode === 'quote' ? 'Sur devis' : ''}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Produit du stock */}
          <div className="cm-card">
            <h3 className="cm-card-title">Produit du stock</h3>
            {form.stockProduct
              ? (
                <div className="cm-stock-link">
                  <Package size={15} />
                  <div>
                    <Link to={`/stock/${form.stockProduct._id}`}>{form.stockProduct.name}</Link>
                    <small>{form.stockProduct.stock ?? 0} en stock{form.availability.mode === 'auto' ? ' · dispo. calculée' : ''}</small>
                  </div>
                  {rights.canEdit && <button type="button" className="cm-icon-btn" title="Délier" onClick={() => set('stockProduct', null)}><X size={14} /></button>}
                </div>
              )
              : <p className="cm-side-note">Fiche non reliée au stock. Reliez-la en l’important depuis le stock pour calculer la disponibilité.</p>}
          </div>
        </aside>
      </div>

      {confirmDelete && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setConfirmDelete(false)}>
          <div className="modal modal--sm">
            <div className="modal-header"><h2 className="modal-title">Supprimer cette fiche ?</h2></div>
            <div className="modal-body">
              <p>« {form.name.fr} » sera retirée du site et supprimée. Le produit du stock n’est pas touché.</p>
              {form.status === 'published' && <p className="cm-side-note">Astuce : « Archivé » la retire du site en la gardant ici.</p>}
            </div>
            <div className="modal-footer">
              <button className="btn btn--ghost" onClick={() => setConfirmDelete(false)}>Annuler</button>
              <button className="btn btn--danger" onClick={remove}><Trash2 size={14} /> Supprimer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ── Onglets ───────────────────────────────────────────────────── */

function GeneralTab({ form, set, lang }) {
  const fr = lang === 'fr'
  return (
    <div className="cm-grid">
      <Field label={`Nom du produit${fr ? '' : ' (anglais)'}`} counter={form.name[lang].length} max={160}>
        <input className="form-input cm-input-lg" value={form.name[lang]} onChange={e => set(`name.${lang}`, e.target.value)}
          placeholder={fr ? 'ZOLL AED 3' : form.name.fr || 'Product name'} autoFocus={!form.name.fr} />
      </Field>
      <Field label={`Accroche${fr ? '' : ' (anglais)'}`} counter={form.summary[lang].length} max={400}
        hint="Une phrase qui donne envie : affichée sur la carte du catalogue et en tête de fiche.">
        <textarea className="form-input form-textarea" rows={3} value={form.summary[lang]} onChange={e => set(`summary.${lang}`, e.target.value)}
          placeholder={fr ? 'Connecté, écran couleur et électrode unique adulte / enfant.' : form.summary.fr} />
      </Field>
      {fr && (
        <div className="cm-row2">
          <Field label="Référence" hint="Affichée sur la fiche, facultative.">
            <input className="form-input" value={form.reference} onChange={e => set('reference', e.target.value)} placeholder="20300-001" />
          </Field>
          <Field label="Adresse de la fiche" hint="Lettres minuscules, chiffres et tirets. Changer l’adresse casse les liens déjà partagés.">
            <div className="cm-slug">
              <span>/produit/</span>
              <input className="form-input" value={form.slug} onChange={e => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} placeholder="générée depuis le nom" />
            </div>
          </Field>
        </div>
      )}
      {!fr && <p className="cm-side-note">Les champs anglais vides reprennent le texte français sur la version anglaise du site.</p>}
    </div>
  )
}

function ContentTab({ form, set, lang }) {
  const ref = useRef(null)
  const value = form.description[lang]
  const highlights = form.highlights[lang]

  function insert(kind) {
    const ta = ref.current
    if (!ta) return
    const { selectionStart: s, selectionEnd: e } = ta
    const sel = value.slice(s, e)
    let before = value.slice(0, s)
    const after = value.slice(e)
    let text
    if (kind === 'bold') text = `**${sel || 'texte en gras'}**`
    else {
      const prefix = kind === 'h' ? '## ' : kind === 'ul' ? '- ' : '1. '
      const lines = (sel || (kind === 'h' ? 'Intertitre' : 'Élément')).split('\n')
      text = lines.map((l, i) => (kind === 'ol' ? `${i + 1}. ` : prefix) + l.replace(/^(##\s+|-\s+|\d+\.\s+)/, '')).join('\n')
      if (before && !before.endsWith('\n')) before += '\n'
    }
    const next = before + text + after
    set(`description.${lang}`, next)
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(before.length, before.length + text.length) })
  }

  return (
    <div className="cm-grid">
      <div className="cm-desc">
        <div className="cm-desc-edit">
          <div className="cm-desc-toolbar">
            <button type="button" onClick={() => insert('h')} title="Intertitre"><Heading2 size={15} /></button>
            <button type="button" onClick={() => insert('bold')} title="Gras"><Bold size={15} /></button>
            <button type="button" onClick={() => insert('ul')} title="Liste à puces"><List size={15} /></button>
            <button type="button" onClick={() => insert('ol')} title="Liste numérotée"><ListOrdered size={15} /></button>
            <span className="cm-desc-help">## intertitre · **gras** · - puce · 1. étape</span>
          </div>
          <textarea ref={ref} className="cm-desc-input" value={value} onChange={e => set(`description.${lang}`, e.target.value)}
            placeholder={lang === 'fr' ? 'Décrivez le produit : présentation, performances, entretien…' : form.description.fr ? 'English description (French is shown while empty)' : ''} />
        </div>
        <div className="cm-desc-preview">
          <span className="cm-desc-preview-label">Aperçu</span>
          {value.trim() ? <RichText text={value} className="cm-rich" /> : <p className="cm-side-note">L’aperçu de la description s’affiche ici.</p>}
        </div>
      </div>

      <Field label="Points forts" hint="3 à 5 arguments courts, affichés avec une coche à côté du bouton « Demander un devis ».">
        <div className="cm-list-edit">
          {highlights.map((h, i) => (
            <div key={i} className="cm-list-row">
              <Check size={14} className="cm-list-check" />
              <input className="form-input" value={h} maxLength={160}
                onChange={e => set(`highlights.${lang}`, list => list.map((x, j) => (j === i ? e.target.value : x)))} />
              <button type="button" className="cm-icon-btn" onClick={() => set(`highlights.${lang}`, list => list.filter((_, j) => j !== i))}><X size={14} /></button>
            </div>
          ))}
          {highlights.length < 10 && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => set(`highlights.${lang}`, list => [...list, ''])}>
              <Plus size={13} /> Ajouter un point fort
            </button>
          )}
        </div>
      </Field>
    </div>
  )
}

function MediaTab({ form, set }) {
  const [uploading, setUploading] = useState(0)
  const [over, setOver] = useState(false)
  const imgInput = useRef(null)
  const docInput = useRef(null)

  async function send(files, kind) {
    const list = [...files]
    setUploading(n => n + list.length)
    for (const file of list) {
      try {
        const r = await uploadCommerceMedia(file)
        if (r.kind === 'image') {
          if (kind === 'document') toast.warn(`${file.name} est une image : ajoutée à la galerie.`)
          set('images', imgs => (imgs.length >= 12 ? imgs : [...imgs, { path: r.path, alt: form.name.fr }]))
        } else {
          set('documents', docs => [...docs, { path: r.path, name: file.name.replace(/\.pdf$/i, ''), kind: 'datasheet' }])
        }
      } catch (err) {
        toast.error(`${file.name} : ${formatApiError(err)}`)
      } finally {
        setUploading(n => n - 1)
      }
    }
  }

  const move = (i, d) => set('images', imgs => {
    const n = [...imgs]
    const j = i + d
    if (j < 0 || j >= n.length) return n;
    [n[i], n[j]] = [n[j], n[i]]
    return n
  })

  return (
    <div className="cm-grid">
      <div>
        <div className="cm-section-head">
          <h4>Images <small>{form.images.length}/12 · la première est l’image principale</small></h4>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => imgInput.current?.click()}><ImagePlus size={14} /> Ajouter</button>
          <input ref={imgInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden
            onChange={e => { send(e.target.files, 'image'); e.target.value = '' }} />
        </div>
        <div className={`cm-gallery${over ? ' cm-gallery--over' : ''}`}
          onDragOver={e => { e.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); setOver(false); send(e.dataTransfer.files, 'image') }}>
          {form.images.map((img, i) => (
            <div key={img.path} className={`cm-tile${i === 0 ? ' cm-tile--main' : ''}`}>
              <img src={mediaSrc(img.path)} alt={img.alt} />
              {i === 0 && <span className="cm-tile-tag">Principale</span>}
              <div className="cm-tile-actions">
                <button type="button" title="Avancer" disabled={i === 0} onClick={() => move(i, -1)}><ChevronLeft size={14} /></button>
                {i > 0 && <button type="button" title="Image principale" onClick={() => set('images', imgs => [imgs[i], ...imgs.filter((_, j) => j !== i)])}><Star size={13} /></button>}
                <button type="button" title="Reculer" disabled={i === form.images.length - 1} onClick={() => move(i, 1)}><ChevronRight size={14} /></button>
                <button type="button" title="Retirer" className="cm-tile-del" onClick={() => set('images', imgs => imgs.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
              </div>
              <input className="cm-tile-alt" value={img.alt} placeholder="Texte alternatif"
                onChange={e => set('images', imgs => imgs.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} />
            </div>
          ))}
          {form.images.length < 12 && (
            <button type="button" className="cm-drop" onClick={() => imgInput.current?.click()}>
              {uploading ? <span className="spinner" /> : <ImagePlus size={22} />}
              <span>{uploading ? 'Envoi…' : 'Glissez des images ici'}</span>
              <small>JPG, PNG ou WebP · 8 Mo max</small>
            </button>
          )}
        </div>
      </div>

      <div>
        <div className="cm-section-head">
          <h4>Documents <small>fiches techniques, notices, certificats (PDF)</small></h4>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => docInput.current?.click()}><FileUp size={14} /> Ajouter un PDF</button>
          <input ref={docInput} type="file" accept="application/pdf" multiple hidden
            onChange={e => { send(e.target.files, 'document'); e.target.value = '' }} />
        </div>
        {form.documents.length === 0 && <p className="cm-side-note">Aucun document. Une fiche technique rassure les acheteurs professionnels.</p>}
        <div className="cm-docs">
          {form.documents.map((d, i) => (
            <div key={d.path} className="cm-doc">
              <FileText size={16} />
              <input className="form-input" value={d.name} maxLength={120}
                onChange={e => set('documents', docs => docs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <select className="form-input" value={d.kind}
                onChange={e => set('documents', docs => docs.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))}>
                {Object.entries(DOCUMENT_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <a className="cm-icon-btn" href={mediaSrc(d.path)} target="_blank" rel="noreferrer" title="Ouvrir"><ExternalLink size={14} /></a>
              <button type="button" className="cm-icon-btn" title="Retirer" onClick={() => set('documents', docs => docs.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function SpecsTab({ form, set, lang }) {
  const fr = lang === 'fr'
  const used = new Set(form.specs.map(s => s.label.fr))
  const update = (i, key, value) => set('specs', specs => specs.map((s, j) => (j === i ? { ...s, [key]: { ...s[key], [lang]: value } } : s)))
  const move = (i, d) => set('specs', specs => {
    const n = [...specs]; const j = i + d
    if (j < 0 || j >= n.length) return n;
    [n[i], n[j]] = [n[j], n[i]]
    return n
  })

  return (
    <div className="cm-grid">
      <p className="cm-side-note">Le tableau technique de la fiche : une ligne par caractéristique, dans l’ordre d’affichage.</p>
      {form.specs.length > 0 && (
        <div className="cm-specs">
          <div className="cm-specs-head"><span /><span>Caractéristique</span><span>Valeur</span><span /></div>
          {form.specs.map((s, i) => (
            <div key={i} className="cm-spec">
              <div className="cm-spec-move">
                <button type="button" disabled={i === 0} onClick={() => move(i, -1)} title="Monter"><GripVertical size={14} /></button>
              </div>
              <input className="form-input" value={s.label[lang]} placeholder={fr ? 'Énergie de choc' : s.label.fr} onChange={e => update(i, 'label', e.target.value)} />
              <input className="form-input" value={s.value[lang]} placeholder={fr ? '150 à 354 J' : s.value.fr} onChange={e => update(i, 'value', e.target.value)} />
              <button type="button" className="cm-icon-btn" title="Retirer" onClick={() => set('specs', specs => specs.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      )}
      {fr && (
        <div className="cm-suggest">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('specs', specs => [...specs, { label: L(), value: L() }])}>
            <Plus size={13} /> Ajouter une ligne
          </button>
          {SPEC_SUGGESTIONS.filter(sg => !used.has(sg)).map(sg => (
            <button key={sg} type="button" className="cm-chip" onClick={() => set('specs', specs => [...specs, { label: { fr: sg, en: '' }, value: L() }])}>
              + {sg}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function PriceTab({ form, set }) {
  const amount = toMillimes(form.price.amount)
  const compare = toMillimes(form.price.compareAt)
  return (
    <div className="cm-grid">
      <Field label="Affichage du prix">
        <div className="cm-seg">
          {Object.entries(PRICE_MODE_LABELS).map(([k, v]) => (
            <button key={k} type="button" className={`cm-seg-btn${form.price.mode === k ? ' cm-seg-btn--on' : ''}`} onClick={() => set('price.mode', k)}>{v}</button>
          ))}
        </div>
        <p className="form-hint">
          {form.price.mode === 'quote' && 'Le site affiche « Sur devis » et le bouton de demande de devis.'}
          {form.price.mode === 'shown' && 'Le prix TTC est affiché sur la carte et sur la fiche.'}
          {form.price.mode === 'hidden' && 'Aucun prix ni mention : seul le bouton de contact reste.'}
        </p>
      </Field>
      {form.price.mode === 'shown' && (
        <div className="cm-row2">
          <Field label="Prix public TTC (DT)">
            <input className={`form-input cm-input-money${!(amount > 0) ? ' form-input--warn' : ''}`} inputMode="decimal" value={form.price.amount}
              onChange={e => set('price.amount', e.target.value)} placeholder="3 500,000" />
          </Field>
          <Field label="Prix barré TTC (DT)" hint={compare > 0 && compare <= amount ? 'Doit être supérieur au prix pour s’afficher.' : 'Facultatif : ancien prix, affiché barré.'}>
            <input className="form-input cm-input-money" inputMode="decimal" value={form.price.compareAt}
              onChange={e => set('price.compareAt', e.target.value)} placeholder="—" />
          </Field>
        </div>
      )}
      <div className="cm-row2">
        <Field label="Disponibilité">
          <select className="form-input" value={form.availability.mode} onChange={e => set('availability.mode', e.target.value)}>
            {Object.entries(AVAILABILITY_LABELS).map(([k, v]) => (
              <option key={k} value={k} disabled={k === 'auto' && !form.stockProduct}>{v}{k === 'auto' && !form.stockProduct ? ' (fiche non reliée)' : ''}</option>
            ))}
          </select>
          <p className="form-hint">
            {form.availability.mode === 'auto'
              ? `« En stock » tant qu’il en reste (${form.stockProduct?.stock ?? 0} actuellement), sinon « Sur commande ». La quantité n’est jamais affichée.`
              : 'Le statut affiché sur la fiche.'}
          </p>
        </Field>
        {(form.availability.mode === 'on_order' || form.availability.mode === 'auto') && (
          <Field label="Délai sur commande" hint="Affiché quand le produit est sur commande.">
            <input className="form-input" value={form.availability.leadTime} maxLength={60}
              onChange={e => set('availability.leadTime', e.target.value)} placeholder="5 à 10 jours ouvrés" />
          </Field>
        )}
      </div>
    </div>
  )
}

function RelatedTab({ form, set, selfId }) {
  const [all, setAll] = useState(null)
  const [q, setQ] = useState('')
  useEffect(() => { listCatalogProducts().then(r => setAll(r.items)).catch(() => setAll([])) }, [])
  const chosen = new Set(form.related.map(r => r._id))
  const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  const options = (all || []).filter(p => p._id !== selfId && !chosen.has(p._id) && (!q || fold(`${p.name.fr} ${p.brand}`).includes(fold(q)))).slice(0, 30)

  return (
    <div className="cm-grid">
      <p className="cm-side-note">
        Proposés en bas de la fiche : consommables d’un défibrillateur, armoire adaptée, sacoche…
        Sans choix, le site montre les produits de la même catégorie.
      </p>
      <div className="cm-related">
        {form.related.map(r => (
          <div key={r._id} className="cm-related-item">
            <span className="cm-thumb cm-thumb--sm">{r.images?.[0] || r.image ? <img src={mediaSrc(r.images?.[0]?.path || r.image)} alt="" /> : <ImageOff size={13} />}</span>
            <span>{r.name?.fr}</span>
            {r.status !== 'published' && <em>hors ligne</em>}
            <button type="button" className="cm-icon-btn" onClick={() => set('related', list => list.filter(x => x._id !== r._id))}><X size={14} /></button>
          </div>
        ))}
        {form.related.length === 0 && <p className="cm-side-note">Aucun produit associé choisi.</p>}
      </div>
      {form.related.length < 12 && (
        <div className="cm-picker">
          <div className="search-wrap">
            <Search size={15} className="search-icon" />
            <input className="search-input" placeholder="Ajouter un produit associé…" value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <div className="cm-picker-list">
            {!all && <span className="spinner" />}
            {options.map(p => (
              <button key={p._id} type="button" className="cm-picker-item"
                onClick={() => set('related', list => [...list, { _id: p._id, name: p.name, image: p.image, status: p.status }])}>
                <span className="cm-thumb cm-thumb--sm">{p.image ? <img src={mediaSrc(p.image)} alt="" /> : <ImageOff size={13} />}</span>
                <span>{p.name.fr}<small>{p.brand}</small></span>
                <Link2 size={13} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SeoTab({ form, set, lang }) {
  const title = form.seo.title[lang] || form.name[lang] || form.name.fr
  const desc = form.seo.description[lang] || form.summary[lang] || form.summary.fr
  return (
    <div className="cm-grid">
      <div className="cm-serp">
        <span className="cm-serp-url">cardiolife.tn › produit › {form.slug || '…'}</span>
        <span className="cm-serp-title">{title || 'Titre de la page'} | Cardio Life</span>
        <span className="cm-serp-desc">{desc || 'Description affichée dans les résultats de recherche.'}</span>
      </div>
      <Field label="Titre pour Google" counter={form.seo.title[lang].length} max={70} hint="Vide : le nom du produit.">
        <input className="form-input" value={form.seo.title[lang]} maxLength={70} onChange={e => set(`seo.title.${lang}`, e.target.value)} placeholder={form.name[lang] || form.name.fr} />
      </Field>
      <Field label="Description pour Google" counter={form.seo.description[lang].length} max={170} hint="Vide : l’accroche. Idéalement 120 à 160 caractères.">
        <textarea className="form-input form-textarea" rows={3} maxLength={170} value={form.seo.description[lang]}
          onChange={e => set(`seo.description.${lang}`, e.target.value)} placeholder={form.summary[lang] || form.summary.fr} />
      </Field>
      {form.legacy?.slug && (
        <p className="cm-side-note">
          Ancienne adresse WordPress <code>/product/{form.legacy.slug}/</code> : à rediriger vers cette fiche pour garder le référencement.
        </p>
      )}
    </div>
  )
}
