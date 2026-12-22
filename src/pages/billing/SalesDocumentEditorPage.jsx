import { useState, useEffect, useCallback, useRef, Fragment } from 'react'
import { useParams, useNavigate, useSearchParams, Navigate, useBlocker } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  ArrowLeft, Save, Plus, Minus, Trash2, Pencil, AlertTriangle, GripVertical, AlignLeft,
  StickyNote, ScrollText, Lock, X, Settings2,
  Package, Truck, ExternalLink,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { billingRights } from '../../lib/access'
import {
  getDocument, createDocument, updateDocument, previewDocument, getBillingSettings,
  getBillingClient, quickCreateClient, KIND_LABELS, formatApiError,
} from '../../api/billing'
import {
  formatAmount, toMillimes, millimesToInput, parseNumber, numberToInput, toDateInput,
} from '../../lib/money'
import { useDebouncedValue } from '../../hooks/useInfiniteList'
import ClientBillingModal from '../../components/billing/ClientBillingModal'
import LineLabelInput, { MentionTextarea } from '../../components/billing/LineLabelInput'
import QuickClientModal from '../../components/billing/QuickClientModal'
import ClientTypePicker from '../../components/billing/ClientTypePicker'
import DocDefaultsModal from '../../components/billing/DocDefaultsModal'
import SerialPicker from '../../components/billing/SerialPicker'
import './billing.css'

// Site d'un client préparé, pas encore créé : remplacé par le vrai à l'enregistrement.
const PENDING_SITE = '__pending_site__'

let keySeq = 0
const newKey = () => `l${++keySeq}`

const blankItem = taxRate => ({
  key: newKey(), type: 'item', label: '', description: '', showDesc: false,
  reference: '', product: null, unit: '', quantity: '1', unitPrice: '', discountPct: '', taxRate, serials: [],
})

/** Ce qu'une fiche du catalogue apporte à une ligne : libellé, référence,
    prix de vente et description (contenu du pack, ou texte de la fiche produit). */
function catalogLinePatch(entry, source) {
  // Contenu d'un pack : une ligne par produit ou service, précédée d'un tiret.
  const description = source === 'pack' ? entry.content.map(c => `- ${c}`).join('\n') : (entry.description || '')
  return {
    label: entry.name,
    reference: source === 'product' ? (entry.reference || '') : '',
    product: source === 'product' ? entry._id : null,
    unitPrice: millimesToInput(entry.unitPrice),
    description,
    showDesc: !!description,
    serials: [],   // autre produit : les n° choisis ne valent plus
  }
}

/** Ligne du serveur → ligne de saisie (montants en texte, en dinars). */
function hydrateLine(l) {
  return {
    key: newKey(),
    type: l.type || 'item',
    label: l.label || '',
    description: l.description || '',
    showDesc: !!l.description,
    reference: l.reference || '',
    product: l.product || null,
    unit: l.unit || '',
    quantity: numberToInput(l.quantity) || '1',
    unitPrice: millimesToInput(l.unitPrice),
    discountPct: numberToInput(l.discountPct),
    taxRate: l.taxRate ?? 19,
    serials: l.serials || [],
  }
}

/** Ligne de saisie → ligne envoyée au serveur. */
function lineToPayload(l) {
  if (l.type !== 'item') return { type: l.type, label: l.label, description: l.description }
  return {
    type: 'item',
    label: l.label,
    description: l.description,
    reference: l.reference,
    product: l.product || undefined,
    unit: l.unit,
    quantity: parseNumber(l.quantity),
    unitPrice: toMillimes(l.unitPrice),
    discountPct: parseNumber(l.discountPct),
    taxRate: Number(l.taxRate),
    serials: l.serials || [],
  }
}

/* ── Saisie : nombre lisible ? ── */
const readNum = v => {
  if (v === '' || v == null) return null
  const n = Number(String(v).replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}
const isEmptyItem = l => l.type === 'item' && !l.label.trim() && !(toMillimes(l.unitPrice) > 0)

/**
 * Vérifie la saisie avant l'envoi. Renvoie { clé: message } ; les clés de
 * ligne sont `<key>:<champ>`. Les lignes entièrement vides sont ignorées.
 */
/** Remise globale envoyée au serveur : en pourcentage ou en montant HT, jamais les deux. */
const discountPayload = form => (form.discountMode === 'amount'
  ? { globalDiscountPct: 0, globalDiscountAmount: toMillimes(form.globalDiscountAmount) || 0 }
  : { globalDiscountPct: parseNumber(form.globalDiscountPct), globalDiscountAmount: 0 })

function validate({ client, form, lines, kind, extras }) {
  const e = {}
  if (!client?._id && !client?.pending) e.client = 'Choisissez un client ou un prospect.'
  if (!form.issueDate) e.issueDate = 'Date requise.'
  if (kind === 'quote' && form.showValidity) {
    if (!form.validUntil) e.validUntil = 'Date requise, ou masquez la validité.'
    else if (form.issueDate && form.validUntil < form.issueDate) e.validUntil = 'Antérieure à la date du devis.'
  }
  if (kind === 'invoice') {
    const d = readNum(form.paymentDays)
    if (d === null || Number.isNaN(d) || d < 0 || d > 365 || !Number.isInteger(d)) e.paymentDays = 'Entre 0 et 365 jours.'
  }
  if (form.discountMode === 'amount') {
    const a = readNum(form.globalDiscountAmount)
    if (Number.isNaN(a) || a < 0) e.discount = 'Montant invalide.'
  } else {
    const p = readNum(form.globalDiscountPct)
    if (Number.isNaN(p) || p < 0 || p > 100) e.discount = 'Entre 0 et 100 %.'
  }
  for (const l of lines) {
    if (l.type !== 'item') continue
    if (isEmptyItem(l)) continue
    if (!l.label.trim()) e[`${l.key}:label`] = 'Désignation requise.'
    const q = readNum(l.quantity)
    if (q === null || Number.isNaN(q) || q <= 0) e[`${l.key}:quantity`] = 'Quantité invalide.'
    const p = readNum(l.unitPrice)
    if (Number.isNaN(p) || p < 0) e[`${l.key}:unitPrice`] = 'Prix invalide.'
    const d = readNum(l.discountPct)
    if (Number.isNaN(d) || d < 0 || d > 100) e[`${l.key}:discountPct`] = 'Entre 0 et 100.'
  }
  return e
}

const kindFromParam = k => (['quote', 'deliveryNote'].includes(k) ? k : 'invoice')

/* Blocs facultatifs sous les lignes. */
const EXTRAS = [
  { id: 'notes',         icon: StickyNote, label: 'Notes',        hint: 'Imprimées sous les lignes', placeholder: 'Délai de livraison, garantie…' },
  { id: 'terms',         icon: ScrollText, label: 'Conditions',   hint: 'Imprimées en bas du document', placeholder: 'Conditions de vente, de paiement…' },
  { id: 'internalNotes', icon: Lock,       label: 'Note interne', hint: 'Jamais imprimée', placeholder: 'Visible seulement dans CardioTrack' },
]

/* ── Page ─────────────────────────────────────────────────────── */

export default function SalesDocumentEditorPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = billingRights(user)
  const isEdit = !!id

  // Numéro du devis dont ce brouillon est la nouvelle version (vide sinon).
  const [docNumber, setDocNumber] = useState('')
  const [kind, setKind]         = useState(kindFromParam(params.get('kind')))
  const [loading, setLoading]   = useState(true)
  const [saving, setSaving]     = useState(false)
  const [settings, setSettings] = useState(null)

  const [client, setClient]       = useState(null)   // { _id, name }
  const [clientCtx, setClientCtx] = useState(null)   // { client, sites }
  const [billingModal, setBillingModal] = useState(false)
  const [defaultsModal, setDefaultsModal] = useState(false)
  // Création rapide (fenêtre) : nouveau site { mode: 'site' } ou nouveau
  // destinataire { mode: 'client', prospect, name }.
  const [quick, setQuick] = useState(null)
  // Nouveau client ou prospect préparé dans le brouillon : créé seulement à
  // l'enregistrement, pour qu'un brouillon abandonné ne laisse rien derrière lui.
  const [pendingClient, setPendingClient] = useState(null)

  const [form, setForm] = useState({
    site: '', subject: '', reference: '', issueDate: toDateInput(new Date()),
    showValidity: true, validUntil: '', showTaxTotals: true,
    paymentDays: '', vatExempt: false, showPrices: false, globalDiscountPct: '', discountMode: 'pct', globalDiscountAmount: '', stamp: '', notes: '', terms: '', internalNotes: '',
  })
  // Blocs facultatifs affichés : notes, conditions, note interne.
  const [extras, setExtras] = useState({ notes: false, terms: false, internalNotes: false })
  const [lines, setLines]     = useState([])
  const [preview, setPreview] = useState(null)
  const [errors, setErrors]   = useState({})

  /* Modifications non enregistrées : photo de la saisie une fois la page
     chargée, comparée à l'état courant. */
  const snapshot = () => JSON.stringify({ c: client?._id || (client?.pending ? `new:${client.name}` : null), form, lines, extras })
  const baseline = useRef(null)
  const leaving  = useRef(false)   // enregistrement réussi : on part sans demander
  useEffect(() => { if (!loading && baseline.current === null) baseline.current = snapshot() }, [loading]) // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = !loading && baseline.current !== null && baseline.current !== snapshot()

  // Navigation dans l'appli : fenêtre de confirmation.
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname)
  // Fermeture ou rechargement de l'onglet : confirmation du navigateur.
  useEffect(() => {
    if (!dirty) return undefined
    const warn = e => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const clearError = k => setErrors(e => (e[k] ? (({ [k]: _, ...rest }) => rest)(e) : e))
  const setField = (k, v) => { setForm(f => ({ ...f, [k]: v })); clearError(k) }
  const defaultRate = settings?.defaultTaxRate ?? 19

  /** Timbre des réglages pour ce type de document, en millimes. */
  const stampDefault = (s, k) => (k === 'invoice' || (k === 'quote' && s?.stampOnQuotes) ? (s?.stampDuty || 0) : 0)

  /** Valeurs d'un nouveau document, d'après le modèle enregistré. */
  function templateValues(s, k) {
    const d = s.docDefaults?.[k] || {}
    const showValidity = k === 'quote' ? d.showValidity !== false : true
    const valid = new Date()
    valid.setDate(valid.getDate() + (s.quoteValidityDays || 30))
    return {
      paymentDays: s.paymentDays,
      showValidity,
      validUntil: k === 'quote' && showValidity ? toDateInput(valid) : '',
      terms: ({ quote: s.quoteTerms, invoice: s.invoiceTerms }[k]) || '',
      notes: d.notes || '',
      internalNotes: d.internalNotes || '',
      globalDiscountPct: numberToInput(d.globalDiscountPct),
      stamp: millimesToInput(stampDefault(s, k)),
    }
  }

  const extrasFor = f => ({
    notes: !!f.notes, terms: !!f.terms, internalNotes: !!f.internalNotes,
  })

  /* Chargement : réglages, puis document (édition) ou modèle (création). */
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const s = await getBillingSettings()
        if (!alive) return
        setSettings(s)
        if (isEdit) {
          const d = await getDocument(id)
          if (!alive) return
          if (d.status !== 'draft') { navigate(`/facturation/document/${d._id}`, { replace: true }); return }
          setKind(d.kind)
          setDocNumber(d.replaces?.number || '')
          setClient(d.client ? { _id: d.client._id, name: d.client.name } : null)
          const f = {
            site: d.site?._id || '',
            subject: d.subject || '', reference: d.reference || '',
            issueDate: toDateInput(d.issueDate),
            showValidity: d.showValidity !== false,
            validUntil: toDateInput(d.validUntil),
            showTaxTotals: d.showTaxTotals !== false,
            paymentDays: d.paymentDays ?? '', vatExempt: !!d.vatExempt, showPrices: !!d.showPrices,
            globalDiscountPct: numberToInput(d.globalDiscountPct),
            discountMode: d.globalDiscountAmount > 0 ? 'amount' : 'pct',
            globalDiscountAmount: d.globalDiscountAmount > 0 ? millimesToInput(d.globalDiscountAmount) : '',
            stamp: millimesToInput(d.stampOverride ?? stampDefault(s, d.kind)),
            notes: d.notes || '', terms: d.terms || '', internalNotes: d.internalNotes || '',
          }
          setForm(f)
          setExtras(extrasFor(f))
          setLines(d.lines.map(hydrateLine))
        } else {
          const k = kindFromParam(params.get('kind'))
          const t = templateValues(s, k)
          setForm(f => ({ ...f, ...t }))
          setExtras(extrasFor(t))
          // Une ligne vide d'office : on tape directement la désignation.
          setLines([blankItem(s.defaultTaxRate)])
          const preset = params.get('client')
          if (preset) {
            const ctx = await getBillingClient(preset).catch(() => null)
            if (ctx && alive) applyClient({ _id: ctx.client._id, name: ctx.client.name }, ctx, s)
          }
        }
      } catch (err) {
        toast.error(formatApiError(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  /* Contexte du client choisi : sites et coordonnées de facturation. */
  useEffect(() => {
    if (client?.pending) return   // contexte construit à partir de la fiche préparée
    if (!client?._id) { setClientCtx(null); return }
    if (clientCtx?.client?._id === client._id) return
    getBillingClient(client._id).then(setClientCtx).catch(err => toast.error(formatApiError(err)))
  }, [client?._id]) // eslint-disable-line react-hooks/exhaustive-deps

  function applyClient(c, ctx, s = settings) {
    setClient(c)
    clearError('client')
    if (ctx) setClientCtx(ctx)
    const b = ctx?.client?.billing || {}
    setForm(f => ({
      ...f,
      site: '',
      vatExempt: !!b.vatExempt,
      paymentDays: b.paymentDays ?? s?.paymentDays ?? f.paymentDays,
    }))
  }

  async function chooseClient(c) {
    const ctx = await getBillingClient(c._id).catch(err => { toast.error(formatApiError(err)); return null })
    applyClient({ _id: c._id, name: c.name }, ctx)
  }

  /* Aperçu des montants, recalculé par le serveur pendant la saisie. */
  const previewInput = useDebouncedValue(JSON.stringify({
    kind,
    lines: lines.map(lineToPayload),
    vatExempt: form.vatExempt,
    ...discountPayload(form),
    stampDuty: toMillimes(form.stamp),
  }), 250)
  useEffect(() => {
    if (loading) return
    let alive = true
    previewDocument(JSON.parse(previewInput))
      .then(p => { if (alive) setPreview(p) })
      .catch(() => {})
    return () => { alive = false }
  }, [previewInput, loading])

  /* ── Lignes ── */
  const updateLine = (key, patch) => {
    setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)))
    Object.keys(patch).forEach(f => clearError(`${key}:${f}`))
  }
  const removeLine = key => setLines(ls => ls.filter(l => l.key !== key))
  const addLine = () => setLines(ls => [...ls, blankItem(defaultRate)])

  /* DAE désigné par « @ » sur chaque ligne : partagé par sa désignation et sa
     description, le « @ » suivant propose d'emblée ses informations. */
  const [parcSel, setParcSel] = useState({})
  const selectionOf = key => [parcSel[key] || null, id => setParcSel(s => ({ ...s, [key]: id }))]
  // Le parc à plat, pour les mentions « @ » de la désignation ; le site du document d'abord.
  const parcList = (clientCtx?.sites || [])
    .slice().sort((a, b) => (String(a._id) === String(form.site) ? -1 : String(b._id) === String(form.site) ? 1 : 0))
    .flatMap(s => (s.deas || []).map(d => ({ ...d, siteName: s.name })))

  /* Glisser-déposer : `dragArmed` = poignée pressée (la ligne devient
     déplaçable), `dragKey` = ligne déplacée, `dropAt` = où elle tombera. */
  const [dragArmed, setDragArmed] = useState(null)
  const [dragKey, setDragKey]     = useState(null)
  const [dropAt, setDropAt]       = useState(null)   // { key, pos: 'before' | 'after' }
  const endDrag = () => { setDragArmed(null); setDragKey(null); setDropAt(null) }
  const dropLine = (targetKey, pos) => {
    if (dragKey && dragKey !== targetKey) {
      setLines(ls => {
        const moving = ls.find(l => l.key === dragKey)
        const rest = ls.filter(l => l.key !== dragKey)
        const at = rest.findIndex(l => l.key === targetKey) + (pos === 'after' ? 1 : 0)
        return [...rest.slice(0, at), moving, ...rest.slice(at)]
      })
    }
    endDrag()
  }

  /* ── Blocs facultatifs ── */
  const showExtra = k => setExtras(x => ({ ...x, [k]: true }))
  const hideExtra = k => {
    setExtras(x => ({ ...x, [k]: false }))
    setField(k, '')
  }

  /* ── Enregistrement ── */
  const save = useCallback(async () => {
    const errs = validate({ client, form, lines, kind, extras })
    setErrors(errs)
    const n = Object.keys(errs).length
    if (n) {
      toast.error(errs.client && n === 1 ? errs.client : `${n} champ${n > 1 ? 's' : ''} à corriger.`)
      // Amène le premier champ en erreur à l'écran.
      setTimeout(() => document.querySelector('.bl-is-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0)
      return
    }
    setSaving(true)

    // Client ou prospect préparé : créé maintenant, juste avant le brouillon.
    // Il est ensuite sélectionné, pour qu'un nouvel essai ne le crée pas deux fois.
    let clientId = client._id
    let siteId = form.site || null
    if (client.pending) {
      try {
        const created = await quickCreateClient(pendingClient)
        clientId = created.client._id
        if (siteId === PENDING_SITE) siteId = created.sites[0]?._id || null
        setPendingClient(null)
        applyClient({ _id: clientId, name: created.client.name }, created)
        if (siteId) setForm(f => ({ ...f, site: siteId }))
      } catch (err) {
        toast.error(formatApiError(err))
        setSaving(false)
        return
      }
    }

    const isQuote = kind === 'quote'
    const payload = {
      kind,
      client: clientId,
      site: siteId,
      subject: form.subject, reference: form.reference,
      issueDate: form.issueDate || null,
      showValidity: isQuote ? form.showValidity : undefined,
      validUntil: isQuote ? (form.showValidity ? form.validUntil || null : null) : undefined,
      showTaxTotals: isQuote ? form.showTaxTotals : undefined,
      paymentDays: form.paymentDays === '' ? undefined : Number(form.paymentDays),
      vatExempt: form.vatExempt,
      showPrices: kind === 'deliveryNote' ? form.showPrices : undefined,
      ...discountPayload(form),
      // Timbre : gardé seulement s'il diffère des réglages (null = celui des réglages).
      stampDuty: toMillimes(form.stamp) === stampDefault(settings, kind) ? null : toMillimes(form.stamp),
      notes: extras.notes ? form.notes : '',
      terms: extras.terms ? form.terms : '',
      internalNotes: extras.internalNotes ? form.internalNotes : '',
      // Les lignes entièrement vides ne partent pas.
      lines: lines
        .filter(l => !isEmptyItem(l))
        .filter(l => l.type === 'item' || l.label.trim())
        .map(lineToPayload),
    }
    try {
      const saved = isEdit ? await updateDocument(id, payload) : await createDocument(payload)
      toast.success('Brouillon enregistré.')
      leaving.current = true
      navigate(`/facturation/document/${saved._id}`, { replace: true })
    } catch (err) {
      toast.error(formatApiError(err))
      setSaving(false)
    }
  }, [client, pendingClient, form, lines, kind, extras, settings, isEdit, id, navigate, docNumber])

  // Ctrl+S enregistre.
  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!saving) save() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [save, saving])

  // Aucun droit d'écriture : rien à faire ici.
  if (!rights.canEdit && !rights.canEditInvoices) return <Navigate to="/factures" replace />
  if (loading) return <div className="page-content"><div className="table-loading"><span className="spinner" /></div></div>
  /* Le document chargé dit quel droit il demande : facture / avoir, ou devis / BL. */
  if (!rights.canEditKind(kind)) {
    toast.error('Vous n\'avez pas le droit de modifier ce type de document.', { toastId: 'kind-right' })
    return <Navigate to={isEdit ? `/facturation/document/${id}` : '/factures'} replace />
  }

  const totals = preview?.totals
  const rates  = settings?.taxRates || [{ rate: 19, label: 'TVA 19 %' }]
  const billing = clientCtx?.client?.billing || {}
  const isCredit = kind === 'creditNote'
  const title = isEdit
    ? (docNumber ? `Nouvelle version de ${docNumber}` : `${KIND_LABELS[kind]} — brouillon`)
    : { quote: 'Nouveau devis', deliveryNote: 'Nouveau bon de livraison' }[kind] || 'Nouvelle facture'
  const isBL   = kind === 'deliveryNote'
  // BL non chiffré : ni prix ni totaux à l'écran, comme sur la feuille.
  const priced = !isBL || form.showPrices
  const span   = priced ? 7 : 2
  const serialsOf = key => lines.filter(x => x.key !== key).flatMap(x => x.serials || [])

  // Classe et message d'erreur d'un champ.
  const errCls = k => (errors[k] ? ' bl-is-error' : '')
  const errMsg = k => errors[k] && <span className="bl-field-error"><AlertTriangle size={11} /> {errors[k]}</span>

  return (
    <div className="page-content">
      <div className="page-header page-header--tight">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn btn--ghost btn--sm" onClick={() => navigate(-1)}><ArrowLeft size={14} /></button>
          <h1 className="page-title">{title}</h1>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {!isCredit && !isBL && (
            <button className="btn btn--ghost" onClick={() => setDefaultsModal(true)}
              title={`Valeurs reprises à chaque ${kind === 'quote' ? 'nouveau devis' : 'nouvelle facture'}`}>
              <Settings2 size={14} /> Modèle
            </button>
          )}
          <button className="btn btn--primary" onClick={save} disabled={saving} title="Ctrl + S">
            {saving ? <span className="login-btn-spinner" /> : <><Save size={14} /> Enregistrer le brouillon</>}
          </button>
        </div>
      </div>

      <div className="bl-ed">
        {/* ── Haut : client, paramètres et blocs facultatifs à gauche ; total à droite ── */}
        <div className="bl-ed-row">
          <div className="bl-ed-main">
          <div className={`bl-card${errCls('client')}`}>
            {errors.client && <div className="bl-client-error">{errMsg('client')}</div>}
            {client ? (
              <div className="bl-client-box">
                <div>
                  <div className="bl-client-name">
                    {/* Ouvre la fiche du client (ou du prospect) dans un nouvel onglet :
                        le devis en cours reste ouvert. */}
                    {client._id && !client.pending ? (
                      <a className="bl-client-link" target="_blank" rel="noreferrer"
                        href={clientCtx?.client?.prospect ? `/prospects/${client._id}` : `/clients/${client._id}`}
                        title="Ouvrir la fiche client dans un nouvel onglet">
                        {billing.legalName || client.name} <ExternalLink size={13} />
                      </a>
                    ) : (billing.legalName || client.name)}
                    {clientCtx?.client?.prospect && <span className="bl-prospect">Prospect</span>}
                    {client.pending && <span className="bl-pending">Nouveau · créé à l'enregistrement</span>}
                  </div>
                  <div className="bl-client-meta">
                    {billing.taxId ? `MF : ${billing.taxId}` : ''}
                    {billing.address ? `${billing.taxId ? '\n' : ''}${billing.address}` : ''}
                  </div>
                  {clientCtx && !billing.taxId && (
                    <div className="bl-warn"><AlertTriangle size={12} /> Matricule fiscal non renseigné</div>
                  )}
                  {billing.vatExempt && <div className="bl-client-meta">Exonéré de TVA</div>}
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                  {clientCtx && !client.pending && (
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setBillingModal(true)}>
                      <Pencil size={12} /> Coordonnées
                    </button>
                  )}
                  {!isCredit && (
                    <button type="button" className="btn btn--ghost btn--sm"
                      onClick={() => { setClient(null); setClientCtx(null); setPendingClient(null); setField('site', '') }}>Changer</button>
                  )}
                </div>
              </div>
            ) : (
              <ClientTypePicker
                invalid={!!errors.client}
                onPick={chooseClient}
                onCreate={(prospect, name) => setQuick({ mode: 'client', prospect, name })}
              />
            )}

            {client && (
              <div className="bl-field" style={{ marginTop: 14 }}>
                <label>Site d'intervention</label>
                <div className="bl-inline">
                  <select className="bl-input" value={form.site} onChange={e => setField('site', e.target.value)}>
                    <option value="">— Aucun —</option>
                    {(clientCtx?.sites || []).map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
                  </select>
                  <button type="button" className="bl-plus-btn" title="Nouveau site" disabled={!clientCtx || client.pending}
                    onClick={() => setQuick({ mode: 'site' })}>
                    <Plus size={15} />
                  </button>
                </div>
              </div>
            )}
            {/* Paramètres : barre compacte en bas de la carte */}
            <div className="bl-meta">
              <div className={`bl-meta-item${errCls('issueDate')}`}>
                <span className="bl-meta-label">Date {{ quote: 'du devis', deliveryNote: 'du bon' }[kind] || 'd\'émission'}</span>
                <input type="date" className="bl-input bl-meta-input" value={form.issueDate}
                  onChange={e => setField('issueDate', e.target.value)} />
                {errMsg('issueDate')}
              </div>
              {kind === 'quote' && (
                <div className={`bl-meta-item${errCls('validUntil')}`}>
                  <span className="bl-meta-label">Valable jusqu'au</span>
                  <div className="bl-meta-ctrl">
                    {form.showValidity ? (
                      <div className="bl-meta-date">
                        <input type="date" className="bl-input bl-meta-input" value={form.validUntil}
                          onChange={e => setField('validUntil', e.target.value)} />
                        <button type="button" className="bl-meta-x" title="Pas de date de validité sur ce devis"
                          onClick={() => { setField('showValidity', false); clearError('validUntil') }}>
                          <X size={13} />
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="bl-meta-add" title="Imprimer une date de validité"
                        onClick={() => {
                          setField('showValidity', true)
                          if (!form.validUntil) {
                            const d = new Date(form.issueDate || new Date())
                            d.setDate(d.getDate() + (settings?.quoteValidityDays || 30))
                            setForm(f => ({ ...f, validUntil: toDateInput(d) }))
                          }
                        }}>
                        <Plus size={13} /> Ajouter une date
                      </button>
                    )}
                  </div>
                  {errMsg('validUntil')}
                </div>
              )}
              {kind === 'invoice' && (
                <div className={`bl-meta-item${errCls('paymentDays')}`}>
                  <span className="bl-meta-label">Délai de paiement</span>
                  <div className="bl-meta-ctrl">
                    <input type="number" min={0} max={365} className="bl-input bl-input--num bl-meta-days"
                      value={form.paymentDays} onChange={e => setField('paymentDays', e.target.value)} />
                    <span className="bl-meta-off">jours</span>
                  </div>
                  {errMsg('paymentDays')}
                </div>
              )}
              <div className="bl-meta-item">
                <span className="bl-meta-label">Bon de commande</span>
                <input className="bl-input bl-meta-input bl-meta-ref" value={form.reference} maxLength={120}
                  placeholder="N° du client" title="Référence du bon de commande du client, imprimée sur le document"
                  onChange={e => setField('reference', e.target.value)} />
              </div>
              {isBL && (
                <div className="bl-meta-item">
                  <span className="bl-meta-label">Prix</span>
                  <div className="bl-meta-ctrl">
                    <label className="bl-switch" title="Imprimer les prix et totaux sur le bon de livraison">
                      <input type="checkbox" checked={form.showPrices} onChange={e => setField('showPrices', e.target.checked)} />
                      <span />
                    </label>
                    <span className={form.showPrices ? 'bl-meta-on' : 'bl-meta-off'}>{form.showPrices ? 'Chiffré' : 'Non chiffré'}</span>
                  </div>
                </div>
              )}
              {priced && <div className="bl-meta-item">
                <span className="bl-meta-label">TVA</span>
                <div className="bl-meta-ctrl">
                  <label className="bl-switch" title="Exonéré de TVA">
                    <input type="checkbox" checked={form.vatExempt} onChange={e => setField('vatExempt', e.target.checked)} />
                    <span />
                  </label>
                  <span className={form.vatExempt ? 'bl-meta-on' : 'bl-meta-off'}>{form.vatExempt ? 'Exonéré' : 'Applicable'}</span>
                </div>
              </div>}
              {kind === 'quote' && !form.vatExempt && (
                <div className="bl-meta-item">
                  <span className="bl-meta-label">Total TTC</span>
                  <div className="bl-meta-ctrl">
                    <label className="bl-switch" title="Imprimer la TVA, le timbre et le total TTC sur le devis ; sinon il s'arrête au total HT">
                      <input type="checkbox" checked={form.showTaxTotals} onChange={e => setField('showTaxTotals', e.target.checked)} />
                      <span />
                    </label>
                    <span className={form.showTaxTotals ? 'bl-meta-on' : 'bl-meta-off'}>{form.showTaxTotals ? 'Affiché' : 'HT seul'}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
          </div>

          {!priced ? (
          <div className="bl-card bl-total-card bl-bl-card">
            <div className="bl-card-title"><span><Truck size={15} /> Livraison</span></div>
            <div className="bl-bl-qty">
              <strong>{numberToInput(lines.filter(l => l.type === 'item').reduce((s, l) => s + (readNum(l.quantity) || 0), 0)) || 0}</strong>
              <span>article{lines.filter(l => l.type === 'item').reduce((s, l) => s + (readNum(l.quantity) || 0), 0) > 1 ? 's' : ''} à livrer</span>
            </div>
            <p className="bl-bl-hint">
              Bon non chiffré : seules les quantités sont imprimées. Le stock sort quand vous marquez le bon « livré ».
            </p>
          </div>
          ) : (
          <div className="bl-card bl-total-card">
            <div className="bl-card-title"><span>Total</span></div>
            {totals ? (
              <>
                <table className="bl-sum">
                  <tbody>
                    {/* Remise globale : une rangée comme les autres, valeur saisie à droite. */}
                    <tr className="bl-sum-input">
                      <th>
                        <span className="bl-disc-label">
                          Remise globale
                          <span className="bl-disc-mode" role="group" aria-label="Type de remise">
                            {[['pct', '%'], ['amount', 'DT']].map(([m, l]) => (
                              <button key={m} type="button" className={form.discountMode === m ? 'on' : ''}
                                title={m === 'pct' ? 'Remise en pourcentage' : 'Remise en montant HT'}
                                onClick={() => { setField('discountMode', m); clearError('discount') }}>{l}</button>
                            ))}
                          </span>
                        </span>
                      </th>
                      <td>
                        {form.discountMode === 'amount' ? (
                          <input className={`bl-cell bl-cell--num bl-sum-cell${errors.discount ? ' bl-cell--error' : ''}`}
                            inputMode="decimal" value={form.globalDiscountAmount} placeholder="0,000"
                            title={errors.discount || 'Montant HT déduit du document'}
                            onChange={e => { setField('globalDiscountAmount', e.target.value); clearError('discount') }} />
                        ) : (
                          <input className={`bl-cell bl-cell--num bl-sum-cell${errors.discount ? ' bl-cell--error' : ''}`}
                            inputMode="decimal" value={form.globalDiscountPct} placeholder="0"
                            title={errors.discount || 'Remise en pourcentage sur tout le document'}
                            onChange={e => { setField('globalDiscountPct', e.target.value); clearError('discount') }} />
                        )}
                      </td>
                    </tr>
                    {errors.discount && <tr><td colSpan={2} className="bl-sum-error">{errMsg('discount')}</td></tr>}
                    {!isCredit && !isBL && (
                      <tr className="bl-sum-input">
                        <th>Timbre fiscal</th>
                        <td>
                          <input className="bl-cell bl-cell--num bl-sum-cell" inputMode="decimal"
                            value={form.stamp} placeholder="0,000"
                            title={totals.stampDuty === 0 && toMillimes(form.stamp) > 0 ? 'Ajouté dès la première ligne' : 'Timbre fiscal de ce document (DT)'}
                            onChange={e => setField('stamp', e.target.value)} />
                        </td>
                      </tr>
                    )}
                    {totals.discountTotal > 0 && (
                      <>
                        <tr><th>Total HT brut</th><td>{formatAmount(totals.subtotalHT)}</td></tr>
                        <tr><th>Remises</th><td>− {formatAmount(totals.discountTotal)}</td></tr>
                      </>
                    )}
                    <tr><th>Total HT</th><td>{formatAmount(totals.netHT)}</td></tr>
                    {totals.taxes.map(t => (
                      <tr key={t.rate}><th>TVA {t.rate} %</th><td>{formatAmount(t.amount)}</td></tr>
                    ))}
                    <tr className="bl-sum-grand"><th>Total TTC</th><td>{formatAmount(totals.totalTTC)} DT</td></tr>
                  </tbody>
                </table>
                <div className="bl-words">{preview.amountInWords}</div>
              </>
            ) : <div className="table-loading"><span className="spinner" /></div>}
          </div>
          )}
        </div>

        {/* ── Lignes, en dernier et sur toute la largeur ── */}
        <div className="bl-card bl-lines-card">
          {lines.length === 0 ? (
            <div className="bl-lines-empty">
              <span className="bl-lines-empty-icon"><Package size={22} /></span>
              <strong>Aucune ligne pour l'instant</strong>
              <span>Ajoutez un produit, un pack ou une prestation.</span>
              <button type="button" className="btn btn--primary btn--sm" onClick={addLine}>
                <Plus size={14} /> Ajouter une ligne
              </button>
            </div>
          ) : (
            <div className="bl-lines-scroll">
              <table className="bl-lines">
                <colgroup>
                  <col className="bl-col-num" />
                  <col className="bl-col-label" />
                  <col className="bl-col-qty" />
                  {priced && <>
                    <col className="bl-col-price" />
                    <col className="bl-col-disc" />
                    <col className="bl-col-tax" />
                    <col className="bl-col-total" />
                    <col className="bl-col-total" />
                  </>}
                  <col className="bl-col-act" />
                </colgroup>
                <thead>
                  <tr>
                    <th />
                    <th>Désignation</th>
                    <th className="center">Qté</th>
                    {priced && <>
                      <th className="num">P.U. HT</th>
                      <th className="num">Rem. %</th>
                      <th className="center">TVA</th>
                      <th className="num">Total HT</th>
                      <th className="num">Total TTC</th>
                    </>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    let n = 0
                    return lines.map((l, i) => {
                      // Glisser-déposer : la ligne ne se saisit que par sa poignée.
                      const dnd = {
                        draggable: dragArmed === l.key,
                        onDragStart: e => { setDragKey(l.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.key) },
                        onDragOver: e => {
                          if (!dragKey) return
                          e.preventDefault()
                          const r = e.currentTarget.getBoundingClientRect()
                          const pos = e.clientY < r.top + r.height / 2 ? 'before' : 'after'
                          if (dropAt?.key !== l.key || dropAt?.pos !== pos) setDropAt({ key: l.key, pos })
                        },
                        onDrop: e => { e.preventDefault(); dropLine(l.key, dropAt?.pos || 'after') },
                        onDragEnd: endDrag,
                      }
                      const rowCls = [
                        dragKey === l.key && 'bl-row--dragging',
                        // Avec une description, « après » se dessine sous la description.
                        dropAt?.key === l.key && dragKey !== l.key && !(l.showDesc && dropAt.pos === 'after') && `bl-row--drop-${dropAt.pos}`,
                      ].filter(Boolean).join(' ')
                      const handle = (
                        <span className="bl-grip" title="Glisser pour déplacer"
                          onMouseDown={() => setDragArmed(l.key)} onMouseUp={() => setDragArmed(null)}>
                          <GripVertical size={14} />
                        </span>
                      )
                      const del = (
                        <button type="button" className="bl-icon-btn bl-icon-btn--danger" title="Supprimer la ligne"
                          onClick={() => removeLine(l.key)}><Trash2 size={14} /></button>
                      )

                      // Ancien titre de section ou commentaire (documents existants).
                      if (l.type !== 'item') {
                        return (
                          <tr key={l.key} className={`bl-line-${l.type === 'section' ? 'section' : 'text'} ${rowCls}`} {...dnd}>
                            <td className="bl-line-num">{handle}</td>
                            <td colSpan={span}>
                              <input className="bl-cell" value={l.label}
                                placeholder={l.type === 'section' ? 'Titre de section' : 'Commentaire'}
                                onChange={e => updateLine(l.key, { label: e.target.value })} />
                            </td>
                            <td><div className="bl-row-actions">{del}</div></td>
                          </tr>
                        )
                      }

                      n += 1
                      const total = preview?.lines?.[i]?.totalHT
                      // TTC indicatif de la ligne ; la TVA du document se calcule par taux, au total.
                      const ttc = total != null
                        ? total + (form.vatExempt ? 0 : Math.round(total * Number(l.taxRate) / 100))
                        : null
                      const bad = f => (errors[`${l.key}:${f}`] ? ' bl-cell--error' : '')
                      const qty = readNum(l.quantity)
                      const step = d => {
                        const next = Math.max(1, (Number.isFinite(qty) && qty !== null ? qty : 0) + d)
                        updateLine(l.key, { quantity: numberToInput(Math.round(next * 1000) / 1000) || '1' })
                      }
                      return (
                        <Fragment key={l.key}>
                        <tr className={`bl-item-row ${rowCls}${l.showDesc ? ' bl-item-row--desc' : ''}`} {...dnd}>
                          <td className="bl-line-num">
                            <span className="bl-line-n">{n}</span>
                            {handle}
                          </td>
                          <td>
                            <div className={`bl-label-cell${errors[`${l.key}:label`] ? ' bl-cell-wrap--error' : ''}`}
                              title={errors[`${l.key}:label`]}>
                              <LineLabelInput
                                className="bl-cell bl-cell--label"
                                value={l.label}
                                placeholder="Produit, pack ou prestation…"
                                // Saisie à la main : la ligne redevient libre.
                                onChange={v => updateLine(l.key, { label: v, product: null })}
                                onPick={(entry, source) => updateLine(l.key, catalogLinePatch(entry, source))}
                                // « @ » : cite un DAE du client sans détacher la ligne de son produit.
                                parc={parcList}
                                selection={selectionOf(l.key)}
                                onCite={v => updateLine(l.key, { label: v })}
                              />
                            </div>
                          </td>
                          <td>
                            <div className={`bl-stepper${bad('quantity')}`} title={errors[`${l.key}:quantity`]}>
                              <button type="button" tabIndex={-1} onClick={() => step(-1)} disabled={!(qty > 1)} aria-label="Moins"><Minus size={12} /></button>
                              <input className="bl-cell bl-cell--qty" inputMode="decimal" value={l.quantity}
                                onChange={e => updateLine(l.key, { quantity: e.target.value })} />
                              <button type="button" tabIndex={-1} onClick={() => step(1)} aria-label="Plus"><Plus size={12} /></button>
                            </div>
                          </td>
                          {priced && <>
                          <td>
                            <input className={`bl-cell bl-cell--num${bad('unitPrice')}`} inputMode="decimal" value={l.unitPrice}
                              placeholder="0,000" title={errors[`${l.key}:unitPrice`]}
                              onChange={e => updateLine(l.key, { unitPrice: e.target.value })} />
                          </td>
                          <td>
                            <input className={`bl-cell bl-cell--num${bad('discountPct')}`} inputMode="decimal" value={l.discountPct}
                              placeholder="—" title={errors[`${l.key}:discountPct`]}
                              onChange={e => updateLine(l.key, { discountPct: e.target.value })} />
                          </td>
                          <td>
                            <select className="bl-cell bl-cell--select" value={l.taxRate} disabled={form.vatExempt}
                              onChange={e => updateLine(l.key, { taxRate: Number(e.target.value) })}>
                              {rates.map(r => <option key={r.rate} value={r.rate}>{r.rate} %</option>)}
                            </select>
                          </td>
                          <td className="bl-line-total">{total != null ? formatAmount(total) : '—'}</td>
                          <td className="bl-line-total bl-line-ttc">{ttc != null ? formatAmount(ttc) : '—'}</td>
                          </>}
                          <td>
                            <div className="bl-row-actions">
                              <button type="button" className={`bl-icon-btn${l.showDesc ? ' bl-icon-btn--on' : ''}`}
                                title={l.showDesc ? 'Retirer la description' : 'Ajouter une description'}
                                onClick={() => updateLine(l.key, l.showDesc ? { showDesc: false, description: '' } : { showDesc: true })}>
                                <AlignLeft size={14} />
                              </button>
                              {del}
                            </div>
                          </td>
                        </tr>
                        {/* Description : rangée à part, sous la ligne, sur toute la largeur. */}
                        {l.showDesc && (
                          <tr className={[
                            'bl-desc-row',
                            dragKey === l.key && 'bl-row--dragging',
                            dropAt?.key === l.key && dropAt.pos === 'after' && dragKey !== l.key && 'bl-row--drop-after',
                          ].filter(Boolean).join(' ')}
                            onDragOver={e => {
                              if (!dragKey) return
                              e.preventDefault()
                              if (dropAt?.key !== l.key || dropAt?.pos !== 'after') setDropAt({ key: l.key, pos: 'after' })
                            }}
                            onDrop={e => { e.preventDefault(); dropLine(l.key, 'after') }}>
                            <td />
                            <td colSpan={span}>
                              <MentionTextarea className="bl-cell bl-cell--desc" value={l.description}
                                parc={parcList} selection={selectionOf(l.key)}
                                rows={Math.min(8, Math.max(2, l.description.split('\n').length))}
                                placeholder={`Description : contenu, caractéristiques, conditions de la ligne…${parcList.length ? ' — @ pour citer un DAE' : ''}`}
                                autoFocus={!l.description}
                                onChange={v => updateLine(l.key, { description: v })} />
                            </td>
                            <td />
                          </tr>
                        )}
                        {/* Bon de livraison : les n° de série livrés, imprimés sous la ligne. */}
                        {isBL && (
                          <tr className="bl-serial-row">
                            <td />
                            <td colSpan={span}>
                              <SerialPicker
                                product={l.product}
                                client={client?._id}
                                value={l.serials || []}
                                max={Number.isInteger(qty) && qty > 0 ? qty : undefined}
                                taken={serialsOf(l.key)}
                                onChange={serials => updateLine(l.key, { serials })} />
                            </td>
                            <td />
                          </tr>
                        )}
                        </Fragment>
                      )
                    })
                  })()}
                  <tr className="bl-add-row">
                    <td colSpan={span + 2}>
                      <button type="button" className="bl-add-line" onClick={addLine}>
                        <span className="bl-add-line-icon"><Plus size={13} /></span> Ajouter une ligne
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
        {/* ── Notes, conditions, note interne : sous les lignes ── */}
        <div className="bl-ed-extras">
          {EXTRAS.filter(x => extras[x.id]).map(x => (
            <div key={x.id} className="bl-card bl-extra">
              <div className="bl-card-title">
                <span><x.icon size={15} /> {x.label} <small className="bl-extra-hint">{x.hint}</small></span>
                <button type="button" className="bl-icon-btn" title="Retirer" onClick={() => hideExtra(x.id)}><X size={14} /></button>
              </div>
              <textarea className="bl-input" rows={3} value={form[x.id]} autoFocus={!form[x.id]}
                placeholder={x.placeholder} onChange={e => setField(x.id, e.target.value)} />
            </div>
          ))}

          {EXTRAS.some(x => !extras[x.id]) && (
            <div className="bl-extra-adds">
              {EXTRAS.filter(x => !extras[x.id]).map(x => (
                <button key={x.id} type="button" className="bl-add-btn" onClick={() => showExtra(x.id)}>
                  <Plus size={13} /> {x.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {quick?.mode === 'client' && (
        <QuickClientModal
          prospect={quick.prospect}
          initialName={quick.name}
          deferred
          onClose={() => setQuick(null)}
          onSaved={({ pending }) => {
            setQuick(null)
            setPendingClient(pending)
            setClient({ _id: null, name: pending.name, pending: true })
            setClientCtx({
              client: { name: pending.name, prospect: pending.prospect, address: pending.address, billing: { taxId: pending.taxId } },
              sites: pending.site ? [{ _id: PENDING_SITE, name: pending.site.name }] : [],
            })
            setForm(f => ({ ...f, site: pending.site ? PENDING_SITE : '' }))
            clearError('client')
          }}
        />
      )}
      {quick?.mode === 'site' && clientCtx && (
        <QuickClientModal
          clientId={clientCtx.client._id}
          clientName={clientCtx.client.name}
          onClose={() => setQuick(null)}
          onSaved={site => {
            setQuick(null)
            setClientCtx(ctx => ({ ...ctx, sites: [...(ctx?.sites || []), site] }))
            setField('site', site._id)
          }}
        />
      )}
      {billingModal && clientCtx && (
        <ClientBillingModal
          client={clientCtx.client}
          onClose={() => setBillingModal(false)}
          onSaved={c => {
            setClientCtx(ctx => ({ ...ctx, client: c }))
            if (c.billing?.vatExempt !== undefined) setField('vatExempt', !!c.billing.vatExempt)
            setBillingModal(false)
          }}
        />
      )}
      {blocker.state === 'blocked' && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && blocker.reset()}>
          <div className="modal bl-leave">
            <div className="bl-leave-icon"><AlertTriangle size={22} /></div>
            <h2 className="bl-leave-title">Modifications non enregistrées</h2>
            <p className="bl-leave-text">
              Si vous quittez cette page, ce que vous avez saisi sur ce {kind === 'quote' ? 'devis' : 'document'} sera perdu.
            </p>
            <div className="bl-leave-actions">
              <button type="button" className="btn btn--ghost bl-leave-discard" onClick={() => blocker.proceed()}>
                Quitter sans enregistrer
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => blocker.reset()} autoFocus>
                Rester
              </button>
              <button type="button" className="btn btn--primary" disabled={saving}
                onClick={() => { blocker.reset(); save() }}>
                <Save size={14} /> Enregistrer
              </button>
            </div>
          </div>
        </div>
      )}
      {defaultsModal && settings && (
        <DocDefaultsModal
          kind={kind}
          settings={settings}
          current={{
            showValidity: form.showValidity,
            validityDays: form.showValidity && form.validUntil && form.issueDate
              ? Math.round((new Date(form.validUntil) - new Date(form.issueDate)) / 86400000)
              : null,
            paymentDays: form.paymentDays,
            globalDiscountPct: form.globalDiscountPct,
            notes: extras.notes ? form.notes : '',
            terms: extras.terms ? form.terms : '',
            internalNotes: extras.internalNotes ? form.internalNotes : '',
          }}
          onClose={() => setDefaultsModal(false)}
          onSaved={s => { setSettings(s); setDefaultsModal(false) }}
        />
      )}
    </div>
  )
}
