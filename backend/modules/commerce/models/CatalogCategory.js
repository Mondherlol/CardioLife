const mongoose = require('mongoose')

const localized = { fr: { type: String, trim: true, default: '' }, en: { type: String, trim: true, default: '' } }

/** Rayon du site (Défibrillateurs, Électrodes et batteries…). Indépendant des catégories du stock. */
const catalogCategorySchema = new mongoose.Schema({
  slug:        { type: String, required: true, unique: true, trim: true, lowercase: true },
  name:        localized,
  description: localized,
  // Sous-rayon : facultatif, un seul niveau suffit pour l'instant.
  parent:      { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogCategory', default: null },
  image:       { type: String, trim: true, default: '' },
  order:       { type: Number, default: 0 },
  isVisible:   { type: Boolean, default: true },
}, { timestamps: true })

catalogCategorySchema.index({ order: 1 })

module.exports = mongoose.model('CatalogCategory', catalogCategorySchema)
