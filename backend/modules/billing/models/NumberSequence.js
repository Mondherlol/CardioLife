const mongoose = require('mongoose')

/**
 * Compteur de numérotation, un par type de document et par année :
 * `_id` = « invoice:2026 ». `last` est le dernier numéro attribué (0 = aucun).
 *
 * L'incrément est atomique (`$inc`) : deux factures validées au même instant
 * reçoivent deux numéros différents, ce que `countDocuments() + 1` ne garantit
 * pas.
 */
const numberSequenceSchema = new mongoose.Schema({
  _id:  { type: String },
  kind: { type: String, required: true },
  year: { type: Number, required: true },
  last: { type: Number, required: true, default: 0, min: 0 },
}, { timestamps: true })

module.exports = mongoose.model('NumberSequence', numberSequenceSchema)
