const fs = require('fs')
const path = require('path')
const nodemailer = require('nodemailer')

/**
 * Envoi des devis et factures par email, par le serveur SMTP de la société.
 *
 * Réglé par l'environnement (backend/.env) :
 *   SMTP_HOST, SMTP_PORT (465 = SSL, 587 = STARTTLS), SMTP_USER, SMTP_PASS,
 *   SMTP_FROM (ex. « CardioLife <info@cardiolife.tn> », par défaut SMTP_USER).
 */

let transport = null

function isConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
}

function getTransport() {
  if (transport) return transport
  const port = Number(process.env.SMTP_PORT) || 587
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  })
  return transport
}

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/* **texte** → gras. Le message reste du texte simple à écrire : c'est la seule
   mise en forme proposée, et la version texte la retire. */
const BOLD_RE = /\*\*([^*\n]+?)\*\*/g
const stripBold = text => String(text).replace(BOLD_RE, '$1')

/** Message saisi (texte) → HTML sobre, paragraphes conservés. */
function toHtml(text) {
  const body = escapeHtml(text).split(/\n{2,}/)
    .map(p => `<p style="margin:0 0 12px">${p.replace(BOLD_RE, '<strong style="color:#0f172a">$1</strong>').replace(/\n/g, '<br>')}</p>`).join('')
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1e293b">${body}</div>`
}

/* ── Signature ────────────────────────────────────────────────
   Toujours au nom de l'équipe (réglable dans Facturation → Réglages), jamais
   au nom de l'utilisateur connecté. Le logo part en pièce jointe intégrée
   (cid) : il s'affiche sans que le client ait à « autoriser les images ». */

const LOGO_CID = 'company-logo@cardiotrack'
const UPLOADS = path.join(__dirname, '..', '..', '..', 'uploads', 'company')
const DEFAULT_LOGO = path.join(__dirname, '..', '..', '..', 'assets', 'logo-cardiolife.jpg')

function logoFile(logo) {
  const own = logo && path.join(UPLOADS, path.basename(logo))
  if (own && fs.existsSync(own)) return own
  return fs.existsSync(DEFAULT_LOGO) ? DEFAULT_LOGO : null
}

const lines = v => String(v || '').split(/\n+/).map(s => s.trim()).filter(Boolean)
const webHref = w => (/^https?:\/\//i.test(w) ? w : `https://${w}`)

/** { text, html, attachments } à coller sous le message. */
function buildSignature(team, company = {}) {
  const name    = company.name || ''
  const phone   = lines(company.phone).join(' – ')
  const address = [...lines(company.address), company.city].filter(Boolean).join(', ')
  const { email, website } = company
  const logo = logoFile(company.logo)

  const text = ['-- ', team, name, phone && `Tél : ${phone}`, [email, website].filter(Boolean).join(' · '), address]
    .filter(Boolean).join('\n')

  const e = escapeHtml
  const link = 'color:#c2410c;text-decoration:none'
  const contact = [
    email && `<a href="mailto:${e(email)}" style="${link}">${e(email)}</a>`,
    website && `<a href="${e(webHref(website))}" style="${link}">${e(website)}</a>`,
  ].filter(Boolean).join(' &nbsp;·&nbsp; ')
  const html = `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;border-collapse:collapse;font-family:Arial,Helvetica,sans-serif">
  <tr>
    ${logo ? `<td style="padding:4px 18px 4px 0;vertical-align:middle;border-right:2px solid #f97316">
      <img src="cid:${LOGO_CID}" width="150" alt="${e(name)}" style="display:block;width:150px;max-width:150px;height:auto;border:0">
    </td>` : ''}
    <td style="padding:4px 0 4px ${logo ? 18 : 0}px;vertical-align:middle;font-size:12.5px;line-height:1.6;color:#475569">
      <div style="font-size:14px;font-weight:bold;color:#0f172a">${e(team)}</div>
      ${name ? `<div style="font-weight:bold;color:#c2410c;margin-bottom:4px">${e(name)}</div>` : ''}
      ${phone ? `<div>Tél : ${e(phone)}</div>` : ''}
      ${contact ? `<div>${contact}</div>` : ''}
      ${address ? `<div style="color:#94a3b8;font-size:11.5px">${e(address)}</div>` : ''}
    </td>
  </tr>
</table>`

  return {
    text,
    html,
    attachments: logo ? [{ filename: path.basename(logo), path: logo, cid: LOGO_CID, contentDisposition: 'inline' }] : [],
  }
}

async function sendMail({ to, cc, bcc, replyTo, subject, text, attachments = [], signature, trackUrl }) {
  if (!isConfigured()) {
    const err = new Error('L\'envoi d\'emails n\'est pas configuré sur le serveur (SMTP).')
    err.status = 503
    throw err
  }
  const from = process.env.SMTP_FROM || process.env.SMTP_USER
  try {
    const sig = { text: '', html: '', attachments: [], ...signature }
    // Pixel de suivi d'ouverture : en fin de message, invisible.
    if (trackUrl) sig.html += `<img src="${escapeHtml(trackUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0">`
    return await getTransport().sendMail({
      from, to, cc, bcc, replyTo, subject,
      text: sig.text ? `${stripBold(text)}\n\n${sig.text}` : stripBold(text),
      html: toHtml(text).replace(/<\/div>$/, `${sig.html}</div>`),
      attachments: [...attachments, ...sig.attachments],
    })
  } catch (e) {
    console.error('[billing:mail]', e.message)
    const err = new Error('L\'email n\'a pas pu être envoyé : le serveur de messagerie a refusé l\'envoi.')
    err.status = 502
    throw err
  }
}

module.exports = { isConfigured, sendMail, buildSignature, toHtml }
