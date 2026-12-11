/**
 * Reprise du catalogue de l'ancien cardiolife.tn dans le module e-commerce.
 *   node modules/commerce/scripts/importLegacy.js
 * Sans risque à relancer : ce qui existe déjà n'est ni recréé ni écrasé.
 * Même opération que le bouton « Reprendre l'ancien catalogue » de l'écran E-commerce.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../../.env') })
const mongoose = require('mongoose')
const { importLegacyCatalog } = require('../services/importer')

mongoose.connect(process.env.MONGODB_URI)
  .then(() => importLegacyCatalog(null))
  .then(r => { console.log('Import terminé :', r); return mongoose.disconnect() })
  .catch(err => { console.error(err); process.exit(1) })
