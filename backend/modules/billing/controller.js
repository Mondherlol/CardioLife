const mongoose = require('mongoose')
const docs     = require('./services/documents')
const settings = require('./services/settings')
const payments = require('./services/payments')
const Client   = require('../../models/Client')
const Site     = require('../../models/Site')
const Product  = require('../../models/Product')
const Pack     = require('../../models/Pack')
const Intervention = require('../../models/Intervention')
const { searchRegex } = require('../../utils/textSearch')
const { htmlToText } = require('./services/htmlToText')
const SalesDocument = require('./models/SalesDocument')
const delivery = require('./services/delivery')

/**
 * Contrôleurs fins : ils lisent la requête, appellent un service, répondent.
 * Les règles métier vivent dans `services/`.
 */

/** Enveloppe : une erreur métier (`err.status`) devient une réponse lisible. */
const handle = fn => async (req, res) => {
  try {
    await fn(req, res)
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message })
    if (err.name === 'ValidationError' || err.name === 'CastError') {
      return res.status(422).json({ message: 'Données invalides.' })
    }
    console.error('[billing]', err)
    res.status(500).json({ message: 'Erreur serveur interne.' })
  }
}

/* ── Documents ──────────────────────────────────────────────── */

const list      = handle(async (req, res) => res.json(await docs.list(req.query)))
const stats     = handle(async (req, res) => res.json(await docs.stats()))
const getById   = handle(async (req, res) => res.json(await docs.getById(req.params.id)))
const preview   = handle(async (req, res) => res.json(await docs.preview(req.body || {})))
const create    = handle(async (req, res) => res.status(201).json(await docs.createDraft(req.body || {}, req.user)))
const update    = handle(async (req, res) => res.json(await docs.updateDraft(req.params.id, req.body || {}, req.user)))
const remove    = handle(async (req, res) => { await docs.deleteDraft(req.params.id); res.json({ ok: true }) })
const finalize  = handle(async (req, res) => res.json(await docs.finalize(req.params.id, req.user, req.body || {})))
const setStatus = handle(async (req, res) => res.json(await docs.setStatus(req.params.id, req.body?.status, req.user)))
// Devis → facture, ou bon de livraison → facture.
const convert   = handle(async (req, res) => {
  const src = mongoose.isValidObjectId(req.params.id) ? await SalesDocument.findById(req.params.id).select('kind').lean() : null
  res.status(201).json(src?.kind === 'deliveryNote'
    ? await delivery.invoiceFromDelivery(req.params.id, req.user)
    : await docs.convertToInvoice(req.params.id, req.user))
})
const createDelivery = handle(async (req, res) => res.status(201).json(await delivery.createFromSource(req.params.id, req.user)))
const deliver        = handle(async (req, res) => res.json(await delivery.deliver(req.params.id, req.body || {}, req.user)))
const stockItems     = handle(async (req, res) => res.json(await delivery.stockItems(req.query.product, req.query.client)))
const credit    = handle(async (req, res) => res.status(201).json(await docs.createCreditNote(req.params.id, req.user)))
const sendEmail = handle(async (req, res) => res.json(await docs.sendByEmail(req.params.id, req.body || {}, req.user)))
const mailStatus = handle(async (req, res) => res.json({ configured: require('./services/mailer').isConfigured() }))
const reopen = handle(async (req, res) => res.json(await docs.reopenInvoice(req.params.id, req.user)))
const addAttachment = handle(async (req, res) => res.status(201).json(await docs.addAttachment(req.params.id, req.file, req.user)))
const removeAttachment = handle(async (req, res) => res.json(await docs.removeAttachment(req.params.id, req.params.attId, req.user)))
// Fichier servi après authentification ; ?inline=1 pour l'ouvrir dans le navigateur.
const getAttachment = handle(async (req, res) => {
  const { att, filePath } = await docs.findAttachment(req.params.id, req.params.attId)
  res.setHeader('Content-Type', att.mime || 'application/octet-stream')
  res.setHeader('Content-Disposition',
    `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(att.name)}"; filename*=UTF-8''${encodeURIComponent(att.name)}`)
  res.sendFile(filePath, err => {
    if (err && !res.headersSent) res.status(404).json({ message: 'Fichier introuvable sur le serveur.' })
  })
})
const newVersion = handle(async (req, res) => res.status(201).json(await docs.newVersion(req.params.id, req.user)))
const duplicate = handle(async (req, res) => res.status(201).json(await docs.duplicate(req.params.id, req.user)))

/* ── Règlements ─────────────────────────────────────────────── */

// Réponse : la facture à jour (reste dû, statut, liste des règlements).
const addPayment = handle(async (req, res) => {
  await payments.addPayment(req.params.id, req.body || {}, req.user)
  res.status(201).json(await docs.getById(req.params.id))
})
const deletePayment = handle(async (req, res) => {
  const documentId = await payments.deletePayment(req.params.paymentId, req.user)
  res.json(await docs.getById(documentId))
})

/* ── Réglages ───────────────────────────────────────────────── */

const getSettings    = handle(async (req, res) => res.json(await settings.settingsView()))
const updateSettings = handle(async (req, res) => {
  await settings.updateSettings(req.body || {})
  res.json(await settings.settingsView())
})
const updateDocDefaults = handle(async (req, res) => {
  res.json(await settings.updateDocDefaults(req.params.kind, req.body || {}))
})

/* ── Données servies à l'éditeur ────────────────────────────────
   Le module a ses propres lectures : facturer ne doit pas exiger le droit de
   gérer les clients ou le stock. */

const lookupClients = handle(async (req, res) => {
  const q = String(req.query.q || '').trim()
  const filter = { isActive: true }
  if (q) filter.name = searchRegex(q)
  // ?prospect=true : prospects seuls ; ?prospect=false : clients seuls.
  if (req.query.prospect === 'true') filter.prospect = true
  else if (req.query.prospect === 'false') filter.prospect = { $ne: true }
  const clients = await Client.find(filter)
    .select('name address.city billing.taxId prospect')
    .sort({ name: 1 })
    .limit(Math.min(Number(req.query.limit) || 30, 100))
    .lean()
  res.json(clients)
})

const clientContext = handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Client introuvable.' })
  const [client, sites] = await Promise.all([
    Client.findById(req.params.id).select('name address billing contacts prospect createdAt').lean(),
    // Le parc de chaque site : ses DAE se citent dans les lignes (« Formation sur le DAE … N° … »).
    Site.find({ client: req.params.id, isActive: { $ne: false } })
      .select([
        'name address contacts deas._id deas.deviceType deas.serialNumber deas.location deas.status',
        'deas.product deas.installationDate deas.nextControlDate deas.controlType',
        'deas.electrodes.expiryDate deas.electrodes.kind deas.batteries.expiryDate',
      ].join(' '))
      .populate('deas.product', 'name brand')
      .sort({ name: 1 }).lean(),
  ])
  if (!client) return res.status(404).json({ message: 'Client introuvable.' })

  /* Dernier contrôle terminé de chaque appareil : la fiche de l'appareil
     d'abord, l'appareil visé par la visite ensuite, et l'unique DAE du site
     pour les visites d'avant le multi-DAE. */
  const lastControl = new Map()
  const done = await Intervention.find({
    site: { $in: sites.map(s => s._id) }, status: 'termine',
    controlType: { $in: ['semestriel', 'annuel', 'hors_contrat'] },
  }).select('site installation fiches.dea completedDate scheduledDate').lean()
  const note = (deaId, date) => {
    if (!deaId || !date) return
    const k = String(deaId)
    if (!lastControl.has(k) || lastControl.get(k) < date) lastControl.set(k, date)
  }
  for (const iv of done) {
    const date = iv.completedDate || iv.scheduledDate
    const ids = (iv.fiches || []).map(f => f.dea).filter(Boolean)
    if (ids.length) ids.forEach(id => note(id, date))
    else if (iv.installation) note(iv.installation, date)
    else {
      const site = sites.find(s => String(s._id) === String(iv.site))
      if (site?.deas?.length === 1) note(site.deas[0]._id, date)
    }
  }

  // La première péremption à venir, la plus proche : c'est celle qu'on surveille.
  const soonest = list => (list || []).map(x => x.expiryDate).filter(Boolean).sort((a, b) => new Date(a) - new Date(b))[0] || null

  sites.forEach(s => {
    s.deas = (s.deas || []).map(d => ({
      _id: d._id, model: d.product?.name || d.deviceType || 'DAE',
      brand: d.product?.brand || '',
      serialNumber: d.serialNumber || '', location: d.location || '', status: d.status || 'installe',
      installationDate: d.installationDate || null,
      nextControlDate:  d.nextControlDate || null,
      controlType:      d.controlType || '',
      lastControlDate:  lastControl.get(String(d._id)) || null,
      electrodesExpiry: soonest(d.electrodes),
      batteryExpiry:    soonest(d.batteries),
    }))
  })
  res.json({ client, sites })
})

/* ── Création rapide depuis l'éditeur ─────────────────────────
   Même enregistrement que la création normale (Client.create / Site.create),
   sans quitter le devis : le destinataire est souvent un prospect absent de
   la base. */

const clip = (v, max = 300) => String(v ?? '').trim().slice(0, max)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function cleanAddress(a = {}) {
  return { street: clip(a.street), city: clip(a.city, 120) }
}

function cleanPerson(p = {}, withRole = false) {
  const person = { name: clip(p.name, 120), phone: clip(p.phone, 40), email: clip(p.email, 160).toLowerCase() }
  if (withRole) person.role = clip(p.role, 80)
  if (person.email && !EMAIL_RE.test(person.email)) {
    const err = new Error('Adresse email invalide.')
    err.status = 422
    throw err
  }
  return person.name || person.phone || person.email ? person : null
}

async function createSiteFor(clientId, body, userId) {
  const name = clip(body?.name, 200)
  if (!name) {
    const err = new Error('Le nom du site est requis.')
    err.status = 422
    throw err
  }
  const contact = cleanPerson(body.contact, true)
  return Site.create({
    client: clientId, name, address: cleanAddress(body.address),
    contacts: contact ? [contact] : [], createdBy: userId,
  })
}

const quickCreateClient = handle(async (req, res) => {
  const b = req.body || {}
  const name = clip(b.name, 200)
  if (!name) return res.status(422).json({ message: 'Le nom du client est requis.' })
  const contact = cleanPerson(b.contact)
  if (b.site) cleanPerson(b.site.contact, true)   // valide avant de créer quoi que ce soit

  const client = await Client.create({
    name,
    address: cleanAddress(b.address),
    contacts: contact ? [contact] : [],
    billing: { taxId: clip(b.taxId, 60) || undefined },
    prospect: b.prospect !== false,
    createdBy: req.user._id,
  })
  const sites = b.site?.name ? [await createSiteFor(client._id, b.site, req.user._id)] : []
  res.status(201).json({ client: client.toObject(), sites: sites.map(s => s.toObject()) })
})

const quickCreateSite = handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Client introuvable.' })
  const exists = await Client.exists({ _id: req.params.id })
  if (!exists) return res.status(404).json({ message: 'Client introuvable.' })
  const site = await createSiteFor(req.params.id, req.body || {}, req.user._id)
  res.status(201).json(site)
})

/** Contact ajouté au client depuis une fenêtre d'envoi ; renvoie le contexte à jour. */
const addClientContact = handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Client introuvable.' })
  const person = cleanPerson(req.body || {})
  if (!person || !person.name) return res.status(422).json({ message: 'Le nom du contact est requis.' })
  const client = await Client.findByIdAndUpdate(req.params.id, { $push: { contacts: person } })
  if (!client) return res.status(404).json({ message: 'Client introuvable.' })
  const [fresh, sites] = await Promise.all([
    Client.findById(req.params.id).select('name address billing contacts prospect').lean(),
    Site.find({ client: req.params.id, isActive: { $ne: false } }).select('name address contacts').sort({ name: 1 }).lean(),
  ])
  res.status(201).json({ client: fresh, sites })
})

const BILLING_FIELDS = ['legalName', 'taxId', 'address', 'email', 'exemptionRef']

/** Coordonnées de facturation du client, modifiables depuis l'éditeur. */
const updateClientBilling = handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Client introuvable.' })
  const set = {}
  for (const key of BILLING_FIELDS) {
    if (req.body?.[key] !== undefined) set[`billing.${key}`] = String(req.body[key] ?? '').trim().slice(0, 500)
  }
  if (req.body?.vatExempt !== undefined) set['billing.vatExempt'] = !!req.body.vatExempt
  if (req.body?.paymentDays !== undefined) {
    const n = req.body.paymentDays === '' || req.body.paymentDays === null ? null : Math.round(Number(req.body.paymentDays))
    if (n !== null && !(n >= 0 && n <= 365)) return res.status(422).json({ message: 'Délai de paiement invalide.' })
    set['billing.paymentDays'] = n ?? undefined
  }
  const client = await Client.findByIdAndUpdate(req.params.id, { $set: set }, { new: true, runValidators: true })
    .select('name address billing contacts').lean()
  if (!client) return res.status(404).json({ message: 'Client introuvable.' })
  res.json(client)
})

/** Catalogue : produits et packs, avec leur prix de vente en millimes. */
const catalog = handle(async (req, res) => {
  const q = String(req.query.q || '').trim()
  const re = q ? searchRegex(q) : null
  const productFilter = { isActive: true, ...(re ? { $or: [{ name: re }, { reference: re }, { brand: re }] } : {}) }
  const [products, packs] = await Promise.all([
    Product.find(productFilter).select('name reference brand category salePrice description webCard.description')
      .sort({ name: 1 }).limit(20).lean(),
    Pack.find({ isActive: true, ...(re ? { $or: [{ name: re }, { description: re }, { 'services.name': re }] } : {}) })
      .select('name description realPrice products services')
      .populate('products.product', 'name reference salePrice')
      .sort({ name: 1 }).limit(10).lean(),
  ])
  const toMillimes = v => (v == null ? 0 : Math.round(Number(v) * 1000))
  res.json({
    products: products.map(p => ({
      _id: p._id, name: p.name, reference: p.reference, brand: p.brand, category: p.category,
      unitPrice: toMillimes(p.salePrice),
      // La fiche produit est rédigée en HTML pour le site : la ligne prend le texte.
      description: htmlToText(p.description || p.webCard?.description),
    })),
    packs: packs.map(p => ({
      _id: p._id, name: p.name, description: p.description,
      /* Prix du pack ; à défaut, la somme de son contenu (prix de vente ×
         quantité, plus les services) — une ligne à 0 passerait inaperçue. */
      unitPrice: toMillimes(p.realPrice != null ? p.realPrice
        : (p.products || []).reduce((t, x) => t + (Number(x.product?.salePrice) || 0) * (Number(x.quantity) || 1), 0)
          + (p.services || []).reduce((t, x) => t + (Number(x.price) || 0), 0)),
      content: [
        ...(p.products || []).filter(x => x.product).map(x => `${x.quantity} × ${x.product.name}`),
        ...(p.services || []).map(s => s.name),
      ],
    })),
  })
})

/* ── Prospects ─────────────────────────────────────────────────
   Les fiches clients ne listent pas les prospects : ils vivent ici, avec
   leurs devis. Un prospect sans document peut être supprimé. */

const listProspects = handle(async (req, res) => {
  const q = String(req.query.q || '').trim()
  const filter = { prospect: true }
  if (q) filter.name = searchRegex(q)
  const prospects = await Client.find(filter)
    .select('name address.city contacts billing.taxId createdAt isActive')
    .sort({ createdAt: -1 }).limit(500).lean()
  const stats = await SalesDocument.aggregate([
    { $match: { client: { $in: prospects.map(p => p._id) } } },
    { $group: {
      _id: '$client', count: { $sum: 1 }, quotes: { $sum: { $cond: [{ $eq: ['$kind', 'quote'] }, 1, 0] } },
      total: { $sum: { $cond: [{ $eq: ['$kind', 'quote'] }, '$totals.totalTTC', 0] } }, last: { $max: '$issueDate' },
    } },
  ])
  const byId = new Map(stats.map(s => [String(s._id), s]))
  res.json(prospects.map(p => {
    const s = byId.get(String(p._id))
    return { ...p, documents: s?.count || 0, quotes: s?.quotes || 0, quotesTotal: s?.total || 0, lastDocument: s?.last || null }
  }))
})

/** Le prospect devient client : il apparaît alors dans la liste des clients. */
const convertProspect = handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Prospect introuvable.' })
  const client = await Client.findOneAndUpdate({ _id: req.params.id, prospect: true }, { $set: { prospect: false } }, { new: true }).lean()
  if (!client) return res.status(404).json({ message: 'Prospect introuvable.' })
  res.json(client)
})

const deleteProspect = handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Prospect introuvable.' })
  const prospect = await Client.findOne({ _id: req.params.id, prospect: true }).select('_id').lean()
  if (!prospect) return res.status(404).json({ message: 'Prospect introuvable.' })
  // Ses devis et brouillons partent avec lui ; une facture, un avoir ou un bon
  // de livraison émis restent : ce prospect est alors à transformer en client.
  if (await SalesDocument.exists({ client: prospect._id, kind: { $in: ['invoice', 'creditNote', 'deliveryNote'] }, status: { $ne: 'draft' } })) {
    return res.status(409).json({ message: 'Ce prospect a des factures ou bons de livraison émis : transformez-le en client.' })
  }
  await SalesDocument.deleteMany({ client: prospect._id })
  await Site.deleteMany({ client: prospect._id })
  await Client.deleteOne({ _id: prospect._id })
  res.json({ ok: true })
})

module.exports = {
  list, stats, getById, preview, create, update, remove, finalize, setStatus, convert, credit, duplicate,
  sendEmail, mailStatus, newVersion, reopen, addAttachment, removeAttachment, getAttachment,
  addPayment, deletePayment,
  createDelivery, deliver, stockItems,
  getSettings, updateSettings, updateDocDefaults, lookupClients, clientContext, updateClientBilling, catalog,
  quickCreateClient, quickCreateSite, addClientContact, listProspects, convertProspect, deleteProspect,
}
