const mongoose = require('mongoose')
const SalesDocument = require('../models/SalesDocument')
const Payment       = require('../models/Payment')
const { normMillimes } = require('./calculator')

/**
 * Règlements des factures, et calcul de ce qui reste dû.
 *
 * Le statut d'une facture émise ne se coche plus à la main : il découle de
 * ses règlements et de ses avoirs (émise → partiellement payée → payée).
 */

function httpError(status, message) {
  const err = new Error(message)
  err.status = status
  return err
}

const toDay = v => {
  const d = v ? new Date(v) : new Date()
  if (Number.isNaN(d.getTime())) return null
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
}

const fmt = m => `${(m / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} DT`

const METHOD_LABELS = {
  virement: 'Virement', cheque: 'Chèque', especes: 'Espèces', traite: 'Traite', carte: 'Carte', autre: 'Autre',
}

/**
 * Recalcule réglé / avoirs / reste dû d'une facture, et son statut.
 * Appelé après chaque règlement, suppression de règlement ou avoir émis.
 */
async function settleInvoice(invoiceId, session) {
  const invoice = await SalesDocument.findById(invoiceId).session(session || null)
  if (!invoice || invoice.kind !== 'invoice' || invoice.status === 'draft') return invoice

  const [paid] = await Payment.aggregate([
    { $match: { document: invoice._id } },
    { $group: { _id: null, total: { $sum: { $add: ['$amount', { $ifNull: ['$withholding', 0] }] } } } },
  ]).session(session || null)

  const credits = await SalesDocument.find({ kind: 'creditNote', sourceInvoice: invoice._id, status: 'issued' })
    .select('totals.totalTTC').session(session || null).lean()

  const amountPaid     = paid?.total || 0
  const amountCredited = credits.reduce((s, c) => s + (c.totals?.totalTTC || 0), 0)

  invoice.amountPaid     = amountPaid
  invoice.amountCredited = amountCredited
  if (invoice.status === 'cancelled') {
    invoice.balanceDue = 0
  } else {
    invoice.balanceDue = Math.max(0, (invoice.totals?.totalTTC || 0) - amountCredited - amountPaid)
    invoice.status = invoice.balanceDue === 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'issued'
  }
  await invoice.save({ session })
  return invoice
}

async function listFor(documentId) {
  return Payment.find({ document: documentId }).sort({ date: 1, createdAt: 1 }).lean()
}

async function addPayment(invoiceId, body = {}, user) {
  if (!mongoose.isValidObjectId(invoiceId)) throw httpError(404, 'Facture introuvable.')
  const invoice = await settleInvoice(invoiceId)
  if (!invoice || invoice.kind !== 'invoice') throw httpError(404, 'Facture introuvable.')
  if (invoice.status === 'draft') throw httpError(422, 'Finalisez la facture avant d\'enregistrer un règlement.')
  if (invoice.status === 'cancelled') throw httpError(422, 'Cette facture est annulée par avoir.')
  if (invoice.balanceDue <= 0) throw httpError(422, 'Cette facture est déjà entièrement réglée.')

  const amount      = normMillimes(body.amount)
  const withholding = normMillimes(body.withholding)
  if (amount + withholding <= 0) throw httpError(422, 'Indiquez le montant réglé.')
  if (amount + withholding > invoice.balanceDue) {
    throw httpError(422, `Le règlement dépasse le reste à payer (${fmt(invoice.balanceDue)}).`)
  }

  const date = toDay(body.date)
  if (!date) throw httpError(422, 'Date de règlement invalide.')
  if (date > toDay()) throw httpError(422, 'La date de règlement ne peut pas être dans le futur.')

  const method = Payment.METHODS.includes(body.method) ? body.method : 'virement'
  const clip = (v, n) => String(v ?? '').trim().slice(0, n)

  const payment = await Payment.create({
    document: invoice._id,
    client: invoice.client,
    date, amount, withholding, method,
    reference: clip(body.reference, 120),
    bank:      clip(body.bank, 120),
    notes:     clip(body.notes, 1000),
    createdBy: user._id,
    createdByName: user.fullName || user.username,
  })

  invoice.history.push({
    action: 'Règlement',
    user: user._id, userName: user.fullName || user.username,
    details: `${fmt(amount + withholding)} — ${METHOD_LABELS[method]}${withholding ? ` (dont retenue ${fmt(withholding)})` : ''}`,
  })
  await invoice.save()
  await settleInvoice(invoice._id)
  return payment
}

async function deletePayment(paymentId, user) {
  if (!mongoose.isValidObjectId(paymentId)) throw httpError(404, 'Règlement introuvable.')
  const payment = await Payment.findById(paymentId)
  if (!payment) throw httpError(404, 'Règlement introuvable.')
  await Payment.deleteOne({ _id: payment._id })

  const invoice = await SalesDocument.findById(payment.document)
  if (invoice) {
    invoice.history.push({
      action: 'Règlement supprimé',
      user: user._id, userName: user.fullName || user.username,
      details: `${fmt(payment.amount + (payment.withholding || 0))} du ${payment.date.toLocaleDateString('fr-FR', { timeZone: 'UTC' })}`,
    })
    await invoice.save()
    await settleInvoice(invoice._id)
  }
  return payment.document
}

module.exports = { settleInvoice, listFor, addPayment, deletePayment, METHOD_LABELS }
