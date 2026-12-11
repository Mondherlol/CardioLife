import { get, post, put, patch, del, upload, download, API_BASE } from './http'

const qs = params => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString()
  return s ? `?${s}` : ''
}

/* ── Documents (devis, factures, avoirs) ── */
export const listDocuments   = (params = {}) => get(`/billing/documents${qs(params)}`)
export const getDocument     = id            => get(`/billing/documents/${id}`)
export const createDocument  = data          => post('/billing/documents', data)
export const updateDocument  = (id, data)    => patch(`/billing/documents/${id}`, data)
export const deleteDocument  = id            => del(`/billing/documents/${id}`)
export const finalizeDocument = (id, body = {}) => post(`/billing/documents/${id}/finalize`, body)
export const setDocumentStatus = (id, status) => post(`/billing/documents/${id}/status`, { status })
export const convertToInvoice  = id => post(`/billing/documents/${id}/convert`)
export const createCreditNote  = id => post(`/billing/documents/${id}/credit-note`)
export const duplicateDocument = id => post(`/billing/documents/${id}/duplicate`)
// Devis envoyé → brouillon de sa version suivante (DV26-0001-2).
export const newQuoteVersion   = id => post(`/billing/documents/${id}/version`)
// Facture émise → brouillon (garde son numéro).
export const reopenInvoice     = id => post(`/billing/documents/${id}/reopen`)
// Bons de livraison : depuis un devis / une facture, puis la livraison (sortie de stock).
export const createDeliveryNote = id => post(`/billing/documents/${id}/delivery-note`)
export const deliverDocument    = (id, data) => post(`/billing/documents/${id}/deliver`, data)
export const listStockItems     = (product, client) => get(`/billing/stock-items${qs({ product, client })}`)
export const previewDocument   = data => post('/billing/preview', data)
// Envoi par email : { to, cc, subject, message, pdf (data URI), filename }.
export const sendDocumentEmail = (id, data) => post(`/billing/documents/${id}/email`, data)
export const getMailStatus     = () => get('/billing/mail/status')

/* ── Pièces jointes ── */
export const uploadAttachment = (id, file) => {
  const fd = new FormData()
  fd.append('file', file)
  return upload(`/billing/documents/${id}/attachments`, fd)
}
export const deleteAttachment   = (id, attId) => del(`/billing/documents/${id}/attachments/${attId}`)
export const downloadAttachment = (id, att) => download(`/billing/documents/${id}/attachments/${att._id}`, att.name)
/** Ouvre la pièce jointe dans un nouvel onglet (fichier lu avec le jeton de session). */
export async function openAttachment(id, att) {
  const win = window.open('', '_blank')   // ouvert tout de suite : sinon bloqué comme pop-up
  const token = sessionStorage.getItem('token')
  const res = await fetch(`${API_BASE}/billing/documents/${id}/attachments/${att._id}?inline=1`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) { win?.close(); throw new Error('Fichier introuvable.') }
  const url = URL.createObjectURL(await res.blob())
  if (win) win.location.href = url
  else window.location.href = url
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
// Règlements : la réponse est la facture à jour (reste dû, statut, règlements).
export const addPayment        = (id, data) => post(`/billing/documents/${id}/payments`, data)
export const deletePayment     = paymentId => del(`/billing/payments/${paymentId}`)
export const getBillingStats   = ()   => get('/billing/stats')

/* ── Données de l'éditeur ── */
export const lookupBillingClients = (q = '', prospect) => get(`/billing/clients${qs({ q, limit: 50, prospect })}`)
export const getBillingClient     = id => get(`/billing/clients/${id}`)
export const updateClientBilling  = (id, data) => put(`/billing/clients/${id}/billing`, data)
export const addClientContact     = (id, data) => post(`/billing/clients/${id}/contacts`, data)
export const searchCatalog        = (q = '') => get(`/billing/catalog${qs({ q })}`)
// Création rapide sans quitter l'éditeur : client (+ site), ou site d'un client.
export const quickCreateClient    = data => post('/billing/clients', data)
export const quickCreateSite      = (clientId, data) => post(`/billing/clients/${clientId}/sites`, data)

/* ── Prospects ── */
export const listProspects   = (q = '') => get(`/billing/prospects${qs({ q })}`)
export const convertProspect = id => post(`/billing/prospects/${id}/convert`)
export const deleteProspect  = id => del(`/billing/prospects/${id}`)

/* ── Réglages ── */
export const getBillingSettings    = ()   => get('/billing/settings')
export const updateBillingSettings = data => put('/billing/settings', data)
// Modèle des nouveaux documents (kind : 'quote' | 'invoice').
export const updateDocDefaults     = (kind, data) => put(`/billing/settings/defaults/${kind}`, data)

/* ── Libellés ── */
export const KIND_LABELS = { quote: 'Devis', invoice: 'Facture', creditNote: 'Avoir', deliveryNote: 'Bon de livraison' }
export const KIND_TITLES = { quote: 'DEVIS', invoice: 'FACTURE', creditNote: 'AVOIR', deliveryNote: 'BON DE LIVRAISON' }

/* Liste de chaque type de document : Devis et Factures sont deux entrées du
   menu ; les avoirs, qui corrigent une facture, sont un onglet de Factures. */
export const LIST_PATHS = { quote: '/devis', invoice: '/factures', creditNote: '/factures/avoirs', deliveryNote: '/livraisons' }

export const STATUS_META = {
  draft:     { label: 'Brouillon', cls: 'bl-status--draft' },
  sent:      { label: 'Envoyé',    cls: 'bl-status--sent' },
  accepted:  { label: 'Accepté',   cls: 'bl-status--ok' },
  refused:   { label: 'Refusé',    cls: 'bl-status--ko' },
  invoiced:  { label: 'Facturé',   cls: 'bl-status--done' },
  issued:    { label: 'Émise',     cls: 'bl-status--sent' },
  partial:   { label: 'Partiellement payée', cls: 'bl-status--partial' },
  paid:      { label: 'Payée',     cls: 'bl-status--ok' },
  cancelled: { label: 'Annulée',   cls: 'bl-status--ko' },
  replaced:  { label: 'Remplacé',  cls: 'bl-status--draft' },
  pending:   { label: 'À livrer',  cls: 'bl-status--sent' },
  delivered: { label: 'Livré',     cls: 'bl-status--ok' },
}

export const STATUSES_BY_KIND = {
  quote:      ['draft', 'sent', 'accepted', 'refused', 'invoiced', 'replaced'],
  invoice:    ['draft', 'issued', 'partial', 'paid', 'cancelled'],
  creditNote: ['draft', 'issued'],
  deliveryNote: ['draft', 'pending', 'delivered', 'cancelled'],
}

/** Libellé de statut, accordé au type (« Émis » pour un avoir). */
export const PAYMENT_METHODS = [
  { value: 'virement', label: 'Virement' },
  { value: 'cheque',   label: 'Chèque' },
  { value: 'especes',  label: 'Espèces' },
  { value: 'traite',   label: 'Traite' },
  { value: 'carte',    label: 'Carte' },
  { value: 'autre',    label: 'Autre' },
]
export const PAYMENT_METHOD_LABELS = Object.fromEntries(PAYMENT_METHODS.map(m => [m.value, m.label]))

export function statusLabel(kind, status) {
  if (kind === 'creditNote' && status === 'issued') return 'Émis'
  if (kind === 'deliveryNote' && status === 'cancelled') return 'Annulé'
  return STATUS_META[status]?.label || status
}

export function formatApiError(err) {
  if (err?.errors?.length) return err.errors.map(e => e.msg).join(' · ')
  return err?.message || 'Une erreur est survenue.'
}
