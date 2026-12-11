const mongoose = require('mongoose')
const { Schema } = mongoose

/**
 * Règlement (encaissement) d'une facture. Montants en millimes.
 *
 * `withholding` : retenue à la source opérée par le client (administrations,
 * établissements publics). Elle solde la facture au même titre que l'argent
 * reçu — le client la reverse à l'État et remet un certificat.
 *
 * Un règlement vise aujourd'hui une seule facture (`document`). Un virement
 * couvrant plusieurs factures s'enregistre en autant de règlements.
 */
const METHODS = ['virement', 'cheque', 'especes', 'traite', 'carte', 'autre']

const paymentSchema = new Schema({
  document:    { type: Schema.Types.ObjectId, ref: 'SalesDocument', required: true, index: true },
  client:      { type: Schema.Types.ObjectId, ref: 'Client', index: true },
  date:        { type: Date, required: true },
  amount:      { type: Number, required: true, min: 0 },
  withholding: { type: Number, default: 0, min: 0 },
  method:      { type: String, enum: METHODS, default: 'virement' },
  reference:   { type: String, trim: true },   // n° de chèque, de virement, de traite
  bank:        { type: String, trim: true },
  notes:       { type: String, trim: true },
  createdBy:     { type: Schema.Types.ObjectId, ref: 'User' },
  createdByName: { type: String, trim: true },
}, { timestamps: true })

paymentSchema.index({ client: 1, date: -1 })

module.exports = mongoose.model('Payment', paymentSchema)
module.exports.METHODS = METHODS
