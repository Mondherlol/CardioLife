const Appointment = require('../models/Appointment')
const { archiveBon } = require('../utils/rapportArchive')

/**
 * Le technicien exécute le planning, il ne l'établit pas : les rendez-vous lui
 * sont assignés par le bureau. Il garde la lecture, pour voir ses journées.
 */
function isTechnicien(user) {
  return user.role === 'technicien'
}

function refusePlanning(res) {
  return res.status(403).json({
    message: 'Les rendez-vous sont planifiés par le bureau.',
  })
}

async function getAll(req, res) {
  try {
    const { start, end, type, status, client } = req.query
    const filter = {}
    if (start || end) {
      filter.start = {}
      if (start) filter.start.$gte = new Date(start)
      if (end)   filter.start.$lte = new Date(end)
    }
    // Les formations vivent désormais dans leur propre collection (Formation) ;
    // on les exclut ici pour éviter les doublons dans le planning / les fiches client.
    if (type)   filter.type   = type
    else        filter.type   = { $ne: 'formation' }
    if (status) filter.status = status
    if (client) filter.client = client

    const appointments = await Appointment.find(filter)
      .populate('client', 'name')
      .populate('assignedTo', 'fullName username')
      .sort({ start: 1 })

    res.json(appointments)
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

async function create(req, res) {
  try {
    if (isTechnicien(req.user)) return refusePlanning(res)

    const { title, start, end, allDay, type, status, description, client, clientName, installation, assignedTo } = req.body
    if (!title || !start) return res.status(422).json({ message: 'Titre et date de début requis.' })

    const appt = await Appointment.create({
      title, start, end, allDay, type, status, description,
      client:       client       || undefined,
      clientName:   clientName   || undefined,
      installation: installation || undefined,
      assignedTo:   Array.isArray(assignedTo) ? assignedTo : undefined,
      createdBy:    req.user._id,
    })
    res.status(201).json(appt)
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

async function update(req, res) {
  try {
    // Déplacer ou modifier un rendez-vous relève de la même autorité que le créer.
    if (isTechnicien(req.user)) return refusePlanning(res)

    const appt = await Appointment.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    )
    if (!appt) return res.status(404).json({ message: 'Rendez-vous introuvable.' })
    res.json(appt)
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

async function remove(req, res) {
  try {
    if (isTechnicien(req.user)) return refusePlanning(res)

    const appt = await Appointment.findByIdAndDelete(req.params.id)
    if (!appt) return res.status(404).json({ message: 'Rendez-vous introuvable.' })
    res.json({ message: 'Supprimé.' })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

/* ─── Bon d'intervention d'un rendez-vous « autre » ──────────── */
/**
 * Un rendez-vous « autre » (livraison, reprise, dépannage hors parc…) n'a ni
 * nature type ni appareil désigné : son bon porte des lignes libres, quantité
 * et libellé. Le technicien le règle et l'imprime sur place, comme ceux de ses
 * visites — le bon n'est pas le planning, il en garde donc l'accès.
 */
async function getBon(req, res) {
  try {
    const appt = await Appointment.findById(req.params.id)
      .populate('client', 'name')
      .populate('assignedTo', 'fullName username')
    if (!appt) return res.status(404).json({ message: 'Rendez-vous introuvable.' })
    res.json(appt)
  } catch (err) { res.status(500).json({ message: err.message }) }
}

const MAX_LIGNES = 100

async function saveBon(req, res) {
  try {
    const appt = await Appointment.findById(req.params.id)
    if (!appt) return res.status(404).json({ message: 'Rendez-vous introuvable.' })

    const { reference, bonCommande, signataire, lignes } = req.body
    if (!appt.bon) appt.bon = {}
    if (reference   !== undefined) appt.bon.reference   = String(reference || '').trim()
    if (bonCommande !== undefined) appt.bon.bonCommande = String(bonCommande || '').trim()
    if (signataire  !== undefined) {
      const name = String(signataire || '').trim()
      // La signature date du jour où le nom est saisi, pas de chaque sauvegarde.
      if (name !== (appt.bon.signataire || '')) appt.bon.signedAt = name ? new Date() : undefined
      appt.bon.signataire = name
    }
    if (lignes !== undefined) {
      if (!Array.isArray(lignes)) return res.status(400).json({ message: 'Lignes du bon invalides.' })
      // Une ligne sans libellé n'a rien à dire au client : elle tombe.
      appt.bon.lignes = lignes
        .map(l => ({
          label: String(l?.label || '').trim().slice(0, 1000),
          qty:   Number.isFinite(Number(l?.qty)) && Number(l.qty) >= 0 ? Number(l.qty) : 1,
        }))
        .filter(l => l.label)
        .slice(0, MAX_LIGNES)
    }
    appt.markModified('bon')
    await appt.save()
    res.json(appt)
  } catch (err) { res.status(500).json({ message: err.message }) }
}

/* Bon rangé dans les documents du client (dernière version). Sans client, il
   n'y a pas de dossier où le ranger : on le dit sans en faire une erreur. */
async function saveBonPdf(req, res) {
  try {
    if (!req.file) return res.status(400).json({ message: 'Aucun PDF reçu.' })
    const appt = await Appointment.findById(req.params.id)
    if (!appt) return res.status(404).json({ message: 'Rendez-vous introuvable.' })
    if (!appt.client) return res.json({ document: null })

    const doc = await archiveBon(appt, 'appointment', req.file.buffer, req.user._id)
    if (String(appt.bonDocument || '') !== String(doc._id)) {
      await Appointment.updateOne({ _id: appt._id }, { bonDocument: doc._id }, { timestamps: false })
    }
    res.json({ document: doc })
  } catch (err) { res.status(500).json({ message: err.message }) }
}

module.exports = { getAll, create, update, remove, getBon, saveBon, saveBonPdf }
