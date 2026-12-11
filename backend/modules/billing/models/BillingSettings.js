const mongoose = require('mongoose')

/**
 * Réglages de la facturation — document unique.
 *
 * Rien n'est écrit en dur dans le code : taux de TVA, timbre, préfixes et
 * mentions changent avec la loi de finances ou la politique commerciale, et se
 * corrigent ici sans redéploiement. Montants en millimes.
 */
const taxRateSchema = new mongoose.Schema({
  rate:  { type: Number, required: true, min: 0, max: 100 },
  label: { type: String, trim: true },
}, { _id: false })

const docDefaultsSchema = () => new mongoose.Schema({
  showValidity:      { type: Boolean, default: true },   // devis seulement
  globalDiscountPct: { type: Number, default: 0, min: 0, max: 100 },
  notes:             { type: String, trim: true, default: '' },
  internalNotes:     { type: String, trim: true, default: '' },
}, { _id: false })

const billingSettingsSchema = new mongoose.Schema({
  taxRates: {
    type: [taxRateSchema],
    default: () => ([
      { rate: 19, label: 'TVA 19 %' },
      { rate: 13, label: 'TVA 13 %' },
      { rate: 7,  label: 'TVA 7 %' },
      { rate: 0,  label: 'Exonéré' },
    ]),
  },
  defaultTaxRate: { type: Number, default: 19 },

  // Timbre fiscal par facture, en millimes. Les avoirs n'en portent pas.
  stampDuty:       { type: Number, default: 1000, min: 0 },
  stampOnQuotes:   { type: Boolean, default: true },

  prefixes: {
    quote:      { type: String, trim: true, default: 'DV' },
    invoice:    { type: String, trim: true, default: 'FA' },
    creditNote: { type: String, trim: true, default: 'AV' },
    deliveryNote: { type: String, trim: true, default: 'BL' },
  },
  numberPadding: { type: Number, default: 4, min: 3, max: 8 },
  // Format court (DV26-0100) : passe une fois l'ancien remplissage par défaut (5) à 4.
  numberFormatV: { type: Number },

  quoteValidityDays: { type: Number, default: 30, min: 1, max: 365 },
  paymentDays:       { type: Number, default: 30, min: 0, max: 365 },

  // Signature des emails : un nom d'équipe, jamais celui de l'utilisateur connecté.
  emailSignature: { type: String, trim: true, default: "L'équipe commerciale" },

  bankDetails: { type: String, trim: true, default: 'BIAT — RIB 08 307 0005910015690 80' },
  // Conditions imprimées : vides par défaut, réglées depuis le « Modèle » de l'éditeur.
  quoteTerms:   { type: String, trim: true, default: '' },
  invoiceTerms: { type: String, trim: true, default: '' },

  // Modèle appliqué à chaque nouveau devis / nouvelle facture, réglé depuis
  // l'éditeur (bouton « Modèle »). Validité, délai et conditions : champs ci-dessus.
  docDefaults: {
    quote:   { type: docDefaultsSchema(), default: () => ({}) },
    invoice: { type: docDefaultsSchema(), default: () => ({}) },
  },
}, { timestamps: true })

module.exports = mongoose.model('BillingSettings', billingSettingsSchema)
