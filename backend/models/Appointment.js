const mongoose = require('mongoose')

const appointmentSchema = new mongoose.Schema({
  title:        { type: String, required: true, trim: true },
  start:        { type: Date,   required: true },
  end:          { type: Date },
  allDay:       { type: Boolean, default: false },
  type:         { type: String, enum: ['controle','intervention','installation','formation','reunion','autre'], default: 'autre' },
  status:       { type: String, enum: ['planifie','en_cours','fait','annule'], default: 'planifie' },
  description:  { type: String, trim: true },
  client:       { type: mongoose.Schema.Types.ObjectId, ref: 'Client' },
  clientName:   { type: String, trim: true },
  // _id du DEA concerné dans `Site.deas`.
  installation: { type: mongoose.Schema.Types.ObjectId },
  assignedTo:   [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  createdBy:    { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  /* Bon d'intervention d'un rendez-vous « autre » : rien ne dit d'avance ce qui
     a été fait, les lignes (quantité + libellé) se saisissent librement. */
  bon: {
    reference:   { type: String, trim: true },
    bonCommande: { type: String, trim: true },
    signataire:  { type: String, trim: true },
    signedAt:    Date,
    lignes:      {
      type: [{
        _id:   false,
        qty:   { type: Number, min: 0 },
        label: { type: String, trim: true },
      }],
      default: undefined,
    },
  },
  // Bon rangé dans les documents du client (dernière version).
  bonDocument:  { type: mongoose.Schema.Types.ObjectId, ref: 'Document' },
}, { timestamps: true })

appointmentSchema.index({ start: 1 })

module.exports = mongoose.model('Appointment', appointmentSchema)
