import { useEffect, useMemo, useState } from 'react'
import { X, Phone, Send, Paperclip, AlertTriangle, BellRing, Building2, Copy, Check, Plus, MailOpen, UserPlus } from 'lucide-react'
import { toast } from 'react-toastify'
import { getBillingClient, addClientContact, formatApiError } from '../../api/billing'
import { formatAmount, formatDate } from '../../lib/money'
import EmailRecipients, { splitEmails, badEmail } from './EmailRecipients'
import { MailSignatureNote } from './SendEmailModal'
import { mailLog, mailState, timeAgo } from '../../lib/timeAgo'

/** Ajout d'un contact au client, sans quitter la relance. */
export function QuickContact({ clientId, onSaved, onCancel }) {
  const [c, setC] = useState({ name: '', phone: '', email: '' })
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setC(p => ({ ...p, [k]: v }))
  async function save() {
    if (!c.name.trim()) { toast.error('Indiquez le nom du contact.'); return }
    setBusy(true)
    try {
      onSaved(await addClientContact(clientId, c), c.email.trim().toLowerCase())
    } catch (err) {
      toast.error(formatApiError(err))
      setBusy(false)
    }
  }
  const enter = e => { if (e.key === 'Enter') { e.preventDefault(); save() } }
  return (
    <div className="bl-remind-new">
      <input className="bl-input" autoFocus placeholder="Nom *" value={c.name} maxLength={120} onChange={e => set('name', e.target.value)} onKeyDown={enter} />
      <input className="bl-input" placeholder="Téléphone" value={c.phone} maxLength={40} onChange={e => set('phone', e.target.value)} onKeyDown={enter} />
      <input className="bl-input" placeholder="Email" inputMode="email" value={c.email} maxLength={160} onChange={e => set('email', e.target.value)} onKeyDown={enter} />
      <div className="bl-remind-new-actions">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel} disabled={busy}>Annuler</button>
        <button type="button" className="btn btn--primary btn--sm" onClick={save} disabled={busy}>
          {busy ? <span className="login-btn-spinner" /> : <><Check size={13} /> Ajouter</>}
        </button>
      </div>
    </div>
  )
}

const DAY = 86400000
const daysFromToday = date => {
  const d = new Date(date)
  const now = new Date()
  return Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY)
}
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`
const initials = name => (name || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()

/** Message de relance proposé, selon que l'échéance est passée ou non. */
function reminderTemplate(doc, parties, user, toDue) {
  const company = parties?.company?.name || 'CardioLife'
  const due = doc.balanceDue ?? doc.totals?.totalTTC ?? 0
  const intro = toDue != null && toDue < 0
    ? `Sauf erreur de notre part, la facture **n° ${doc.number}** du ${formatDate(doc.issueDate)}, arrivée à échéance le **${formatDate(doc.dueDate)}**, reste impayée à ce jour.`
    : `Nous nous permettons de vous rappeler que la facture **n° ${doc.number}** du ${formatDate(doc.issueDate)}${doc.dueDate ? ` arrive à échéance le **${formatDate(doc.dueDate)}**` : ' est en attente de règlement'}.`
  const bank = parties?.company?.bankDetails ? `\n\nRèglement par virement : **${parties.company.bankDetails.replace(/\n/g, ' — ')}**` : ''
  return {
    subject: toDue != null && toDue < 0
      ? `Relance — Facture ${doc.number} impayée`
      : `Rappel — Facture ${doc.number} (échéance ${doc.dueDate ? formatDate(doc.dueDate) : 'à venir'})`,
    message: `Bonjour,\n\n${intro}\n\nMontant restant dû : **${formatAmount(due)} DT TTC**${bank}\n\nNous vous remercions de bien vouloir procéder à son règlement dans les meilleurs délais. Si le paiement a déjà été effectué, merci de ne pas tenir compte de ce message.\n\nCordialement,`,
  }
}

/**
 * Relance d'une facture non soldée : les contacts du client pour appeler,
 * et un email prérempli, modifiable, envoyé par le serveur.
 * `onSend({ to, cc, subject, message, attach })` lève en cas d'échec.
 */
export default function ReminderModal({ doc, parties, user, mailOk, onClose, onSend }) {
  const toDue = doc.dueDate ? daysFromToday(doc.dueDate) : null
  const late = toDue != null && toDue < 0
  const due = doc.balanceDue ?? doc.totals?.totalTTC ?? 0
  const tpl = useMemo(() => reminderTemplate(doc, parties, user, toDue), [doc, parties, user, toDue])

  const [ctx, setCtx]       = useState(null)
  const [form, setForm]     = useState({ to: parties?.customer?.email || '', cc: '', bcc: '', subject: tpl.subject, message: tpl.message })
  const [attach, setAttach] = useState(true)
  const [busy, setBusy]     = useState(false)
  const [error, setError]   = useState('')
  const [copied, setCopied] = useState('')
  const [adding, setAdding] = useState(false)
  const clientId = doc.client?._id || doc.client
  const lastReminder = mailLog(doc).find(e => e.kind === 'reminder')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  useEffect(() => {
    const id = doc.client?._id || doc.client
    if (!id) return
    getBillingClient(id).then(setCtx).catch(() => setCtx({ client: null, sites: [] }))
  }, [doc.client])

  /* Contacts : le site de la facture d'abord, puis le client, puis les autres sites. */
  const contacts = useMemo(() => {
    if (!ctx) return []
    const siteId = String(doc.site?._id || doc.site || '')
    const fromSites = (ctx.sites || []).flatMap(s => (s.contacts || []).map(c => ({ ...c, where: s.name, first: String(s._id) === siteId })))
    const fromClient = (ctx.client?.contacts || []).map(c => ({ ...c, where: 'Société' }))
    const billing = ctx.client?.billing?.email ? [{ name: 'Comptabilité', email: ctx.client.billing.email, where: 'Facturation' }] : []
    // L'email porté par le document, même s'il n'appartient à aucun contact.
    const docEmail = parties?.customer?.email
    const known = [...fromSites, ...billing, ...fromClient].some(c => c.email && c.email.toLowerCase() === docEmail?.toLowerCase())
    const fromDoc = docEmail && !known ? [{ name: '', email: docEmail, where: 'Email du client sur la facture' }] : []
    const all = [...fromDoc, ...fromSites.filter(c => c.first), ...billing, ...fromClient, ...fromSites.filter(c => !c.first)]
    const seen = new Set()
    return all.filter(c => (c.name || c.phone || c.email)).filter(c => {
      const k = `${c.name}|${c.phone}|${c.email}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }, [ctx, doc.site, parties])

  const recipients = splitEmails(form.to)
  function toggleRecipient(email) {
    const list = recipients.includes(email) ? recipients.filter(e => e !== email) : [...recipients, email]
    set('to', list.join(', '))
  }
  function copy(text) {
    navigator.clipboard?.writeText(text).then(() => { setCopied(text); setTimeout(() => setCopied(''), 1200) })
      .catch(() => toast.error('Copie impossible.'))
  }

  async function submit(e) {
    e.preventDefault()
    if (!recipients.length) { setError('Choisissez au moins un destinataire.'); return }
    const bad = badEmail(form)
    if (bad) { setError(`Adresse email invalide : ${bad}`); return }
    setBusy(true)
    setError('')
    try {
      await onSend({ ...form, attach })
    } catch (err) {
      setError(err.message || 'Envoi impossible.')
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && !busy && onClose()}>
      <form className="modal bl-remind" onSubmit={submit}>
        <div className="modal-header">
          <h2 className="modal-title"><BellRing size={16} style={{ verticalAlign: -2 }} /> Relancer · {doc.number}</h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={busy}><X size={18} /></button>
        </div>

        {/* Bandeau : ce qui reste dû et depuis quand */}
        <div className={`bl-remind-hero${late ? ' bl-remind-hero--late' : ''}`}>
          <div>
            <span className="bl-remind-kicker">Reste à encaisser</span>
            <strong className="bl-remind-amount">{formatAmount(due)} <small>DT</small></strong>
          </div>
          <div className="bl-remind-facts">
            <span className="bl-remind-chip">
              {late ? `En retard de ${plural(-toDue, 'jour')}`
                : toDue === 0 ? 'Échéance aujourd’hui'
                  : toDue != null ? `Échéance dans ${plural(toDue, 'jour')}` : 'Sans échéance'}
            </span>
            {lastReminder && (
              <small title={mailState(lastReminder).detail}>
                Dernière relance {timeAgo(lastReminder.sentAt)}
                {lastReminder.firstOpenedAt && <> · <MailOpen size={11} style={{ verticalAlign: -1 }} /> lue {timeAgo(lastReminder.lastOpenedAt)}</>}
              </small>
            )}
          </div>
        </div>

        <div className="bl-remind-body">
          {/* ── Contacts ── */}
          <aside className="bl-remind-contacts">
            <div className="bl-remind-section-row">
              <span className="bl-remind-section">Contacts · {doc.client?.name || parties?.customer?.name}</span>
              {clientId && !adding && (
                <button type="button" className="bl-remind-add" onClick={() => setAdding(true)} title="Ajouter un contact à ce client">
                  <UserPlus size={13} /> Ajouter
                </button>
              )}
            </div>
            {adding && (
              <QuickContact clientId={clientId} onCancel={() => setAdding(false)}
                onSaved={(fresh, email) => {
                  setCtx(fresh)
                  setAdding(false)
                  if (email && !recipients.includes(email)) set('to', [...recipients, email].join(', '))
                  toast.success('Contact ajouté au client.')
                }} />
            )}
            {!ctx ? (
              <div className="bl-remind-empty"><span className="spinner" /></div>
            ) : contacts.length === 0 ? (
              !adding && (
                <button type="button" className="bl-remind-empty bl-remind-empty--add" onClick={() => setAdding(true)} disabled={!clientId}>
                  <UserPlus size={14} /> Aucun contact. Ajouter le premier
                </button>
              )
            ) : (
              <ul>
                {contacts.map((c, i) => (
                  <li key={i} className="bl-remind-contact">
                    <span className="bl-remind-avatar">{initials(c.name || c.email)}</span>
                    <div className="bl-remind-who">
                      <strong>{c.name || c.email}</strong>
                      <small>{[c.role, c.where].filter(Boolean).join(' · ')}</small>
                      <div className="bl-remind-actions">
                        {c.phone && (
                          <span className="bl-remind-phone">
                            <a href={`tel:${c.phone.replace(/\s+/g, '')}`} title="Appeler"><Phone size={12} /> {c.phone}</a>
                            <button type="button" title="Copier le numéro" onClick={() => copy(c.phone)}>
                              {copied === c.phone ? <Check size={12} /> : <Copy size={12} />}
                            </button>
                          </span>
                        )}
                        {c.email && (
                          <button type="button"
                            className={`bl-remind-mail${recipients.includes(c.email) ? ' on' : ''}`}
                            title={recipients.includes(c.email) ? 'Retirer des destinataires' : 'Ajouter aux destinataires'}
                            onClick={() => toggleRecipient(c.email)}>
                            {recipients.includes(c.email) ? <Check size={12} /> : <Plus size={12} />} {c.email}
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {parties?.customer?.siteName && (
              <div className="bl-remind-site"><Building2 size={12} /> Site facturé : {parties.customer.siteName}</div>
            )}
          </aside>

          {/* ── Email ── */}
          <section className="bl-remind-mailbox">
            <span className="bl-remind-section">Email de relance</span>
            {!mailOk && (
              <div className="bl-warn" style={{ marginBottom: 10 }}>
                <AlertTriangle size={13} /> L’envoi d’emails n’est pas configuré sur le serveur (SMTP).
              </div>
            )}
            <EmailRecipients form={form} set={set} />
            <div className="bl-mail-row">
              <label htmlFor="rm-subject">Objet</label>
              <input id="rm-subject" className="bl-input" value={form.subject} onChange={e => set('subject', e.target.value)} />
            </div>
            <textarea className="bl-input bl-mail-body" rows={11} value={form.message}
              onChange={e => set('message', e.target.value)} />
            <MailSignatureNote />
            <div className="bl-remind-foot">
              <label className="bl-remind-attach">
                <input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} />
                <Paperclip size={13} /> Joindre la facture (PDF)
              </label>
              <button type="button" className="bl-remind-reset" onClick={() => setForm(f => ({ ...f, ...tpl }))}>
                Rétablir le message proposé
              </button>
            </div>
          </section>
        </div>

        {error && <div className="login-error" style={{ margin: '0 20px 10px' }}><AlertTriangle size={13} /> {error}</div>}
        <div className="modal-footer bl-remind-footer">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>Fermer</button>
          <button type="submit" className="btn btn--primary" disabled={busy || !mailOk}>
            {busy ? <span className="login-btn-spinner" /> : <><Send size={14} /> Envoyer la relance</>}
          </button>
        </div>
      </form>
    </div>
  )
}
