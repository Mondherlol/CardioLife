const mongoose = require('mongoose')

const personSchema = new mongoose.Schema({
  name:  { type: String, trim: true },
  phone: { type: String, trim: true },
  email: { type: String, trim: true, lowercase: true },
}, { _id: false })

const clientSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
  },
  address: {
    street:      { type: String, trim: true },
    city:        { type: String, trim: true },
    governorate: { type: String, trim: true },
    gps: {
      lat: { type: Number },
      lng: { type: Number },
    },
  },
  contacts:         [personSchema],
  internalManagers: [personSchema],
  notes:            { type: String, trim: true },
  /* Coordonnées de facturation — recopiées sur chaque devis ou facture à sa
     finalisation (voir modules/billing). Toutes facultatives. */
  billing: {
    legalName:    { type: String, trim: true },   // raison sociale, si différente du nom
    taxId:        { type: String, trim: true },   // matricule fiscal
    address:      { type: String, trim: true },   // adresse de facturation, si différente
    email:        { type: String, trim: true, lowercase: true },
    vatExempt:    { type: Boolean, default: false },
    exemptionRef: { type: String, trim: true },   // n° d'attestation d'exonération
    paymentDays:  { type: Number, min: 0, max: 365 },
  },
  /* Créé depuis un devis, avant toute commande : un prospect devient client
     de fait dès qu'on travaille pour lui. */
  prospect:         { type: Boolean, default: false },
  // Client sous contrat de maintenance : pilote les contrôles périodiques.
  underContract:    { type: Boolean, default: false },
  // Nom de fichier du logo dans uploads/clients (null → initiales affichées).
  logo:             { type: String, default: null },
  documentsFolder: { type: mongoose.Schema.Types.ObjectId, ref: 'Document', default: null },
  isActive:        { type: Boolean, default: true },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
}, { timestamps: true })

clientSchema.index({ name: 'text', 'address.city': 'text' })

module.exports = mongoose.model('Client', clientSchema)
