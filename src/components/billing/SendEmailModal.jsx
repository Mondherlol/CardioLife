import { useState } from 'react'
import { X, Send, Paperclip, AlertTriangle, PenLine, MailOpen, MailCheck } from 'lucide-react'
import { timeAgo, mailState } from '../../lib/timeAgo'
import { KIND_LABELS } from '../../api/billing'
import { formatAmount, formatDate } from '../../lib/money'
import EmailRecipients, { splitEmails, badEmail } from './EmailRecipients'

/** Rappel sous le message : la signature n'est pas à taper. */
export function MailSignatureNote() {
  return (
    <div className="bl-mail-sig">
      <PenLine size={12} /> <span><code>**texte**</code> s’affiche en <strong>gras</strong>. La signature de l’équipe (logo et coordonnées) s’ajoute sous le message.</span>
    </div>
  )
}

/** Objet et message proposés pour un document numéroté. */
export function mailDefaults(doc, parties, user) {
  const company = parties?.company?.name || 'CardioLife'
  const label = KIND_LABELS[doc.kind]
  // Devis imprimé sans TVA ni TTC : le message annonce le même montant, HT.
  const htOnly = doc.kind === 'quote' && doc.showTaxTotals === false
  const amount = htOnly
    ? `**${formatAmount(doc.totals?.netHT)} DT HT**`
    : `**${formatAmount(doc.totals?.totalTTC)} DT TTC**`
  const no = `**n° ${doc.number}**`
  const what = {
    quote: `notre devis ${no}, d'un montant de ${amount}${doc.validUntil ? `, valable jusqu'au **${formatDate(doc.validUntil)}**` : ''}`,
    invoice: `notre facture ${no}, d'un montant de ${amount}${doc.dueDate ? `, à régler avant le **${formatDate(doc.dueDate)}**` : ''}`,
    creditNote: `notre avoir ${no}, d'un montant de ${amount}`,
    deliveryNote: `notre bon de livraison ${no}${doc.reference ? `, relatif à votre commande **${doc.reference}**` : ''}`,
  }[doc.kind]
  return {
    to: parties?.customer?.email || '',
    cc: '',
    bcc: '',
    subject: `${label} ${doc.number} — ${company}`,
    message: `Bonjour,\n\nVeuillez trouver ci-joint ${what}.\n\nNous restons à votre disposition pour toute question.\n\nCordialement,`,
  }
}

/**
 * Envoi d'un document par email, avec son PDF en pièce jointe.
 * `onSend(fields)` génère le PDF et appelle l'API ; il lève en cas d'échec.
 */
export default function SendEmailModal({ defaults, previous, filename, onClose, onSend }) {
  const prev = previous && mailState(previous)
  const [form, setForm]   = useState(defaults)
  const [busy, setBusy]   = useState(false)
  const [error, setError] = useState('')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  async function submit(e) {
    e.preventDefault()
    if (!splitEmails(form.to).length) { setError('Indiquez l\'adresse email du destinataire.'); return }
    const bad = badEmail(form)
    if (bad) { setError(`Adresse email invalide : ${bad}`); return }
    setBusy(true)
    setError('')
    try {
      await onSend(form)
    } catch (err) {
      setError(err.message || 'Envoi impossible.')
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && !busy && onClose()}>
      <form className="modal bl-mail" onSubmit={submit}>
        <div className="modal-header">
          <h2 className="modal-title">{previous ? 'Renvoyer par email' : 'Envoyer par email'}</h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={busy}><X size={18} /></button>
        </div>
        <div className="modal-body">
          {previous && (
            <div className={`bl-mail-prev bl-mail-prev--${prev.tone}`}>
              {prev.tone === 'read' ? <MailOpen size={14} /> : <MailCheck size={14} />}
              <span>
                Déjà envoyé à <strong>{previous.to}</strong> {timeAgo(previous.sentAt)}
                <small>{prev.detail}.</small>
              </span>
            </div>
          )}
          <EmailRecipients form={form} set={set} autoFocus={!form.to} />
          <div className="bl-mail-row">
            <label htmlFor="mail-subject">Objet</label>
            <input id="mail-subject" className="bl-input" value={form.subject} onChange={e => set('subject', e.target.value)} />
          </div>
          <textarea className="bl-input bl-mail-body" rows={10} value={form.message}
            onChange={e => set('message', e.target.value)} />
          <MailSignatureNote />
          <div className="bl-mail-file"><Paperclip size={13} /> {filename}</div>

          {error && <div className="login-error" style={{ marginTop: 10 }}><AlertTriangle size={13} /> {error}</div>}
          <div className="modal-footer">
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? <span className="login-btn-spinner" /> : <><Send size={14} /> {previous ? 'Renvoyer' : 'Envoyer'}</>}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
