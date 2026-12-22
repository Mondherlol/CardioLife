import { useEffect, useRef, useState, useCallback } from 'react'
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  ExternalLink,
  ArrowLeft, Pencil, Lock, Trash2, Printer, Download, Copy, CheckCircle2, XCircle,
  Receipt, FileMinus, Send, Wallet, AlertTriangle, X, ChevronRight, MoreHorizontal,
  FileText, History, StickyNote, ScrollText, Check, Mail, MailOpen, MailCheck, GitBranch, Undo2, BellRing, Truck, PackageCheck, Ban, Barcode,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { billingRights, canAccess } from '../../lib/access'
import {
  getDocument, getBillingSettings, finalizeDocument, deleteDocument, setDocumentStatus,
  convertToInvoice, createCreditNote, duplicateDocument, newQuoteVersion, reopenInvoice, deletePayment, KIND_LABELS, LIST_PATHS,
  PAYMENT_METHOD_LABELS, formatApiError, sendDocumentEmail, getMailStatus, createDeliveryNote,
} from '../../api/billing'
import DeliverModal from '../../components/billing/DeliverModal'
import { getAppSettings } from '../../api/appSettings'
import { formatAmount, formatDate, toDateInput } from '../../lib/money'
import { useLoadingBar } from '../../hooks/useLoadingBar'
import DocumentSheet, { sheetParties } from '../../components/billing/DocumentSheet'
import { downloadSheetPdf, sheetFilename, sheetPdfBase64 } from '../../lib/billingPdf'
import SendEmailModal, { mailDefaults } from '../../components/billing/SendEmailModal'
import ReminderModal from '../../components/billing/ReminderModal'
import EmailRecipients, { splitEmails, badEmail } from '../../components/billing/EmailRecipients'
import { timeAgo, dateTime, mailLog, mailState } from '../../lib/timeAgo'
import DocAttachments from '../../components/billing/DocAttachments'
import { StatusBadge } from './BillingPage'
import PaymentModal from '../../components/billing/PaymentModal'
import SheetModal from '../../components/billing/SheetModal'
import './billing.css'

/* ── Dates relatives ──────────────────────────────────────────── */

const DAY = 86400000
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`

/** Écart en jours entre une date (minuit UTC) et aujourd'hui. */
function daysFromToday(date) {
  if (!date) return null
  const d = new Date(date)
  const now = new Date()
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const today  = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target - today) / DAY)
}

/** « dans 12 jours », « aujourd'hui », « dépassée de 3 jours ». */
function relative(date) {
  const n = daysFromToday(date)
  if (n === null) return null
  if (n === 0) return { text: "aujourd'hui", tone: 'warn' }
  if (n > 0) return { text: `dans ${plural(n, 'jour')}`, tone: n <= 7 ? 'warn' : 'muted' }
  return { text: `dépassée de ${plural(-n, 'jour')}`, tone: 'late' }
}

/* ── Miniature de la première page, pour la tuile du fichier ──── */

/* ── Suivi du statut : étapes du document et phrase d'état ──────── */

/** Devis ou facture dont on peut tirer un bon de livraison. */
const deliverable = doc => (doc.kind === 'quote' && ['sent', 'accepted', 'invoiced'].includes(doc.status))
  || (doc.kind === 'invoice' && ['issued', 'partial', 'paid'].includes(doc.status))

function trackOf(doc) {
  const s = doc.status
  const late = doc.kind === 'invoice' && ['issued', 'partial'].includes(s) && daysFromToday(doc.dueDate) < 0
  if (doc.kind === 'quote' && s === 'replaced') {
    // Statut au moment du remplacement ; pour les plus anciens, retrouvé dans l'historique.
    const before = doc.replacedFrom || [...(doc.history || [])].reverse()
      .filter(h => h.action === 'Statut').map(h => String(h.details || '').split('→').pop().trim())[0] || 'sent'
    const answer = { accepted: { id: 'accepted', label: 'Accepté' }, refused: { id: 'refused', label: 'Refusé', bad: true } }[before]
    const next = doc.replacedBy?.number || 'suivante'
    return {
      steps: [
        { id: 'draft', label: 'Brouillon' },
        { id: 'sent', label: 'Envoyé' },
        ...(answer ? [answer] : []),
        {
          id: 'replaced',
          label: doc.replacedBy?.number ? <>Nouvelle version : <strong>{doc.replacedBy.number}</strong></> : 'Nouvelle version',
          to: doc.replacedBy?._id ? `/facturation/document/${doc.replacedBy._id}` : null,
        },
      ],
      current: 'replaced',
      tone: 'draft',
      text: before === 'refused'
        ? `Refusé par le client, puis remplacé par la version ${next}.`
        : before === 'accepted'
          ? `Accepté, puis remplacé par la version ${next}.`
          : `Remplacé par la version ${next} — ce devis n’est plus en cours.`,
    }
  }
  if (doc.kind === 'quote') {
    const expired = s === 'sent' && doc.validUntil && daysFromToday(doc.validUntil) < 0
    return {
      steps: [
        { id: 'draft', label: 'Brouillon' },
        { id: 'sent', label: 'Envoyé' },
        s === 'refused' ? { id: 'refused', label: 'Refusé', bad: true } : { id: 'accepted', label: 'Accepté' },
        { id: 'invoiced', label: 'Facturé' },
      ],
      current: s,
      tone: { draft: 'draft', sent: expired ? 'late' : 'sent', accepted: 'ok', refused: 'ko', invoiced: 'ok' }[s],
      text: {
        draft: doc.replaces?.number
          ? `Nouvelle version de ${doc.replaces.number} : à sa finalisation, elle le remplacera.`
          : 'Brouillon : finalisez-le pour lui donner un numéro et l’envoyer au client.',
        sent: expired ? 'Envoyé — la validité est dépassée, sans réponse du client.' : 'Envoyé — en attente de la réponse du client.',
        accepted: 'Accepté par le client — prêt à être transformé en facture.',
        refused: 'Refusé par le client.',
        invoiced: 'Transformé en facture.',
      }[s],
    }
  }
  if (doc.kind === 'invoice') {
    const due = doc.balanceDue ?? doc.totals?.totalTTC ?? 0
    const open = ['issued', 'partial'].includes(s)
    // Depuis l'émission, et retard ou temps restant avant l'échéance.
    const since = -daysFromToday(doc.finalizedAt || doc.issueDate)
    const toDue = doc.dueDate ? daysFromToday(doc.dueDate) : null
    const waitLabel = s === 'partial' ? 'Partiellement payée' : 'En attente de paiement'
    const sinceText = since <= 0 ? 'aujourd’hui' : since === 1 ? 'hier' : `il y a ${plural(since, 'jour')}`
    return {
      steps: [
        { id: 'draft', label: 'Brouillon' },
        { id: 'issued', label: 'Émise' },
        ...(s === 'cancelled' ? [] : [{
          id: 'waiting',
          label: open ? <>{waitLabel} <small className="bl-track-since">{late ? `retard ${plural(-toDue, 'jour')}` : `depuis ${since <= 0 ? 'aujourd’hui' : plural(since, 'jour')}`}</small></> : 'En attente de paiement',
          bad: late,
        }]),
        s === 'cancelled' ? { id: 'cancelled', label: 'Annulée', bad: true } : { id: 'paid', label: 'Payée' },
      ],
      current: open ? 'waiting' : s,
      tone: late ? 'late' : { draft: 'draft', issued: 'sent', partial: 'partial', paid: 'ok', cancelled: 'ko' }[s],
      text: late
        ? `En retard de ${plural(-toDue, 'jour')} — reste ${formatAmount(due)} DT à encaisser.`
        : open
          ? `Émise ${sinceText} — ${s === 'partial' ? `reste ${formatAmount(due)} DT à encaisser` : 'en attente du paiement'}${toDue != null ? (toDue === 0 ? ', échéance aujourd’hui' : `, échéance dans ${plural(toDue, 'jour')}`) : ''}.`
          : {
          draft: doc.number
            ? `Remise en brouillon — corrigez-la puis finalisez-la : elle garde le numéro ${doc.number}.`
            : 'Brouillon : finalisez-la pour l’émettre.',
          issued: 'Émise — en attente du paiement.',
          partial: `Partiellement payée — reste ${formatAmount(due)} DT.`,
          paid: 'Payée intégralement.',
          cancelled: 'Annulée par avoir.',
        }[s],
    }
  }
  if (doc.kind === 'deliveryNote') {
    const billed = doc.invoice?.number
    return {
      steps: [
        { id: 'draft', label: 'Brouillon' },
        { id: 'pending', label: 'À livrer' },
        s === 'cancelled'
          ? { id: 'cancelled', label: 'Annulé', bad: true }
          : { id: 'delivered', label: doc.deliveredAt ? <>Livré <small className="bl-track-since">le {formatDate(doc.deliveredAt)}</small></> : 'Livré' },
        ...(doc.invoice ? [{ id: 'billed', label: <>Facturé : <strong>{billed || 'brouillon'}</strong></>, to: `/facturation/document/${doc.invoice._id}` }] : []),
      ],
      current: doc.invoice && s !== 'cancelled' ? 'billed' : s,
      tone: { draft: 'draft', pending: 'sent', delivered: 'ok', cancelled: 'ko' }[s],
      text: {
        draft: 'Brouillon : vérifiez les quantités et les n° de série, puis finalisez-le pour l’imprimer.',
        pending: 'À livrer — imprimez-le, faites-le signer à la livraison, puis marquez-le livré.',
        delivered: `Livré${doc.receivedBy ? ` à ${doc.receivedBy}` : ''}${doc.deliveredAt ? ` le ${formatDate(doc.deliveredAt)}` : ''}${doc.stockExited ? ' — sorti du stock' : ''}.`,
        cancelled: 'Bon de livraison annulé.',
      }[s],
    }
  }
  return {
    steps: [{ id: 'draft', label: 'Brouillon' }, { id: 'issued', label: 'Émis' }],
    current: s,
    tone: s === 'draft' ? 'draft' : 'ok',
    text: s === 'draft' ? 'Brouillon : finalisez-le pour l’émettre.' : 'Avoir émis.',
  }
}

function StatusTrack({ doc }) {
  const { steps, current, tone, text } = trackOf(doc)
  const at = steps.findIndex(x => x.id === current)
  return (
    <section className={`bl-track bl-track--${tone}`}>
      <p className="bl-track-text">{text}</p>
      <ol className="bl-track-steps">
        {steps.map((step, i) => (
          <li key={step.id} className={[
            'bl-track-step',
            i < at && 'bl-track-step--done',
            i === at && 'bl-track-step--current',
            step.bad && 'bl-track-step--bad',
          ].filter(Boolean).join(' ')}>
            <span className="bl-track-dot">{i < at ? <Check size={11} strokeWidth={3} /> : null}</span>
            {step.to
              ? <Link to={step.to} className="bl-track-link">{step.label} <ChevronRight size={12} /></Link>
              : step.label}
          </li>
        ))}
      </ol>
    </section>
  )
}

/* ── Historique : chaque entrée en phrase lisible, avec sa couleur ── */

const STATUS_EVENTS = {
  sent:      { quote: 'Remis en attente', other: 'Émise', tone: 'sent' },
  accepted:  { quote: 'Accepté par le client', tone: 'ok' },
  refused:   { quote: 'Refusé par le client', tone: 'ko' },
  invoiced:  { quote: 'Facturé', tone: 'ok' },
  issued:    { quote: 'Émise', tone: 'sent' },
  partial:   { quote: 'Partiellement payée', tone: 'partial' },
  paid:      { quote: 'Payée', tone: 'ok' },
  cancelled: { quote: 'Annulée', tone: 'ko' },
}

/** Bouton d'envoi : dit si le document est déjà parti, et s'il a été lu. */
function SendButton({ doc, busy, mailOk, onClick }) {
  const last = mailLog(doc).find(e => e.kind === 'send')
  const st = last && mailState(last)
  const Icon = !last ? Mail : st.tone === 'read' ? MailOpen : MailCheck
  const title = !mailOk ? 'L’envoi d’emails n’est pas configuré sur le serveur.'
    : !last ? 'Envoyer le PDF par email'
      : `Envoyé à ${last.to} le ${dateTime(last.sentAt)}. ${st.detail}. Cliquer pour renvoyer.`
  return (
    <button className={`btn btn--ghost bl-sendbtn${last ? ` bl-sendbtn--${st.tone}` : ''}`} disabled={busy} title={title} onClick={onClick}>
      {busy ? <span className="login-btn-spinner" /> : <Icon size={14} />}
      {!last ? 'Envoyer' : st.tone === 'read' ? 'Lu' : 'Envoyé'}
      {last && <small>{timeAgo(st.tone === 'read' ? last.lastOpenedAt : last.sentAt)}</small>}
    </button>
  )
}

/** Journal des emails du document, avec l'état d'ouverture de chacun. */
function MailLogCard({ doc }) {
  const log = mailLog(doc)
  if (!log.length) return null
  return (
    <section className="bl-panel-card bl-maillog">
      <span className="bl-panel-kicker"><Mail size={11} /> Emails envoyés</span>
      <ul>
        {log.slice(0, 6).map((e, i) => {
          const st = mailState(e)
          return (
            <li key={e.token || i} title={st.detail}>
              <span className={`bl-maillog-ico bl-maillog-ico--${st.tone}`}>
                {st.tone === 'read' ? <MailOpen size={13} /> : <MailCheck size={13} />}
              </span>
              <div className="bl-maillog-body">
                <strong>{e.kind === 'reminder' ? 'Relance' : 'Envoi'} <span>· {e.to}</span></strong>
                <small>Envoyé {timeAgo(e.sentAt)}{e.sentBy ? ` par ${e.sentBy}` : ''}</small>
                <span className={`bl-maillog-st bl-maillog-st--${st.tone}`}>
                  {st.short}{e.opens > 1 ? ` · ${e.opens} ouvertures` : ''}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function historyEvent(h, kind) {  if (h.action === 'Statut') {
    const to = String(h.details || '').split('→').pop().trim()
    const ev = STATUS_EVENTS[to]
    if (ev) return { title: (kind === 'quote' ? ev.quote : ev.other || ev.quote), tone: ev.tone }
    return { title: 'Changement de statut', details: h.details, tone: 'muted' }
  }
  if (h.action === 'Finalisation') {
    return { title: { quote: 'Finalisé et envoyé', deliveryNote: 'Finalisé — à livrer' }[kind] || 'Finalisée et émise', details: h.details, tone: 'sent' }
  }
  if (h.action === 'Livré') return { title: 'Livré', details: h.details, tone: 'ok' }
  if (kind === 'deliveryNote' && h.action === 'Statut' && /cancelled/.test(h.details || '')) return { title: 'Annulé', tone: 'ko' }
  if (h.action === 'Pièce jointe ajoutée') return { title: 'Fichier joint', details: h.details, tone: 'muted' }
  if (h.action === 'Pièce jointe supprimée') return { title: 'Fichier retiré', details: h.details, tone: 'muted' }
  if (h.action === 'Relance') return { title: 'Relance envoyée', details: h.details, tone: 'partial' }
  if (h.action === 'Envoi par email') return { title: 'Envoyé par email', details: h.details, tone: 'sent' }
  if (h.action === 'Remis en brouillon') return { title: 'Remise en brouillon', details: h.details, tone: 'partial' }
  if (h.action === 'Remplacé') return { title: 'Remplacé par une nouvelle version', details: h.details, tone: 'muted' }
  if (h.action === 'Facturé') return { title: 'Transformé en facture', details: h.details, tone: 'ok' }
  if (h.action === 'Création') return { title: 'Créé', details: h.details, tone: 'muted' }
  if (h.action === 'Modification') return { title: 'Modifié', details: h.details, tone: 'muted' }
  return { title: h.action, details: h.details, tone: /règlement|paiement/i.test(h.action) ? 'ok' : 'muted' }
}

const SHEET_PX = 794   // 210 mm

function SheetThumb({ children, width = 112 }) {
  return (
    <div className="bl-thumb" style={{ width, height: Math.round(width * 1.414) }}>
      <div style={{ zoom: width / SHEET_PX, width: '210mm' }}>{children}</div>
    </div>
  )
}
/* ── Menu « ⋯ » ───────────────────────────────────────────────── */

function MoreMenu({ items }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = e => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const esc = e => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!items.length) return null
  return (
    <div className="bl-more" ref={ref}>
      <button type="button" className={`btn btn--ghost bl-icon-only${open ? ' bl-more--open' : ''}`}
        title="Plus d'actions" onClick={() => setOpen(o => !o)}>
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div className="bl-more-pop">
          {items.map(it => (
            <button key={it.label} type="button" disabled={it.disabled}
              className={`bl-more-item${it.danger ? ' bl-more-item--danger' : ''}`}
              onClick={() => { setOpen(false); it.onClick() }}>
              <it.icon size={14} /> {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ── Confirmation de finalisation ─────────────────────────────── */

function FinalizeModal({ doc, mailOk, defaultTo, onClose, onDone }) {
  const [date, setDate]   = useState(toDateInput(doc.issueDate) || toDateInput(new Date()))
  // Envoi au client dans la foulée, coché d'office quand on connaît son email.
  const [sendMail, setSendMail] = useState(mailOk && !!defaultTo)
  const [mail, setMail] = useState({ to: defaultTo || '', cc: '', bcc: '' })
  const setMailField = (k, v) => setMail(m => ({ ...m, [k]: v }))
  const [busy, setBusy]   = useState(false)
  const [error, setError] = useState('')
  const missingTaxId = !doc.client?.billing?.taxId
  const isQuote = doc.kind === 'quote'

  async function go() {
    setBusy(true)
    setError('')
    try {
      if (sendMail && !splitEmails(mail.to).length) { setError('Indiquez l\'email du client, ou décochez l\'envoi.'); setBusy(false); return }
      const bad = sendMail && badEmail(mail)
      if (bad) { setError(`Adresse email invalide : ${bad}`); setBusy(false); return }
      onDone(await finalizeDocument(doc._id, { issueDate: date }), sendMail ? mail : null)
    } catch (err) {
      setError(formatApiError(err))
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal modal--sm">
        <div className="modal-header">
          <h2 className="modal-title">Finaliser {isQuote ? 'le devis' : { invoice: 'la facture', deliveryNote: 'le bon de livraison' }[doc.kind] || 'l\'avoir'}</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">
          <p style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
            {doc.kind === 'deliveryNote'
              ? 'Le bon reçoit son numéro et passe « À livrer ». Le stock ne sort qu’au moment où vous le marquerez livré.'
              : isQuote
              ? (doc.replaces?.number
        ? `Cette version reçoit son numéro (suffixe -2, -3…) et remplace ${doc.replaces.number}, qui passe à « Remplacé ».`
        : 'Le devis reçoit son numéro et passe à « Envoyé ». Pour le corriger ensuite, vous ferez une nouvelle version.')
              : <>{doc.kind === 'invoice' ? 'La facture' : 'L’avoir'} {doc.number ? <> garde son numéro <strong>{doc.number}</strong> et redevient émise.</> : <> reçoit son numéro définitif.</>}
                  {doc.kind === 'invoice' && ' Une erreur se corrigera par un avoir.'}</>}
          </p>
          <div className="bl-field" style={{ marginTop: 14 }}>
            <label>Date {isQuote ? 'du devis' : 'd\'émission'}</label>
            <input type="date" className="bl-input" value={date} onChange={e => setDate(e.target.value)} />
          </div>
          {missingTaxId && (
            <div className="bl-warn" style={{ marginBottom: 10 }}>
              <AlertTriangle size={13} /> Le matricule fiscal du client n'est pas renseigné.
            </div>
          )}
          {(doc.kind !== 'deliveryNote' || doc.showPrices) && (
            <div className="bl-kv"><span>Montant TTC</span><span>{formatAmount(doc.totals?.totalTTC)} DT</span></div>
          )}
          <div className={`bl-finalize-mail${sendMail ? ' bl-finalize-mail--on' : ''}`}>
            <label className="bl-finalize-mail-check" title={mailOk ? '' : 'L’envoi d’emails n’est pas configuré sur le serveur.'}>
              <input type="checkbox" checked={sendMail} disabled={!mailOk} onChange={e => setSendMail(e.target.checked)} />
              <Mail size={14} /> Envoyer par email au client
              {!mailOk && <small>(non configuré)</small>}
            </label>
            {sendMail && <EmailRecipients form={mail} set={setMailField} compact />}
          </div>
          {error && <div className="login-error" style={{ marginTop: 10 }}><AlertTriangle size={13} /> {error}</div>}
          <div className="modal-footer">
            <button className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button className="btn btn--primary" onClick={go} disabled={busy}>
              {busy ? <span className="login-btn-spinner" /> : <><Lock size={13} /> {sendMail ? 'Finaliser et envoyer' : 'Finaliser'}</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function ConfirmModal({ title, body, confirmLabel, danger, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal modal--sm">
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">
          <p style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--text-secondary)' }}>{body}</p>
          <div className="modal-footer">
            <button className="btn btn--ghost" onClick={onClose}>Annuler</button>
            <button className={`btn ${danger ? 'btn--danger' : 'btn--primary'}`} disabled={busy}
              onClick={async () => { setBusy(true); try { await onConfirm() } finally { setBusy(false) } }}>
              {busy ? <span className="login-btn-spinner" /> : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ── Page ─────────────────────────────────────────────────────── */

export default function SalesDocumentPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const rights = billingRights(user)
  const sheetRef = useRef(null)

  const [doc, setDoc]         = useState(null)
  const [parties, setParties] = useState(null)
  const [loading, setLoading] = useState(true)
  const [modal, setModal]     = useState(null)   // 'finalize' | 'delete' | 'credit' | 'payment'
  const [payToDelete, setPayToDelete] = useState(null)
  // Aperçu du document en grand, dans une fenêtre.
  const [showSheet, setShowSheet] = useState(false)
  const [busy, setBusy]       = useState('')
  const [mailOk, setMailOk]   = useState(false)
  // Envoi demandé à la finalisation : part dès que la feuille porte son numéro.
  const [pendingMail, setPendingMail] = useState(null)

  useLoadingBar(loading)

  useEffect(() => { getMailStatus().then(r => setMailOk(!!r.configured)).catch(() => {}) }, [])

  const load = useCallback(async () => {
    try {
      const [d, app, billing] = await Promise.all([getDocument(id), getAppSettings(), getBillingSettings()])
      setDoc(d)
      setParties(sheetParties(d, app.company, billing))
    } catch (err) {
      toast.error(formatApiError(err))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { setLoading(true); load() }, [load])

  /* Suivi d'ouverture : tant que la page est ouverte, l'état « Lu » se met à
     jour tout seul (seul le journal des emails est rafraîchi). */
  const tracking = (doc?.emails || []).some(e => e.tracked)
  useEffect(() => {
    if (!tracking) return undefined
    const timer = setInterval(() => {
      if (document.hidden) return
      getDocument(id).then(fresh => setDoc(d => (d && d._id === fresh._id ? { ...d, emails: fresh.emails } : d))).catch(() => {})
    }, 30000)
    return () => clearInterval(timer)
  }, [id, tracking])

  /* PDF tiré de la feuille cachée, puis envoi ; la page se recharge pour l'historique. */
  async function emailDoc({ attach = true, reminder = false, ...fields }) {
    const pdf = attach ? await sheetPdfBase64(sheetRef.current) : ''
    const updated = await sendDocumentEmail(doc._id, {
      ...fields, pdf, reminder, filename: sheetFilename(doc, KIND_LABELS[doc.kind]),
    })
    setDoc(updated)
    toast.success(reminder ? `Relance envoyée à ${fields.to}.` : `Envoyé à ${fields.to}.`)
  }

  // Action demandée depuis une liste (clic droit) : ?action=reminder|payment|email|finalize.
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    const action = searchParams.get('action') || (searchParams.get('relance') === '1' ? 'reminder' : null)
    if (!doc || !action) return
    const open = doc.kind === 'invoice' && ['issued', 'partial'].includes(doc.status)
    const ok = {
      reminder: open,
      payment: open,
      email: doc.status !== 'draft',
      finalize: doc.status === 'draft',
      deliver: doc.kind === 'deliveryNote' && doc.status === 'pending',
      delivery: deliverable(doc),
    }[action]
    if (ok) setModal(action)
    setSearchParams({}, { replace: true })
  }, [doc, searchParams, setSearchParams])

  useEffect(() => {
    if (!pendingMail || !doc?.number || doc.status === 'draft' || !parties) return
    const recipients = pendingMail
    setPendingMail(null)
    // Laisse la feuille se redessiner avec son numéro avant d'en tirer le PDF.
    const timer = setTimeout(async () => {
      setBusy('mail')
      try {
        await emailDoc({ ...mailDefaults(doc, parties, user), ...recipients })
      } catch (err) {
        toast.error(formatApiError(err))
        setModal('email')   // l'envoi a échoué : la fenêtre permet de réessayer
      } finally {
        setBusy('')
      }
    }, 400)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMail, doc, parties])

  async function run(key, fn, success) {
    setBusy(key)
    try {
      const res = await fn()
      if (success) toast.success(success)
      return res
    } catch (err) {
      toast.error(formatApiError(err))
      return null
    } finally {
      setBusy('')
    }
  }

  if (loading) return <div className="page-content"><div className="table-loading"><span className="spinner" /></div></div>
  if (!doc) return <div className="page-content"><div className="table-empty"><p>Document introuvable.</p></div></div>

  const label   = KIND_LABELS[doc.kind]
  const isDraft = doc.status === 'draft'
  const listTab = LIST_PATHS[doc.kind]
  /* Droit du type de document : une facture ou un avoir demande le droit
     « factures », un devis ou un bon de livraison celui des devis. */
  const canEdit = rights.canEditKind(doc.kind)
  const editable = isDraft
  // Envoi par email : utile tant que le client attend le document (devis en attente, facture, avoir).
  const canMail = !isDraft && doc.status !== 'cancelled' && (doc.kind !== 'quote' || doc.status === 'sent')
  // Ligne reprise du catalogue : lien vers la fiche produit, si l'utilisateur y a accès.
  const productLink = l => (!l.product ? null
    : canAccess(user, 'stock') ? `/stock/${l.product}`
    : canAccess(user, 'commerce') ? `/commerce/produits/${l.product}` : null)
  // Un devis envoyé ne se modifie plus : on en fait une nouvelle version.
  const canRevise = doc.kind === 'quote' && ['sent', 'accepted', 'refused'].includes(doc.status)

  const openEditor = d => navigate(`/facturation/document/${d._id}/modifier`)
  const setStatus  = (s, msg) => run(s, () => setDocumentStatus(doc._id, s), msg).then(d => d && load())

  async function download() {
    setBusy('pdf')
    try { await downloadSheetPdf(sheetRef.current, sheetFilename(doc, label)) }
    catch (err) { toast.error(formatApiError(err)) }
    finally { setBusy('') }
  }

  const t         = doc.totals || {}
  const cust      = parties.customer
  const items     = (doc.lines || []).filter(l => l.type === 'item')
  const hasLineDiscount = items.some(l => l.discountPct > 0)
  const isInvoice = doc.kind === 'invoice'
  const isQuote   = doc.kind === 'quote'
  const isOpen    = isInvoice && ['issued', 'partial'].includes(doc.status)
  const isBL      = doc.kind === 'deliveryNote'
  const priced    = !isBL || !!doc.showPrices
  const totalQty  = items.reduce((s, l) => s + (Number(l.quantity) || 0), 0)
  // BL à facturer : livré ou à livrer, ni déjà facturé, ni tiré d'une facture.
  const canBillBL = isBL && ['pending', 'delivered'].includes(doc.status) && !doc.invoice && !doc.sourceInvoice
  const balance   = doc.balanceDue ?? t.totalTTC ?? 0
  const links = [
    doc.sourceQuote && { d: doc.sourceQuote, l: 'Devis d’origine' },
    doc.invoice && { d: doc.invoice, l: 'Facture' },
    doc.replaces && { d: doc.replaces, l: 'Version précédente' },
    doc.replacedBy && { d: doc.replacedBy, l: 'Remplacé par' },
    doc.sourceInvoice && { d: doc.sourceInvoice, l: isBL ? 'Facture' : 'Facture corrigée' },
    doc.sourceDelivery && { d: doc.sourceDelivery, l: 'Bon de livraison' },
    ...(doc.creditNotes || []).map(c => ({ d: c, l: 'Avoir' })),
    ...(doc.deliveryNotes || []).map(c => ({ d: c, l: `Bon de livraison${c.status === 'delivered' ? ' · livré' : c.status === 'cancelled' ? ' · annulé' : c.status === 'pending' ? ' · à livrer' : ''}` })),
  ].filter(Boolean)
  const openPrint = () => window.open(`/facturation/document/${doc._id}/imprimer`, '_blank')
  const history = [...(doc.history || [])].reverse()
  const clientLink = doc.client?._id ? (doc.client.prospect ? `/prospects/${doc.client._id}` : `/clients/${doc.client._id}`) : null

  /* Échéance (facture) ou validité (devis), avec le temps restant si le document est ouvert. */
  const due = isInvoice
    ? { label: 'Échéance', date: doc.dueDate, rel: isOpen ? relative(doc.dueDate) : null }
    : isQuote && doc.validUntil
      ? { label: 'Valable jusqu’au', date: doc.validUntil, rel: doc.status === 'sent' ? relative(doc.validUntil) : null }
      : null

  /* Actions secondaires, rangées dans « ⋯ ». */
  const more = [
    canEdit && !isDraft && {
      icon: Copy, label: 'Dupliquer', disabled: busy === 'dup',
      onClick: () => run('dup', () => duplicateDocument(doc._id), 'Copie créée en brouillon.').then(d => d && openEditor(d)),
    },
    canEdit && isQuote && ['accepted', 'refused'].includes(doc.status) && {
      icon: Send, label: 'Remettre en attente', onClick: () => setStatus('sent'),
    },
    // Un bon de livraison relève des devis, même tiré d'une facture.
    rights.canEdit && deliverable(doc) && {
      icon: Truck, label: 'Créer un bon de livraison', onClick: () => setModal('delivery'),
    },
    canEdit && isBL && doc.status === 'pending' && {
      icon: Ban, label: 'Annuler le bon de livraison', danger: true, onClick: () => setModal('cancelBL'),
    },
    // Une facture non payée qu'on peut encore rouvrir se corrige en brouillon, pas par avoir.
    canEdit && isInvoice && ['issued', 'partial', 'paid'].includes(doc.status) && {
      icon: FileMinus, label: 'Créer un avoir', onClick: () => setModal('credit'),
    },
    // Rouvrable : proposé ; payée : grisé avec la marche à suivre ; sinon (facture plus récente) : avoir seulement.
    canEdit && isInvoice && ((doc.status === 'issued' && doc.reopenable) || ['partial', 'paid'].includes(doc.status)) && {
      icon: Undo2,
      label: doc.status === 'issued' ? 'Remettre en brouillon' : 'Remettre en brouillon (retirez d’abord les règlements)',
      disabled: !doc.reopenable,
      onClick: () => setModal('reopen'),
    },
    canEdit && isDraft && !doc.number && { icon: Trash2, label: 'Supprimer le brouillon', danger: true, onClick: () => setModal('delete') },
  ].filter(Boolean)

  return (
    <div className="page-content bl-page">
      {/* ── En-tête ── */}
      <div className="bl-toolbar">
        <div className="bl-toolbar-left">
          <button className="btn btn--ghost btn--sm" onClick={() => navigate(listTab)} title={isQuote ? 'Retour aux devis' : isBL ? 'Retour aux livraisons' : 'Retour aux factures'}>
            <ArrowLeft size={14} />
          </button>
          <h1 className="bl-doc-number">
            {doc.number || (doc.replaces?.number ? `Nouvelle version de ${doc.replaces.number}` : `${label} brouillon`)}
          </h1>
          <StatusBadge doc={doc} />
        </div>
        <div className="bl-toolbar-actions">
          {canEdit && editable && (
            <button className="btn btn--ghost" onClick={() => openEditor(doc)}><Pencil size={14} /> Modifier</button>
          )}
          {canEdit && isQuote && doc.status === 'sent' && (
            <>
              <button className="btn btn--ghost" onClick={() => setStatus('accepted', 'Devis accepté.')}><CheckCircle2 size={14} /> Accepté</button>
              <button className="btn btn--ghost" onClick={() => setStatus('refused', 'Devis refusé.')}><XCircle size={14} /> Refusé</button>
            </>
          )}
          {canEdit && isOpen && (
            <button className="btn btn--ghost" onClick={() => setModal('reminder')}
              title="Contacts du client et email de relance">
              <BellRing size={14} /> Relancer
            </button>
          )}
          {canEdit && canMail && (
            <SendButton doc={doc} busy={busy === 'mail'} mailOk={mailOk}
              onClick={() => (mailOk ? setModal('email') : toast.info('L’envoi d’emails n’est pas encore configuré sur le serveur (SMTP).'))} />
          )}
          {canEdit && canRevise && (
            <button className="btn btn--ghost" disabled={busy === 'version'}
              title="Le devis envoyé reste tel quel ; la nouvelle version le remplacera une fois finalisée."
              onClick={() => run('version', () => newQuoteVersion(doc._id)).then(d => d && openEditor(d))}>
              <GitBranch size={14} /> Nouvelle version
            </button>
          )}
          <MoreMenu items={more} />
          {canEdit && isDraft && (
            <button className="btn btn--primary" onClick={() => setModal('finalize')}>
              <Lock size={14} /> Finaliser
            </button>
          )}
          {/* Le résultat est une facture : droit « factures ». */}
          {rights.canEditInvoices && isQuote && ['sent', 'accepted'].includes(doc.status) && (
            <button className="btn btn--primary" disabled={busy === 'convert'}
              onClick={() => run('convert', () => convertToInvoice(doc._id), 'Facture brouillon créée.').then(d => d && openEditor(d))}>
              <Receipt size={14} /> Transformer en facture
            </button>
          )}
          {rights.canEditInvoices && canBillBL && (
            <button className={`btn ${doc.status === 'delivered' ? 'btn--primary' : 'btn--ghost'}`} disabled={busy === 'convert'}
              onClick={() => run('convert', () => convertToInvoice(doc._id), 'Facture brouillon créée.').then(d => d && openEditor(d))}>
              <Receipt size={14} /> Facturer
            </button>
          )}
          {canEdit && isBL && doc.status === 'pending' && (
            <button className="btn btn--primary" onClick={() => setModal('deliver')}>
              <PackageCheck size={14} /> Marquer livré
            </button>
          )}
          {canEdit && isOpen && (
            <button className="btn btn--primary" onClick={() => setModal('payment')}>
              <Wallet size={14} /> Enregistrer un règlement
            </button>
          )}
        </div>
      </div>

      <div className="bl-view">
        <StatusTrack doc={doc} />

        {/* ── En haut : client et total ── */}
        <div className="bl-view-top">
          {/* Client et dates */}
          <section className="bl-panel-card">
            <div className="bl-panel-client">
              <span className="bl-panel-avatar">{(cust.name || '?').trim().charAt(0).toUpperCase()}</span>
              <span className="bl-panel-client-id">
                {clientLink
                  ? <>
                      <Link to={clientLink} className="bl-panel-client-name">{cust.name} <ChevronRight size={13} /></Link>
                      <a href={clientLink} target="_blank" rel="noreferrer" className="bl-client-newtab"
                        title="Ouvrir la fiche client dans un nouvel onglet"><ExternalLink size={13} /></a>
                    </>
                  : <span className="bl-panel-client-name">{cust.name}</span>}
                {doc.client?.prospect
                  ? <span className="bl-prospect" style={{ marginLeft: 0 }}>Prospect</span>
                  : cust.taxId
                    ? <small>MF {cust.taxId}</small>
                    : <small className="bl-panel-warn"><AlertTriangle size={11} /> Sans matricule fiscal</small>}
              </span>
            </div>
            <dl className="bl-panel-facts">
              <div><dt>Date</dt><dd>{formatDate(doc.issueDate)}</dd></div>
              {due && (
                <div>
                  <dt>{due.label}</dt>
                  <dd>
                    {formatDate(due.date)}
                    {due.rel && <small className={`bl-rel bl-rel--${due.rel.tone}`}>{due.rel.text}</small>}
                  </dd>
                </div>
              )}
              {isInvoice && (
                <div><dt>Paiement</dt><dd>{doc.paymentDays ? `${doc.paymentDays} jours` : 'À réception'}</dd></div>
              )}
              {doc.reference && <div><dt>Bon de commande</dt><dd>{doc.reference}</dd></div>}
              {isBL && doc.deliveredAt && (
                <div><dt>Livré le</dt><dd>{formatDate(doc.deliveredAt)}{doc.receivedBy && <small className="bl-rel bl-rel--muted">reçu par {doc.receivedBy}</small>}</dd></div>
              )}
              {priced && cust.vatExempt && <div><dt>TVA</dt><dd>Exonéré</dd></div>}
              {cust.siteName && <div><dt>Site</dt><dd>{cust.siteName}</dd></div>}
              {doc.createdBy?.fullName && <div><dt>Créé par</dt><dd>{doc.createdBy.fullName}</dd></div>}
            </dl>
          </section>

          {/* Montant — ou, pour un BL non chiffré, les quantités */}
          {!priced ? (
          <section className="bl-panel-card bl-panel-amount">
            <span className="bl-panel-kicker">Quantités livrées</span>
            <span className="bl-panel-total">{String(totalQty).replace('.', ',')} <small>article{totalQty > 1 ? 's' : ''}</small></span>
            <div className="bl-panel-rows">
              <div><span>Lignes</span><strong>{items.length}</strong></div>
              <div><span>N° de série</span><strong>{items.reduce((s, l) => s + (l.serials?.length || 0), 0)}</strong></div>
              <div><span>Stock</span><strong>{doc.status === 'delivered' ? (doc.stockExited ? 'Sorti' : 'Non sorti') : 'À la livraison'}</strong></div>
            </div>
          </section>
          ) : (
          <section className="bl-panel-card bl-panel-amount">
            <span className="bl-panel-kicker">
              {doc.kind === 'creditNote' ? 'Montant de l’avoir' : isQuote ? 'Montant du devis' : isBL ? 'Montant du bon' : 'Net à payer'}
            </span>
            <span className="bl-panel-total">{formatAmount(t.totalTTC)} <small>DT</small></span>
            <div className="bl-panel-rows">
              <div><span>Total HT</span><strong>{formatAmount(t.netHT)}</strong></div>
              {t.totalTax > 0 && <div><span>TVA</span><strong>{formatAmount(t.totalTax)}</strong></div>}
              {t.stampDuty > 0 && <div><span>Timbre</span><strong>{formatAmount(t.stampDuty)}</strong></div>}
            </div>

            {isInvoice && !isDraft && (
              <div className="bl-panel-settle">
                <div><span>Payé</span><strong>{formatAmount(doc.amountPaid || 0)}</strong></div>
                {doc.amountCredited > 0 && <div><span>Avoirs</span><strong>{formatAmount(doc.amountCredited)}</strong></div>}
                <div className={`bl-panel-due${balance <= 0 ? ' bl-panel-due--done' : ''}`}>
                  <span>{doc.status === 'cancelled' ? 'Annulée' : balance <= 0 ? 'Soldée' : 'Reste à payer'}</span>
                  <strong>{formatAmount(balance)}</strong>
                </div>
                {doc.payments?.map(p => (
                  <div key={p._id} className="bl-panel-pay">
                    <span>
                      {formatDate(p.date)} · {PAYMENT_METHOD_LABELS[p.method] || p.method}
                      {(p.reference || p.withholding > 0) && (
                        <small>{[p.reference, p.withholding > 0 && `retenue ${formatAmount(p.withholding)}`].filter(Boolean).join(' · ')}</small>
                      )}
                    </span>
                    <strong>{formatAmount(p.amount + (p.withholding || 0))}</strong>
                    {canEdit && (
                      <button type="button" className="bl-icon-btn bl-icon-btn--danger" title="Supprimer ce règlement"
                        onClick={() => setPayToDelete(p)}><Trash2 size={13} /></button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
          )}
        </div>

          {/* ── Lignes ── */}
          <section className="bl-panel-card bl-view-lines">
            <table className="bl-ro-table">
              <thead>
                <tr>
                  <th>Désignation</th>
                  <th className="num">Qté</th>
                  {priced && <>
                    <th className="num">P.U. HT</th>
                    {hasLineDiscount && <th className="num">Rem.</th>}
                    <th className="num">TVA</th>
                    <th className="num">Total HT</th>
                  </>}
                </tr>
              </thead>
              <tbody>
                {(doc.lines || []).map((l, i) => (l.type !== 'item' ? (
                  <tr key={i} className={`bl-ro-${l.type === 'section' ? 'section' : 'text'}`}>
                    <td colSpan={priced ? (hasLineDiscount ? 6 : 5) : 2}>{l.label}</td>
                  </tr>
                ) : (
                  <tr key={i}>
                    <td>
                      <div className="bl-ro-label">
                        {productLink(l)
                          ? <Link to={productLink(l)} className="bl-ro-product" title="Ouvrir la fiche produit">{l.label} <ChevronRight size={13} /></Link>
                          : l.label}
                      </div>
                      {l.reference && <div className="bl-ro-ref">{l.reference}</div>}
                      {l.description && <div className="bl-ro-desc">{l.description}</div>}
                      {l.serials?.length > 0 && (
                        <div className="bl-ro-serials"><Barcode size={12} /> {l.serials.map(sn => <span key={sn}>{sn}</span>)}</div>
                      )}
                    </td>
                    <td className="num">{String(l.quantity).replace('.', ',')}</td>
                    {priced && <>
                      <td className="num">{formatAmount(l.unitPrice)}</td>
                      {hasLineDiscount && <td className="num">{l.discountPct ? `${String(l.discountPct).replace('.', ',')} %` : '—'}</td>}
                      <td className="num muted">{cust.vatExempt ? 'Exo.' : `${l.taxRate} %`}</td>
                      <td className="num strong">{formatAmount(l.totalHT)}</td>
                    </>}
                  </tr>
                )))}
                {!items.length && (
                  <tr><td colSpan={6} className="bl-ro-empty">Aucune ligne</td></tr>
                )}
              </tbody>
            </table>
          </section>

        {/* ── En bas : textes et fichier | suivi interne ── */}
        <div className="bl-view-bottom">
          <div className="bl-view-col">
          {/* ── Textes imprimés ── */}
          {(doc.notes || doc.terms) && (
            <section className="bl-panel-card bl-view-texts">
              {doc.notes && (
                <div>
                  <span className="bl-panel-kicker"><StickyNote size={11} /> Notes</span>
                  <p>{doc.notes}</p>
                </div>
              )}
              {doc.terms && (
                <div>
                  <span className="bl-panel-kicker"><ScrollText size={11} /> Conditions</span>
                  <p>{doc.terms}</p>
                </div>
              )}
            </section>
          )}

          {/* ── Documents : le PDF, généré à la volée ── */}
          <section className="bl-panel-card">
            <span className="bl-panel-kicker"><FileText size={11} /> Documents</span>
            <div className="bl-file">
              <button type="button" className="bl-file-open" onClick={() => setShowSheet(true)} title="Ouvrir le document">
                <span className="bl-file-thumb">
                  <SheetThumb width={54}>
                    <DocumentSheet doc={doc} company={parties.company} customer={parties.customer} />
                  </SheetThumb>
                  <span className="bl-file-badge">PDF</span>
                </span>
                <span className="bl-file-info">
                  <strong className="bl-file-name">{sheetFilename(doc, label)}</strong>
                  <small>{isDraft ? 'Brouillon · filigrane « BROUILLON »' : 'Généré à partir du document'}</small>
                </span>
              </button>
              <div className="bl-file-actions">
                <button type="button" className="bl-icon-btn bl-file-btn" onClick={download} disabled={busy === 'pdf'} title="Télécharger le PDF">
                  {busy === 'pdf' ? <span className="spinner" /> : <Download size={15} />}
                </button>
                <button type="button" className="bl-icon-btn bl-file-btn" onClick={openPrint} title="Imprimer">
                  <Printer size={15} />
                </button>
              </div>
            </div>
            <DocAttachments doc={doc} canEdit={canEdit} onChange={setDoc} />
          </section>
          </div>
          <div className="bl-view-col">
          {doc.internalNotes && (
            <section className="bl-panel-card bl-panel-note">
              <span className="bl-panel-kicker"><Lock size={11} /> Note interne</span>
              <p>{doc.internalNotes}</p>
            </section>
          )}

          <MailLogCard doc={doc} />

          {links.length > 0 && (
            <section className="bl-panel-card bl-panel-links">
              {links.map(({ d, l }) => (
                <Link key={d._id} className="bl-panel-link" to={`/facturation/document/${d._id}`}>
                  <FileText size={14} />
                  <span><strong>{d.number || 'Brouillon'}</strong> <small>{l}</small></span>
                  <ChevronRight size={14} />
                </Link>
              ))}
            </section>
          )}

          {history.length > 0 && (
            <section className="bl-panel-card bl-dochist">
              <span className="bl-panel-kicker"><History size={11} /> Historique</span>
              <ol>
                {history.map((h, i) => {
                  const ev = historyEvent(h, doc.kind)
                  return (
                    <li key={i} className={`bl-tl-item bl-tl-item--${ev.tone}`}>
                      <span className="bl-tl-dot" />
                      <div className="bl-tl-body">
                        <span className="bl-tl-title">{ev.title}</span>
                        {ev.details && <span className="bl-tl-details">{ev.details}</span>}
                        <small>
                          <span className="bl-tl-ago">{timeAgo(h.date)}</span> · {new Date(h.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
                          {h.userName ? ` · ${h.userName}` : ''}
                        </small>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          )}
          </div>
        </div>
      </div>

      {showSheet && (
        <SheetModal
          doc={doc} company={parties.company} customer={parties.customer}
          title={`${label} ${doc.number || '(brouillon)'}`}
          onClose={() => setShowSheet(false)}
          onPdf={download} pdfBusy={busy === 'pdf'}
        />
      )}

      {/* Feuille pleine taille hors écran : c'est elle que capture le PDF. */}
      <div className="bl-pdf-source" aria-hidden="true">
        <DocumentSheet ref={sheetRef} doc={doc} company={parties.company} customer={parties.customer} />
      </div>

      {modal === 'payment' && (
        <PaymentModal invoice={doc} onClose={() => setModal(null)} onSaved={() => {
          setModal(null)
          toast.success('Règlement enregistré.')
          load()
        }} />
      )}
      {payToDelete && (
        <ConfirmModal title="Supprimer le règlement" danger confirmLabel="Supprimer"
          body={`Le règlement de ${formatAmount(payToDelete.amount + (payToDelete.withholding || 0))} DT du ${formatDate(payToDelete.date)} sera supprimé, et le reste à payer recalculé.`}
          onClose={() => setPayToDelete(null)}
          onConfirm={async () => {
            const ok = await run('delpay', () => deletePayment(payToDelete._id), 'Règlement supprimé.')
            setPayToDelete(null)
            if (ok) load()
          }} />
      )}
      {modal === 'finalize' && (
        <FinalizeModal doc={doc} mailOk={mailOk} defaultTo={parties.customer?.email}
          onClose={() => setModal(null)} onDone={(d, mail) => {
            setModal(null)
            toast.success(`${label} ${d.number} finalisé${doc.kind === 'invoice' ? 'e' : ''}.`)
            if (mail) setPendingMail(mail)
            load()
          }} />
      )}
      {modal === 'reminder' && (
        <ReminderModal doc={doc} parties={parties} user={user} mailOk={mailOk}
          onClose={() => setModal(null)}
          onSend={async fields => {
            try { await emailDoc({ ...fields, reminder: true }) } catch (err) { throw new Error(formatApiError(err)) }
            setModal(null)
          }} />
      )}
      {modal === 'email' && (
        <SendEmailModal
          defaults={mailDefaults(doc, parties, user)}
          previous={mailLog(doc).find(e => e.kind === 'send')}
          filename={sheetFilename(doc, label)}
          onClose={() => setModal(null)}
          onSend={async fields => {
            try { await emailDoc(fields) } catch (err) { throw new Error(formatApiError(err)) }
            setModal(null)
          }} />
      )}
      {modal === 'reopen' && (
        <ConfirmModal title="Remettre en brouillon" confirmLabel="Remettre en brouillon"
          body={`${doc.number} redevient un brouillon modifiable. Elle garde son numéro, même si d'autres factures ont été émises depuis : une fois corrigée, finalisez-la à nouveau (sa date doit rester entre celles des factures voisines). Si elle a déjà été envoyée au client, renvoyez-lui la version corrigée.`}
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const d = await run('reopen', () => reopenInvoice(doc._id), 'Facture remise en brouillon.')
            setModal(null)
            if (d) load()
          }} />
      )}
      {modal === 'deliver' && (
        <DeliverModal doc={doc} onClose={() => setModal(null)} onDone={() => {
          setModal(null)
          toast.success(`${doc.number} livré.`)
          load()
        }} />
      )}
      {modal === 'delivery' && (
        <ConfirmModal title="Créer un bon de livraison" confirmLabel="Créer le bon"
          body={`Un bon de livraison brouillon va reprendre ce qui reste à livrer de ${doc.number}. Ajustez les quantités et les n° de série avant de le finaliser — on peut livrer en plusieurs fois.`}
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const d = await run('delivery', () => createDeliveryNote(doc._id), 'Bon de livraison brouillon créé.')
            setModal(null)
            if (d) openEditor(d)
          }} />
      )}
      {modal === 'cancelBL' && (
        <ConfirmModal title="Annuler le bon de livraison" danger confirmLabel="Annuler le bon"
          body={`${doc.number} sera marqué annulé. Ses quantités redeviennent à livrer sur le document d'origine. Rien ne sort du stock.`}
          onClose={() => setModal(null)}
          onConfirm={async () => {
            await setStatus('cancelled', 'Bon de livraison annulé.')
            setModal(null)
          }} />
      )}
      {modal === 'delete' && (
        <ConfirmModal title="Supprimer le brouillon" danger confirmLabel="Supprimer"
          body="Ce brouillon n'a pas encore de numéro : il sera supprimé définitivement."
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const ok = await run('del', () => deleteDocument(doc._id), 'Brouillon supprimé.')
            if (ok) navigate(listTab, { replace: true })
          }} />
      )}
      {modal === 'credit' && (
        <ConfirmModal title="Créer un avoir" confirmLabel="Créer l'avoir"
          body={`Un avoir brouillon reprenant toutes les lignes de ${doc.number} va être créé. Ajustez-le pour un avoir partiel, puis finalisez-le. Un avoir total annule la facture.`}
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const d = await run('credit', () => createCreditNote(doc._id), 'Avoir brouillon créé.')
            setModal(null)
            if (d) openEditor(d)
          }} />
      )}
    </div>
  )
}
