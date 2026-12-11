const mongoose = require('mongoose')
const { Schema } = mongoose
const { KINDS, ALL_STATUSES, LINE_TYPES } = require('../constants')

/**
 * Document commercial : devis, facture ou avoir.
 *
 * Tous les montants sont des ENTIERS en millimes (voir services/calculator).
 *
 * Tant que `status === 'draft'`, le document se modifie librement et n'a pas de
 * numéro. La finalisation lui attribue son numéro, recopie les coordonnées du
 * client et de la société (`customer`, `company`) et le fige : modifier le
 * client ou les réglages ensuite ne change plus rien à un document émis. Une
 * facture émise ne se modifie ni ne se supprime — elle se corrige par un avoir.
 */

const lineSchema = new Schema({
  type:        { type: String, enum: LINE_TYPES, default: 'item' },
  product:     { type: Schema.Types.ObjectId, ref: 'Product' },
  reference:   { type: String, trim: true },
  label:       { type: String, trim: true },
  description: { type: String, trim: true },
  unit:        { type: String, trim: true },
  quantity:    { type: Number, default: 1 },
  unitPrice:   { type: Number, default: 0 },          // millimes HT
  discountPct: { type: Number, default: 0 },
  taxRate:     { type: Number, default: 19 },
  // Numéros de série livrés (bon de livraison), imprimés sous la désignation.
  serials:     { type: [String], default: undefined },
  // Calculés par le serveur :
  grossHT:      { type: Number, default: 0 },
  lineDiscount: { type: Number, default: 0 },
  totalHT:      { type: Number, default: 0 },
})

const taxSchema = new Schema({
  rate:   Number,
  base:   Number,
  amount: Number,
}, { _id: false })

const totalsSchema = new Schema({
  subtotalHT:     { type: Number, default: 0 },
  lineDiscounts:  { type: Number, default: 0 },
  globalDiscount: { type: Number, default: 0 },
  discountTotal:  { type: Number, default: 0 },
  netHT:          { type: Number, default: 0 },
  taxes:          { type: [taxSchema], default: [] },
  totalTax:       { type: Number, default: 0 },
  stampDuty:      { type: Number, default: 0 },
  totalTTC:       { type: Number, default: 0 },
}, { _id: false })

/* Coordonnées figées à la finalisation. */
const customerSchema = new Schema({
  name:         String,
  address:      String,
  taxId:        String,
  email:        String,
  phone:        String,
  contact:      String,
  vatExempt:    Boolean,
  exemptionRef: String,
  siteName:     String,
  siteAddress:  String,
}, { _id: false })

const companySchema = new Schema({
  name: String, logo: String, address: String, city: String, phone: String,
  email: String, website: String, taxId: String, footer: String, bankDetails: String,
}, { _id: false })

const historySchema = new Schema({
  action:   String,
  user:     { type: Schema.Types.ObjectId, ref: 'User' },
  userName: String,
  date:     { type: Date, default: Date.now },
  details:  String,
}, { _id: false })

const salesDocumentSchema = new Schema({
  kind:   { type: String, enum: KINDS, required: true, index: true },
  status: { type: String, enum: ALL_STATUSES, default: 'draft', index: true },

  number:     { type: String, trim: true },
  fiscalYear: { type: Number },
  sequence:   { type: Number },

  client: { type: Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
  site:   { type: Schema.Types.ObjectId, ref: 'Site' },
  // Recopié dès le brouillon pour les listes et la recherche ; figé à la finalisation.
  clientName: { type: String, trim: true },

  subject:    { type: String, trim: true },   // « Objet » imprimé en tête
  reference:  { type: String, trim: true },   // n° du bon de commande du client

  issueDate:  { type: Date },
  dueDate:    { type: Date },                 // facture : échéance de paiement
  validUntil: { type: Date },                 // devis : fin de validité
  // Devis sans date de validité : rien n'est imprimé et le devis n'expire pas.
  showValidity: { type: Boolean, default: true },
  // Devis : imprimer la TVA, le timbre et le total TTC. Sinon le devis
  // s'arrête au total HT (la colonne TVA des lignes reste).
  showTaxTotals: { type: Boolean, default: true },
  paymentDays: { type: Number, default: 30, min: 0, max: 365 },

  lines:             { type: [lineSchema], default: [] },
  globalDiscountPct: { type: Number, default: 0 },
  globalDiscountAmount: { type: Number, default: 0, min: 0 },   // millimes HT
  vatExempt:         { type: Boolean, default: false },
  // Timbre fiscal propre au document, en millimes ; absent = celui des réglages.
  stampOverride:     { type: Number, min: 0 },
  totals:            { type: totalsSchema, default: () => ({}) },
  amountInWords:     { type: String },
  amountInWordsHT:   { type: String },   // devis imprimé sans les totaux TVA / TTC
  // Facture émise : tenus à jour par services/payments (règlements et avoirs).
  amountPaid:        { type: Number, default: 0 },
  amountCredited:    { type: Number, default: 0 },
  balanceDue:        { type: Number },

  notes:         { type: String, trim: true },   // imprimé
  terms:         { type: String, trim: true },   // conditions imprimées
  internalNotes: { type: String, trim: true },   // jamais imprimé

  customer: { type: customerSchema },
  company:  { type: companySchema },

  // Filiation : devis → facture → avoir.
  sourceQuote:    { type: Schema.Types.ObjectId, ref: 'SalesDocument' },
  sourceInvoice:  { type: Schema.Types.ObjectId, ref: 'SalesDocument' },
  invoice:        { type: Schema.Types.ObjectId, ref: 'SalesDocument' },   // devis → sa facture
  // Versions d'un devis : la nouvelle pointe l'ancienne (`replaces`), l'ancienne
  // finalisée pointe sa remplaçante (`replacedBy`). `revision` : 1, 2, 3…
  replaces:       { type: Schema.Types.ObjectId, ref: 'SalesDocument' },
  replacedBy:     { type: Schema.Types.ObjectId, ref: 'SalesDocument' },
  revision:       { type: Number },
  replacedFrom:   { type: String },   // statut du devis au moment où il a été remplacé
  baseNumber:     { type: String },   // numéro de la première version
  creditNotes:    [{ type: Schema.Types.ObjectId, ref: 'SalesDocument' }],
  // Bons de livraison tirés d'un devis ou d'une facture ; une facture faite
  // depuis un BL pointe celui-ci (`sourceDelivery`), et le BL sa facture (`invoice`).
  deliveryNotes:  [{ type: Schema.Types.ObjectId, ref: 'SalesDocument' }],
  sourceDelivery: { type: Schema.Types.ObjectId, ref: 'SalesDocument' },

  // Bon de livraison : prix imprimés ou non, puis la livraison elle-même.
  showPrices:  { type: Boolean },
  deliveredAt: { type: Date },
  receivedBy:  { type: String, trim: true },
  // Articles du stock sortis à la livraison (ProductItem), pour la traçabilité.
  stockItems:  [{ type: Schema.Types.ObjectId, ref: 'ProductItem' }],
  stockExited: { type: Boolean },

  // Verrou de finalisation : deux clics simultanés ne numérotent pas deux fois.
  finalizing: { type: Boolean, select: false },

  history:     { type: [historySchema], default: [] },
  // Dernier envoi par email (destinataire et date), affiché sur la page du document.
  lastEmail:   { to: String, sentAt: Date },
  // Dernière relance de paiement envoyée (facture non soldée).
  lastReminder: { to: String, sentAt: Date },
  // Journal des envois, avec le suivi d'ouverture (pixel : voir billing/tracking.js).
  // `tracked` faux : envoyé sans pixel (serveur sans adresse publique).
  emails: {
    type: [new Schema({
      token:         { type: String, index: true },
      kind:          { type: String, enum: ['send', 'reminder'], default: 'send' },
      to:            String,
      cc:            String,
      subject:       String,
      sentAt:        Date,
      sentBy:        String,
      tracked:       { type: Boolean, default: false },
      opens:         { type: Number, default: 0 },
      firstOpenedAt: Date,
      lastOpenedAt:  Date,
    }, { _id: false })],
    default: [],
  },
  // Fichiers joints : facture signée, bon de commande, scan… (uploads/billing).
  attachments: [new Schema({
    name:       { type: String, required: true },   // nom d'origine
    file:       { type: String, required: true },   // nom sur le disque
    mime:       String,
    size:       Number,
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    userName:   String,
    uploadedAt: { type: Date, default: Date.now },
  })],
  createdBy:   { type: Schema.Types.ObjectId, ref: 'User' },
  finalizedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  finalizedAt: { type: Date },
}, { timestamps: true })

// Un numéro n'existe qu'une fois par type de document.
salesDocumentSchema.index(
  { kind: 1, number: 1 },
  { unique: true, partialFilterExpression: { number: { $type: 'string' } } },
)
salesDocumentSchema.index({ kind: 1, status: 1, issueDate: -1 })
salesDocumentSchema.index({ kind: 1, createdAt: -1 })
salesDocumentSchema.index({ client: 1, kind: 1, issueDate: -1 })
salesDocumentSchema.index({ kind: 1, status: 1, dueDate: 1 })

module.exports = mongoose.model('SalesDocument', salesDocumentSchema)
