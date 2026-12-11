const mongoose = require('mongoose')
const { STATUSES, MODES, BADGES, PRICE_MODES, AVAILABILITY, DOCUMENT_KINDS } = require('../constants')

const localized = { fr: { type: String, default: '' }, en: { type: String, default: '' } }

const specSchema = new mongoose.Schema({
  label: localized,   // « Énergie de choc »
  value: localized,   // « 150 à 354 J »
}, { _id: false })

const imageSchema = new mongoose.Schema({
  path: { type: String, required: true },
  alt:  { type: String, default: '' },
}, { _id: false })

const documentSchema = new mongoose.Schema({
  path: { type: String, required: true },
  name: { type: String, required: true },
  kind: { type: String, enum: DOCUMENT_KINDS, default: 'datasheet' },
}, { _id: false })

/**
 * Fiche produit du site. Seules les fiches « published » sortent par l'API
 * publique, et seulement les champs listés dans `services/publicView.js`.
 */
const catalogProductSchema = new mongoose.Schema({
  slug:      { type: String, required: true, unique: true, trim: true, lowercase: true },
  status:    { type: String, enum: STATUSES, default: 'draft', index: true },
  order:     { type: Number, default: 0 },

  category:  { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogCategory', default: null, index: true },
  brand:     { type: String, trim: true, default: '' },
  reference: { type: String, trim: true, default: '' },
  mode:      { type: String, enum: [...MODES, null], default: null },
  badge:     { type: String, enum: [...BADGES, null], default: null },
  featured:  { type: Boolean, default: false },

  name:        localized,
  summary:     localized,
  description: localized,          // texte enrichi léger, voir richText.js
  highlights:  { fr: [String], en: [String] },
  specs:       [specSchema],

  images:    [imageSchema],        // la première est l'image principale
  documents: [documentSchema],

  price: {
    mode:      { type: String, enum: PRICE_MODES, default: 'quote' },
    amount:    { type: Number, min: 0, default: null },   // millimes, TTC
    compareAt: { type: Number, min: 0, default: null },   // prix barré, millimes TTC
  },
  availability: {
    mode:     { type: String, enum: AVAILABILITY, default: 'on_order' },
    leadTime: { type: String, trim: true, default: '' },  // « 5 à 10 jours »
  },

  // Produit du stock dont la fiche est issue. Sert à « auto » et à l'import.
  stockProduct: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null, index: true },
  related:      [{ type: mongoose.Schema.Types.ObjectId, ref: 'CatalogProduct' }],

  seo: { title: localized, description: localized },

  // Ancienne fiche WordPress : l'URL à rediriger pour garder le référencement.
  legacy: {
    wooId: { type: Number, default: null },
    slug:  { type: String, default: '' },
    url:   { type: String, default: '' },
  },

  publishedAt: { type: Date, default: null },
  createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true })

catalogProductSchema.index({ status: 1, order: 1 })
catalogProductSchema.index({ 'legacy.wooId': 1 }, { sparse: true })

module.exports = mongoose.model('CatalogProduct', catalogProductSchema)
