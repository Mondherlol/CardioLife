const mongoose = require('mongoose')
const SalesDocument = require('../models/SalesDocument')
const Client        = require('../../../models/Client')
const Site          = require('../../../models/Site')
const AppSettings   = require('../../../models/AppSettings')
const { computeDocument, normPct } = require('./calculator')
const { amountInWords } = require('./amountInWords')
const numbering = require('./numbering')
const mailer    = require('./mailer')
const { newTracker } = require('../tracking')
const payments  = require('./payments')
const { getSettings } = require('./settings')
const { KIND_LABELS, STATUSES, ALL_STATUSES, TRANSITIONS, LINE_TYPES } = require('../constants')

/**
 * Cycle de vie des documents commerciaux — la seule porte d'entrée pour les
 * modifier. Les contrôleurs ne touchent jamais un document directement.
 */

/* ── Erreurs métier ─────────────────────────────────────────── */

function httpError(status, message) {
  const err = new Error(message)
  err.status = status
  return err
}
const notFound = () => httpError(404, 'Document introuvable.')

/* ── Dates ──────────────────────────────────────────────────── */

/** « AAAA-MM-JJ » ou Date → minuit UTC du jour. Invalide → null. */
function toDay(v) {
  if (!v) return null
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return null
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
}
const today   = () => toDay(new Date())
const addDays = (d, n) => new Date(d.getTime() + n * 86400000)

/* ── Transactions ───────────────────────────────────────────── */

let txSupport
/** Les transactions n'existent que sur un replica set. Sinon on s'en passe :
    le verrou de finalisation et l'incrément atomique gardent la numérotation
    correcte, seule une panne entre deux écritures pourrait laisser un trou. */
async function supportsTransactions() {
  if (txSupport !== undefined) return txSupport
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 })
    txSupport = !!hello.setName
  } catch {
    txSupport = false
  }
  return txSupport
}

async function inTransaction(fn) {
  if (!(await supportsTransactions())) return fn(undefined)
  const session = await mongoose.startSession()
  try {
    let result
    await session.withTransaction(async () => { result = await fn(session) })
    return result
  } finally {
    await session.endSession()
  }
}

/* ── Saisie ─────────────────────────────────────────────────── */

const str = (v, max = 2000) => (v === undefined || v === null ? undefined : String(v).trim().slice(0, max))

function cleanLines(lines, settings) {
  if (!Array.isArray(lines)) return undefined
  if (lines.length > 500) throw httpError(422, 'Un document ne peut pas dépasser 500 lignes.')
  const allowedRates = new Set(settings.taxRates.map(t => t.rate))
  return lines.map(l => {
    const type = LINE_TYPES.includes(l?.type) ? l.type : 'item'
    const line = {
      type,
      label:       str(l.label, 300) || '',
      description: str(l.description, 2000) || '',
    }
    if (type !== 'item') return line
    const rate = Number(l.taxRate)
    return {
      ...line,
      product:     mongoose.isValidObjectId(l.product) ? l.product : undefined,
      reference:   str(l.reference, 80) || '',
      unit:        str(l.unit, 20) || '',
      quantity:    l.quantity,
      unitPrice:   l.unitPrice,
      discountPct: l.discountPct,
      taxRate:     allowedRates.has(rate) ? rate : settings.defaultTaxRate,
      serials:     cleanSerials(l.serials),
    }
  })
}

/** N° de série saisis : nettoyés, sans doublon, 200 au plus. */
function cleanSerials(v) {
  if (!Array.isArray(v)) return undefined
  const out = [...new Set(v.map(s => str(s, 80)).filter(Boolean))].slice(0, 200)
  return out.length ? out : undefined
}

/** Champs modifiables d'un brouillon. Le reste (numéro, statut, montants
    calculés, coordonnées figées) ne se saisit jamais. */
function applyDraftInput(doc, body, settings) {
  if (body.subject       !== undefined) doc.subject       = str(body.subject, 300)
  if (body.reference     !== undefined) doc.reference     = str(body.reference, 120)
  if (body.notes         !== undefined) doc.notes         = str(body.notes, 4000)
  if (body.terms         !== undefined) doc.terms         = str(body.terms, 4000)
  if (body.internalNotes !== undefined) doc.internalNotes = str(body.internalNotes, 4000)
  if (body.issueDate     !== undefined) doc.issueDate     = toDay(body.issueDate) || undefined
  if (body.validUntil    !== undefined) doc.validUntil    = toDay(body.validUntil) || undefined
  if (body.showValidity  !== undefined) doc.showValidity  = body.showValidity !== false
  if (doc.showValidity === false) doc.validUntil = undefined
  if (body.showTaxTotals !== undefined && doc.kind === 'quote') doc.showTaxTotals = body.showTaxTotals !== false
  if (body.vatExempt     !== undefined) doc.vatExempt     = !!body.vatExempt
  if (body.showPrices    !== undefined && doc.kind === 'deliveryNote') doc.showPrices = !!body.showPrices
  if (body.globalDiscountPct !== undefined) doc.globalDiscountPct = normPct(body.globalDiscountPct)
  if (body.globalDiscountAmount !== undefined) {
    const a = Math.round(Number(body.globalDiscountAmount))
    doc.globalDiscountAmount = Number.isFinite(a) && a > 0 ? a : 0
  }
  // Une seule remise globale : en montant, ou en pourcentage.
  if (doc.globalDiscountAmount > 0) doc.globalDiscountPct = 0
  // Timbre : un montant en millimes le fixe pour ce document, null revient aux réglages.
  if (body.stampDuty !== undefined) {
    const m = Math.round(Number(body.stampDuty))
    doc.stampOverride = body.stampDuty === null || body.stampDuty === '' || !Number.isFinite(m) || m < 0
      ? undefined : m
  }
  if (body.paymentDays !== undefined) {
    const n = Math.round(Number(body.paymentDays))
    if (Number.isFinite(n) && n >= 0 && n <= 365) doc.paymentDays = n
  }
  if (body.site !== undefined) doc.site = mongoose.isValidObjectId(body.site) ? body.site : undefined
  const lines = cleanLines(body.lines, settings)
  if (lines) doc.lines = lines
}

/** Recalcule lignes et totaux d'un document à partir de ses saisies. */
function recompute(doc, settings) {
  const byDefault = doc.kind === 'invoice' || (doc.kind === 'quote' && settings.stampOnQuotes)
    ? settings.stampDuty : 0
  // Les avoirs ne portent jamais de timbre ; ailleurs, le montant du document prime.
  const stamp = ['creditNote', 'deliveryNote'].includes(doc.kind) ? 0 : (doc.stampOverride ?? byDefault)
  const { lines, totals } = computeDocument({
    lines:             doc.lines.map(l => (l.toObject ? l.toObject() : l)),
    globalDiscountPct: doc.globalDiscountPct,
    globalDiscountAmount: doc.globalDiscountAmount,
    vatExempt:         doc.vatExempt,
    stampDuty:         stamp,
  })
  doc.lines  = lines
  doc.totals = totals
  doc.amountInWords = amountInWords(totals.totalTTC)
  doc.amountInWordsHT = amountInWords(totals.netHT)
}

function pushHistory(doc, user, action, details) {
  doc.history.push({ action, user: user?._id, userName: user?.fullName || user?.username, details })
}

/* ── Coordonnées figées ─────────────────────────────────────── */

function formatAddress(a = {}) {
  return [a.street, [a.city, a.governorate].filter(Boolean).join(', ')].filter(Boolean).join('\n')
}

async function customerSnapshot(doc) {
  const client = await Client.findById(doc.client).lean()
  if (!client) throw httpError(422, 'Le client de ce document n\'existe plus.')
  const b = client.billing || {}
  const site = doc.site ? await Site.findById(doc.site).select('name address').lean() : null
  const contact = client.contacts?.[0]
  return {
    name:         b.legalName || client.name,
    address:      b.address || formatAddress(client.address),
    taxId:        b.taxId || '',
    email:        b.email || contact?.email || '',
    phone:        contact?.phone || '',
    contact:      contact?.name || '',
    vatExempt:    !!doc.vatExempt,
    exemptionRef: doc.vatExempt ? (b.exemptionRef || '') : '',
    siteName:     site && site.name !== client.name ? site.name : '',
    siteAddress:  site ? formatAddress(site.address) : '',
  }
}

async function companySnapshot(settings) {
  const app = await AppSettings.findOne().lean()
  const c = app?.company || {}
  return {
    name: c.name, logo: c.logo, address: c.address, city: c.city, phone: c.phone,
    email: c.email, website: c.website, taxId: c.taxId, footer: c.footer,
    bankDetails: settings.bankDetails,
  }
}

/* ── Lecture ────────────────────────────────────────────────── */

const POPULATE = [
  { path: 'client', select: 'name address billing contacts prospect' },
  { path: 'site', select: 'name address' },
  { path: 'sourceQuote', select: 'number kind status' },
  { path: 'sourceInvoice', select: 'number kind status totals.totalTTC' },
  { path: 'invoice', select: 'number kind status' },
  { path: 'replaces', select: 'number kind status' },
  { path: 'replacedBy', select: 'number kind status' },
  { path: 'creditNotes', select: 'number kind status totals.totalTTC' },
  { path: 'deliveryNotes', select: 'number kind status deliveredAt' },
  { path: 'sourceDelivery', select: 'number kind status' },
  { path: 'createdBy', select: 'fullName username' },
]

async function getById(id) {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  let doc = await SalesDocument.findById(id).populate(POPULATE)
  if (!doc) throw notFound()
  // Facture émise avant les règlements (statut coché à la main) : on recalcule
  // une fois son reste dû et son statut, pour qu'ils disent la même chose.
  if (doc.kind === 'invoice' && doc.status !== 'draft' && doc.balanceDue == null) {
    await payments.settleInvoice(doc._id)
    doc = await SalesDocument.findById(id).populate(POPULATE)
  }
  const out = doc.toObject()
  out.payments = doc.kind === 'invoice' ? await payments.listFor(doc._id) : []
  if (doc.kind === 'invoice' && doc.status !== 'draft') out.reopenable = !(await reopenBlocker(doc))
  return out
}

/** Aperçu des montants pendant la saisie — rien n'est enregistré. */
async function preview(body) {
  const settings = await getSettings()
  const doc = { kind: body.kind, lines: [], globalDiscountPct: 0, globalDiscountAmount: 0, vatExempt: false }
  applyDraftInput(doc, body, settings)
  doc.lines = doc.lines || []
  recompute(doc, settings)
  return { lines: doc.lines, totals: doc.totals, amountInWords: doc.amountInWords, amountInWordsHT: doc.amountInWordsHT }
}

/* ── Création et modification des brouillons ───────────────── */

async function createDraft(body, user) {
  const settings = await getSettings()
  const kind = body.kind
  if (!['quote', 'invoice', 'deliveryNote'].includes(kind)) {
    throw httpError(422, 'Type de document invalide. Un avoir se crée depuis la facture qu\'il corrige.')
  }
  if (!mongoose.isValidObjectId(body.client)) throw httpError(422, 'Choisissez un client.')
  const client = await Client.findById(body.client).select('name billing').lean()
  if (!client) throw httpError(422, 'Client introuvable.')

  const doc = new SalesDocument({
    kind,
    client: client._id,
    clientName: client.name,
    vatExempt: !!client.billing?.vatExempt,
    paymentDays: client.billing?.paymentDays ?? settings.paymentDays,
    issueDate: today(),
    validUntil: kind === 'quote' ? addDays(today(), settings.quoteValidityDays) : undefined,
    terms: kind === 'quote' ? settings.quoteTerms : kind === 'invoice' ? settings.invoiceTerms : '',
    showPrices: kind === 'deliveryNote' ? false : undefined,
    createdBy: user._id,
  })
  applyDraftInput(doc, body, settings)
  recompute(doc, settings)
  pushHistory(doc, user, 'Création')
  await doc.save()
  return getById(doc._id)
}

async function loadDraft(id) {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const doc = await SalesDocument.findById(id)
  if (!doc) throw notFound()
  if (doc.status !== 'draft') {
    throw httpError(409, `${KIND_LABELS[doc.kind]} ${doc.number} est finalisé${doc.kind === 'invoice' ? 'e' : ''} : il ne se modifie plus.`)
  }
  return doc
}

async function updateDraft(id, body, user) {
  const settings = await getSettings()
  const doc = await loadDraft(id)
  if (body.client !== undefined && String(body.client) !== String(doc.client)) {
    if (doc.sourceInvoice) throw httpError(422, 'Le client d\'un avoir est celui de la facture.')
    const client = await Client.findById(body.client).select('name billing').lean()
    if (!client) throw httpError(422, 'Client introuvable.')
    doc.client = client._id
    doc.clientName = client.name
    doc.site = undefined
    if (body.vatExempt === undefined) doc.vatExempt = !!client.billing?.vatExempt
  }
  applyDraftInput(doc, body, settings)
  recompute(doc, settings)
  await doc.save()
  return getById(doc._id)
}

async function deleteDraft(id) {
  const doc = await loadDraft(id)
  if (doc.number) {
    throw httpError(409, `${KIND_LABELS[doc.kind]} ${doc.number} a déjà un numéro : finalisez-la à nouveau, ou annulez-la par un avoir.`)
  }
  await SalesDocument.deleteOne({ _id: doc._id, status: 'draft' })
  // Ses pièces jointes partent avec lui.
  for (const a of doc.attachments || []) {
    await fsp.unlink(path.join(BILLING_UPLOAD_DIR, path.basename(a.file))).catch(() => {})
  }
  // Le devis converti redevient « accepté » si sa facture brouillon disparaît.
  if (doc.sourceQuote) {
    await SalesDocument.updateOne(
      { _id: doc.sourceQuote, invoice: doc._id },
      { $set: { status: 'accepted' }, $unset: { invoice: 1 } },
    )
  }
  if (doc.sourceInvoice) {
    await SalesDocument.updateOne({ _id: doc.sourceInvoice }, { $pull: { creditNotes: doc._id } })
  }
  if (doc.kind === 'deliveryNote') {
    await SalesDocument.updateMany(
      { _id: { $in: [doc.sourceQuote, doc.sourceInvoice].filter(Boolean) } },
      { $pull: { deliveryNotes: doc._id } },
    )
  }
  // Facture tirée d'un BL : le BL redevient « à facturer ».
  if (doc.sourceDelivery) {
    await SalesDocument.updateOne({ _id: doc.sourceDelivery, invoice: doc._id }, { $unset: { invoice: 1 } })
  }
}

/* ── Finalisation ───────────────────────────────────────────── */

/** Ce qu'un avoir peut rendre d'une facture : tout, sauf le timbre fiscal,
    qui reste acquis au Trésor. */
const creditable = invoice => (invoice.totals?.totalTTC || 0) - (invoice.totals?.stampDuty || 0)

/** Somme TTC des avoirs déjà émis sur une facture. */
async function creditedAmount(invoiceId, exceptId) {
  const rows = await SalesDocument.find({
    kind: 'creditNote', sourceInvoice: invoiceId, status: 'issued',
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  }).select('totals.totalTTC').lean()
  return rows.reduce((s, r) => s + (r.totals?.totalTTC || 0), 0)
}

async function checkBeforeFinalize(doc, issueDate) {
  const items = doc.lines.filter(l => l.type === 'item')
  if (!items.length) throw httpError(422, 'Ajoutez au moins une ligne chiffrée.')
  if (items.some(l => !l.label)) throw httpError(422, 'Chaque ligne doit avoir une désignation.')
  if (items.some(l => !(l.quantity > 0))) throw httpError(422, 'Chaque ligne doit avoir une quantité positive.')
  // Le timbre seul ne fait pas une facture : il faut un montant HT.
  if (['invoice', 'creditNote'].includes(doc.kind) && doc.totals.netHT <= 0) throw httpError(422, 'Le montant HT doit être positif.')

  // Devis et bons de livraison : pas de contrainte de date ni de montant.
  if (['quote', 'deliveryNote'].includes(doc.kind)) return
  // Factures et avoirs : la date ne précède pas celle du dernier document émis.
  // Numéros et dates doivent progresser ensemble.
  if (issueDate > today()) throw httpError(422, 'La date d\'émission ne peut pas être dans le futur.')

  /* Facture remise en brouillon : elle garde son numéro, sa date reste donc
     entre celle de la facture qui la précède et celle qui la suit. */
  if (doc.number && doc.sequence && doc.fiscalYear) {
    const near = (cmp, dir) => SalesDocument.findOne({
      kind: doc.kind, status: { $ne: 'draft' }, number: { $type: 'string' }, _id: { $ne: doc._id },
      fiscalYear: doc.fiscalYear, sequence: cmp,
    }).sort({ sequence: dir }).select('number issueDate').lean()
    const [prev, next] = await Promise.all([near({ $lt: doc.sequence }, -1), near({ $gt: doc.sequence }, 1)])
    const fr = d => toDay(d).toLocaleDateString('fr-FR')
    if (prev?.issueDate && issueDate < toDay(prev.issueDate)) {
      throw httpError(422, `${doc.number} ne peut pas être datée avant ${prev.number} (${fr(prev.issueDate)}).`)
    }
    if (next?.issueDate && issueDate > toDay(next.issueDate)) {
      throw httpError(422, `${doc.number} ne peut pas être datée après ${next.number} (${fr(next.issueDate)}) : gardez une date entre ses voisines.`)
    }
  } else {
  const last = await SalesDocument.findOne({
    kind: doc.kind, status: { $ne: 'draft' }, number: { $type: 'string' }, _id: { $ne: doc._id },
  }).sort({ issueDate: -1 }).select('number issueDate').lean()
  if (last?.issueDate && issueDate < toDay(last.issueDate)) {
    throw httpError(422,
      `La date d'émission ne peut pas précéder celle de ${last.number} (${toDay(last.issueDate).toLocaleDateString('fr-FR')}).`)
  }
  }

  if (doc.kind === 'creditNote') {
    const invoice = await SalesDocument.findById(doc.sourceInvoice).select('totals status number').lean()
    if (!invoice || invoice.status === 'draft') throw httpError(422, 'La facture corrigée n\'est pas émise.')
    const already = await creditedAmount(doc.sourceInvoice, doc._id)
    if (already + doc.totals.totalTTC > creditable(invoice)) {
      throw httpError(422, `L'avoir dépasse le montant restant de ${invoice.number}.`)
    }
  }
}

/**
 * Finalise un brouillon : numéro, date, coordonnées figées.
 * Devis → « envoyé », facture et avoir → « émis ».
 */
async function finalize(id, user, { issueDate: wanted } = {}) {
  const settings = await getSettings()

  // Verrou : un second clic simultané trouve le document déjà pris.
  const locked = await SalesDocument.findOneAndUpdate(
    { _id: id, status: 'draft', finalizing: { $ne: true } },
    { $set: { finalizing: true } },
    { new: true },
  )
  if (!locked) {
    const exists = await SalesDocument.exists({ _id: id })
    if (!exists) throw notFound()
    throw httpError(409, 'Ce document est déjà finalisé ou en cours de finalisation.')
  }

  let rank, year, kind
  try {
    const doc = locked
    const issueDate = toDay(wanted) || doc.issueDate || today()
    recompute(doc, settings)
    await checkBeforeFinalize(doc, issueDate)

    const customer = await customerSnapshot(doc)
    const company  = await companySnapshot(settings)
    kind = doc.kind
    year = issueDate.getUTCFullYear()

    // Nouvelle version d'un devis : elle garde le numéro de la première, suivi
    // de son rang (DV26-0001-2), sans consommer de numéro.
    const previous = doc.replaces ? await SalesDocument.findById(doc.replaces) : null
    if (previous && !['sent', 'accepted', 'refused'].includes(previous.status)) {
      throw httpError(409, `Le devis ${previous.number} a déjà été ${previous.status === 'invoiced' ? 'facturé' : 'remplacé'}.`)
    }

    // Facture remise en brouillon : elle garde son numéro, donc son exercice.
    const keepsNumber = !previous && !!doc.number
    if (keepsNumber && issueDate.getUTCFullYear() !== doc.fiscalYear) {
      throw httpError(422, `La facture ${doc.number} appartient à l'exercice ${doc.fiscalYear} : gardez une date de cette année.`)
    }

    await inTransaction(async session => {
      if (keepsNumber) {
        // numéro, exercice et rang inchangés
      } else if (previous) {
        doc.revision   = (previous.revision || 1) + 1
        doc.baseNumber = previous.baseNumber || previous.number
        doc.number     = `${doc.baseNumber}-${doc.revision}`
        doc.fiscalYear = previous.fiscalYear
        doc.sequence   = previous.sequence
      } else {
        rank = await numbering.takeNext(kind, year, session)
        doc.number     = numbering.format(settings.prefixes[kind] || { deliveryNote: 'BL' }[kind], year, rank, settings.numberPadding)
        doc.fiscalYear = year
        doc.sequence   = rank
      }
      doc.issueDate  = issueDate
      if (kind === 'invoice') {
        doc.dueDate    = addDays(issueDate, doc.paymentDays || 0)
        doc.amountPaid = 0
        doc.balanceDue = doc.totals.totalTTC
      }
      if (kind === 'quote' && doc.showValidity !== false && (!doc.validUntil || doc.validUntil < issueDate)) {
        doc.validUntil = addDays(issueDate, settings.quoteValidityDays)
      }
      doc.customer    = customer
      doc.company     = company
      doc.status      = { quote: 'sent', deliveryNote: 'pending' }[kind] || 'issued'
      doc.finalizedBy = user._id
      doc.finalizedAt = new Date()
      doc.set('finalizing', undefined)
      pushHistory(doc, user, 'Finalisation', doc.number)
      await doc.save({ session })

      if (previous) {
        previous.replacedFrom = previous.status   // le parcours garde la réponse du client
        previous.status     = 'replaced'
        previous.replacedBy = doc._id
        pushHistory(previous, user, 'Remplacé', doc.number)
        await previous.save({ session })
      }

      // Première facture d'un prospect : il devient client et entre dans la liste.
      if (kind === 'invoice') {
        await Client.updateOne({ _id: doc.client, prospect: true }, { $set: { prospect: false } }, { session })
      }

      if (kind === 'creditNote') {
        const invoice = await SalesDocument.findById(doc.sourceInvoice).session(session || null)
        const credited = (await creditedAmount(invoice._id, doc._id)) + doc.totals.totalTTC
        if (credited >= creditable(invoice)) invoice.status = 'cancelled'
        pushHistory(invoice, user, 'Avoir émis', doc.number)
        await invoice.save({ session })
        await payments.settleInvoice(invoice._id, session)
      }
    })
    rank = undefined
    return getById(doc._id)
  } catch (err) {
    // Sans transaction, on rend le numéro s'il a été pris sans être enregistré.
    if (rank !== undefined && !(await supportsTransactions())) {
      await numbering.giveBack(kind, year, rank).catch(() => {})
    }
    await SalesDocument.updateOne({ _id: id, status: 'draft' }, { $unset: { finalizing: 1 } })
    if (err.code === 11000) throw httpError(409, 'Ce numéro existe déjà. Réessayez : un nouveau numéro sera attribué.')
    throw err
  }
}

/* ── Statuts ────────────────────────────────────────────────── */

async function setStatus(id, status, user) {
  const doc = await SalesDocument.findById(id)
  if (!doc) throw notFound()
  const allowed = TRANSITIONS[doc.kind]?.[doc.status] || []
  if (!allowed.includes(status)) {
    throw httpError(422, 'Ce changement de statut n\'est pas possible.')
  }
  const from = doc.status
  doc.status = status
  pushHistory(doc, user, 'Statut', `${from} → ${status}`)
  await doc.save()
  return getById(doc._id)
}

/* ── Copies : conversion, avoir, duplication ────────────────── */

const copyLines = lines => lines.map(l => {
  const o = l.toObject ? l.toObject() : { ...l }
  delete o._id
  return o
})

/** Devis accepté (ou envoyé) → facture brouillon, lignes reprises. */
async function convertToInvoice(id, user) {
  const settings = await getSettings()
  const quote = await SalesDocument.findById(id)
  if (!quote || quote.kind !== 'quote') throw notFound()
  if (quote.invoice) throw httpError(409, 'Ce devis a déjà été facturé.')
  if (!['sent', 'accepted'].includes(quote.status)) {
    throw httpError(422, 'Seul un devis finalisé et non refusé peut être facturé.')
  }

  const invoice = new SalesDocument({
    kind: 'invoice',
    client: quote.client, clientName: quote.clientName, site: quote.site,
    subject: quote.subject, reference: quote.reference,
    lines: copyLines(quote.lines),
    globalDiscountPct: quote.globalDiscountPct,
    globalDiscountAmount: quote.globalDiscountAmount,
    vatExempt: quote.vatExempt,
    paymentDays: quote.paymentDays,
    issueDate: today(),
    notes: quote.notes,
    terms: settings.invoiceTerms,
    sourceQuote: quote._id,
    createdBy: user._id,
  })
  recompute(invoice, settings)
  pushHistory(invoice, user, 'Création', `Depuis le devis ${quote.number}`)
  await invoice.save()

  quote.status  = 'invoiced'
  quote.invoice = invoice._id
  pushHistory(quote, user, 'Facturé', 'Facture brouillon créée')
  await quote.save()
  return getById(invoice._id)
}

/** Facture émise → avoir brouillon du montant restant (modifiable pour un avoir partiel). */
async function createCreditNote(id, user) {
  const settings = await getSettings()
  const invoice = await SalesDocument.findById(id)
  if (!invoice || invoice.kind !== 'invoice') throw notFound()
  if (!['issued', 'partial', 'paid'].includes(invoice.status)) {
    throw httpError(422, 'Un avoir ne se fait que sur une facture émise et non annulée.')
  }
  if (invoice.status === 'issued' && !(await reopenBlocker(invoice))) {
    throw httpError(422, 'Cette facture n\'est pas payée : remettez-la en brouillon pour la corriger.')
  }
  const pending = await SalesDocument.exists({ kind: 'creditNote', sourceInvoice: invoice._id, status: 'draft' })
  if (pending) throw httpError(409, 'Un avoir brouillon existe déjà pour cette facture.')

  const credit = new SalesDocument({
    kind: 'creditNote',
    client: invoice.client, clientName: invoice.clientName, site: invoice.site,
    subject: `Avoir sur facture ${invoice.number}`,
    reference: invoice.reference,
    lines: copyLines(invoice.lines),
    globalDiscountPct: invoice.globalDiscountPct,
    globalDiscountAmount: invoice.globalDiscountAmount,
    vatExempt: invoice.vatExempt,
    paymentDays: 0,
    issueDate: today(),
    sourceInvoice: invoice._id,
    createdBy: user._id,
  })
  recompute(credit, settings)
  pushHistory(credit, user, 'Création', `Sur la facture ${invoice.number}`)
  await credit.save()

  invoice.creditNotes.push(credit._id)
  await invoice.save()
  return getById(credit._id)
}

/** Copie en brouillon, du même type (ou devis → devis, facture → facture). */
/**
 * Facture émise → brouillon, pour corriger une erreur. Elle garde son numéro
 * (aucun trou dans la numérotation) et ne se rouvre que si :
 *   - aucun règlement n'est enregistré (les supprimer d'abord) ;
 *   - aucun avoir ne la corrige ;
 *   - c'est la dernière facture numérotée (sinon les dates ne suivraient plus les numéros).
 */
/** Pourquoi une facture émise ne peut pas revenir en brouillon (null : elle le peut). */
async function reopenBlocker(doc) {
  if (['partial', 'paid'].includes(doc.status) || (doc.amountPaid || 0) > 0) {
    return 'Supprimez d\'abord les règlements de la facture.'
  }
  if (doc.status !== 'issued') return 'Cette facture ne peut plus être remise en brouillon.'
  if ((doc.creditNotes || []).length) return 'Un avoir corrige déjà cette facture.'
  /* Des factures émises après elle ne bloquent plus : elle garde son numéro,
     et sa date reste entre celles de ses voisines (voir checkBeforeFinalize). */
  return null
}

async function reopenInvoice(id, user) {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const doc = await SalesDocument.findById(id)
  if (!doc || doc.kind !== 'invoice') throw notFound()
  if (doc.status === 'draft') return getById(doc._id)
  const blocker = await reopenBlocker(doc)
  if (blocker) throw httpError(422, blocker)

  doc.status = 'draft'
  for (const k of ['customer', 'company', 'finalizedAt', 'finalizedBy', 'amountPaid', 'balanceDue']) doc.set(k, undefined)
  pushHistory(doc, user, 'Remis en brouillon', doc.number)
  await doc.save()
  return getById(doc._id)
}

/** Devis envoyé → brouillon de sa version suivante (une seule à la fois). */
async function newVersion(id, user) {
  const settings = await getSettings()
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const src = await SalesDocument.findById(id)
  if (!src || src.kind !== 'quote') throw notFound()
  if (!['sent', 'accepted', 'refused'].includes(src.status)) {
    throw httpError(422, 'Seul un devis envoyé, accepté ou refusé peut avoir une nouvelle version.')
  }
  const pending = await SalesDocument.findOne({ replaces: src._id, status: 'draft' })
  if (pending) return getById(pending._id)

  const copy = new SalesDocument({
    kind: 'quote',
    client: src.client, clientName: src.clientName, site: src.site,
    subject: src.subject, reference: src.reference,
    lines: copyLines(src.lines),
    globalDiscountPct: src.globalDiscountPct,
    globalDiscountAmount: src.globalDiscountAmount,
    stampOverride: src.stampOverride,
    vatExempt: src.vatExempt,
    issueDate: today(),
    showValidity: src.showValidity !== false,
    validUntil: src.showValidity !== false ? addDays(today(), settings.quoteValidityDays) : undefined,
    showTaxTotals: src.showTaxTotals !== false,
    notes: src.notes, terms: src.terms, internalNotes: src.internalNotes,
    replaces: src._id,
    createdBy: user._id,
  })
  recompute(copy, settings)
  pushHistory(copy, user, 'Création', `Nouvelle version de ${src.number}`)
  await copy.save()
  return getById(copy._id)
}

async function duplicate(id, user) {
  const settings = await getSettings()
  const src = await SalesDocument.findById(id)
  if (!src) throw notFound()
  const kind = src.kind === 'creditNote' ? 'invoice' : src.kind
  // Les n° de série désignent du matériel déjà livré : la copie repart sans.
  const lines = copyLines(src.lines).map(({ serials, ...l }) => l)
  const copy = new SalesDocument({
    kind,
    client: src.client, clientName: src.clientName, site: src.site,
    subject: src.subject, reference: '',
    lines,
    showPrices: kind === 'deliveryNote' ? !!src.showPrices : undefined,
    globalDiscountPct: src.globalDiscountPct,
    globalDiscountAmount: src.globalDiscountAmount,
    vatExempt: src.vatExempt,
    paymentDays: src.paymentDays,
    issueDate: today(),
    showValidity: src.showValidity !== false,
    validUntil: kind === 'quote' && src.showValidity !== false ? addDays(today(), settings.quoteValidityDays) : undefined,
    showTaxTotals: kind === 'quote' ? src.showTaxTotals !== false : undefined,
    notes: src.notes,
    terms: kind === 'quote' ? settings.quoteTerms : kind === 'invoice' ? settings.invoiceTerms : '',
    createdBy: user._id,
  })
  recompute(copy, settings)
  pushHistory(copy, user, 'Création', src.number ? `Copie de ${src.number}` : 'Copie')
  await copy.save()
  return getById(copy._id)
}

/* ── Listes et indicateurs ──────────────────────────────────── */

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Bornes de dates « AAAA-MM-JJ » (incluses) → filtre Mongo, ou null. */
function dayRange(from, to) {
  const r = {}
  const f = toDay(from)
  const t = toDay(to)
  if (f) r.$gte = f
  if (t) r.$lte = t
  return Object.keys(r).length ? r : null
}

/** Montant saisi en millimes → entier, ou null. */
const millimes = v => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)))

/**
 * Liste filtrée. Paramètres (tous facultatifs) :
 *   kind, search, client
 *   status        un ou plusieurs statuts, séparés par des virgules
 *   dateFrom/To   date d'émission
 *   dueFrom/To    échéance (facture) ou fin de validité (devis)
 *   overdue=true  factures non soldées dont l'échéance est passée
 *   amountMin/Max montant TTC, en millimes
 *
 * La réponse donne aussi le nombre de documents par statut (avec tous les
 * autres filtres appliqués) et le total TTC de la sélection.
 */
async function list(query = {}) {
  const base = {}
  const kind = STATUSES[query.kind] ? query.kind : null
  if (kind) base.kind = kind
  if (query.client && mongoose.isValidObjectId(query.client)) base.client = new mongoose.Types.ObjectId(String(query.client))

  const issued = dayRange(query.dateFrom, query.dateTo)
  if (issued) base.issueDate = issued

  const dueField = kind === 'quote' ? 'validUntil' : 'dueDate'
  const due = dayRange(query.dueFrom, query.dueTo)
  if (due) base[dueField] = due

  const min = millimes(query.amountMin)
  const max = millimes(query.amountMax)
  if (min !== null || max !== null) {
    base['totals.totalTTC'] = {
      ...(min !== null ? { $gte: min } : {}),
      ...(max !== null ? { $lte: max } : {}),
    }
  }

  const q = String(query.search || '').trim()
  if (q) {
    const re = new RegExp(escapeRe(q), 'i')
    base.$or = [{ number: re }, { clientName: re }, { subject: re }, { reference: re }]
  }

  // En retard : seules les factures non soldées, échéance passée.
  let allowed = null
  if (query.overdue === 'true') {
    allowed = ['issued', 'partial']
    base.dueDate = { ...(base.dueDate || {}), $lt: today() }
  }
  const wanted = String(query.status || '').split(',').map(s => s.trim()).filter(s => ALL_STATUSES.includes(s))
  let statuses = wanted.length ? wanted : null
  if (allowed) statuses = statuses ? statuses.filter(s => allowed.includes(s)) : allowed

  const filter = { ...base }
  if (statuses) filter.status = statuses.length === 1 ? statuses[0] : { $in: statuses }
  else if (kind === 'quote') filter.status = { $ne: 'replaced' }

  const limit = Math.min(Math.max(Number(query.limit) || 30, 1), 200)
  const skip  = Math.max(Number(query.skip) || 0, 0)

  // Tri demandé par un clic sur un en-tête ; sinon brouillons en tête, puis
  // numéro décroissant. createdAt et _id départagent : sans eux, deux lignes
  // de même valeur pourraient changer de place d'un lot à l'autre.
  const dir = query.dir === 'asc' ? 1 : -1
  const SORTS = {
    number: { fiscalYear: dir, sequence: dir },
    client: { clientName: dir },
    date:   { issueDate: dir },
    due:    { [dueField]: dir },
    amount: { 'totals.totalTTC': dir },
    status: { status: dir },
  }
  const sortStages = SORTS[query.sort]
    ? [{ $sort: { ...SORTS[query.sort], createdAt: -1, _id: 1 } }]
    : [
      { $addFields: { _draft: { $cond: [{ $eq: ['$status', 'draft'] }, 0, 1] } } },
      { $sort: { _draft: 1, fiscalYear: -1, sequence: -1, createdAt: -1, _id: 1 } },
    ]

  // Les compteurs par statut ignorent le filtre de statut lui-même : on voit
  // combien il y en a dans chaque statut avant de cocher.
  const countBase = allowed ? { ...base, status: { $in: allowed } } : base

  const [data, total, counts, [sum]] = await Promise.all([
    SalesDocument.aggregate([
      { $match: filter },
      ...sortStages,
      { $skip: skip },
      { $limit: limit },
      { $project: {
        kind: 1, status: 1, number: 1, clientName: 1, client: 1, subject: 1,
        issueDate: 1, dueDate: 1, validUntil: 1, 'totals.totalTTC': 1, 'totals.netHT': 1, createdAt: 1,
        balanceDue: 1, amountPaid: 1, finalizedAt: 1, reference: 1, deliveredAt: 1, showPrices: 1,
        // Bon de livraison : quantité totale des articles.
        itemsQty: { $sum: { $map: {
          input: { $filter: { input: '$lines', cond: { $eq: ['$$this.type', 'item'] } } },
          in: '$$this.quantity',
        } } },
      } },
    // Tri des noms de clients sans tenir compte des accents ni de la casse.
    ]).collation({ locale: 'fr', strength: 1 }),
    SalesDocument.countDocuments(filter),
    SalesDocument.aggregate([{ $match: countBase }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    SalesDocument.aggregate([
      { $match: filter },
      { $group: {
        _id: null,
        ttc: { $sum: '$totals.totalTTC' },
        due: { $sum: { $cond: [{ $in: ['$status', ['issued', 'partial']] }, { $ifNull: ['$balanceDue', '$totals.totalTTC'] }, 0] } },
      } },
    ]),
  ])

  return {
    data, total, hasMore: skip + data.length < total,
    counts: Object.fromEntries(counts.map(c => [c._id, c.n])),
    sum: { ttc: sum?.ttc || 0, due: sum?.due || 0 },
  }
}

async function stats() {
  const now = today()
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const yearStart  = new Date(Date.UTC(now.getUTCFullYear(), 0, 1))

  const sum = async match => {
    const [r] = await SalesDocument.aggregate([
      { $match: match },
      { $group: { _id: null, amount: { $sum: '$totals.totalTTC' }, ht: { $sum: '$totals.netHT' }, count: { $sum: 1 } } },
    ])
    return { amount: r?.amount || 0, ht: r?.ht || 0, count: r?.count || 0 }
  }
  const issued = { $in: ['issued', 'partial', 'paid', 'cancelled'] }

  // Reste à encaisser : le reste dû de chaque facture, pas son total.
  const due = async match => {
    const [r] = await SalesDocument.aggregate([
      { $match: match },
      { $group: {
        _id: null,
        amount: { $sum: { $ifNull: ['$balanceDue', '$totals.totalTTC'] } },
        count: { $sum: 1 },
      } },
    ])
    return { amount: r?.amount || 0, count: r?.count || 0 }
  }
  const open = { $in: ['issued', 'partial'] }

  const [month, year, monthCredits, yearCredits, unpaid, overdue, quotesOpen, drafts] = await Promise.all([
    sum({ kind: 'invoice', status: issued, issueDate: { $gte: monthStart } }),
    sum({ kind: 'invoice', status: issued, issueDate: { $gte: yearStart } }),
    sum({ kind: 'creditNote', status: 'issued', issueDate: { $gte: monthStart } }),
    sum({ kind: 'creditNote', status: 'issued', issueDate: { $gte: yearStart } }),
    due({ kind: 'invoice', status: open }),
    due({ kind: 'invoice', status: open, dueDate: { $lt: now } }),
    sum({ kind: 'quote', status: { $in: ['sent', 'accepted'] } }),
    SalesDocument.countDocuments({ status: 'draft' }),
  ])

  // Devis : nombre et montant par statut, et ceux qui attendent depuis plus de 15 jours.
  const quoteRows = await SalesDocument.aggregate([
    { $match: { kind: 'quote' } },
    { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$totals.totalTTC' } } },
  ])
  const quotes = Object.fromEntries(['draft', 'sent', 'accepted', 'refused', 'invoiced']
    .map(s => [s, { count: 0, amount: 0 }]))
  for (const r of quoteRows) if (quotes[r._id]) quotes[r._id] = { count: r.count, amount: r.amount }
  const staleSince = new Date(now.getTime() - 15 * 86400000)
  quotes.stale = await SalesDocument.countDocuments({
    kind: 'quote', status: 'sent',
    $or: [{ finalizedAt: { $lt: staleSince } }, { finalizedAt: null, issueDate: { $lt: staleSince } }],
  })
  // Taux d'acceptation : devis acceptés ou facturés parmi ceux qui ont reçu une réponse.
  const answered = quotes.accepted.count + quotes.invoiced.count + quotes.refused.count
  quotes.acceptRate = answered ? Math.round(((quotes.accepted.count + quotes.invoiced.count) / answered) * 100) : null

  return {
    // Chiffre d'affaires HT, avoirs déduits.
    revenueMonthHT: month.ht - monthCredits.ht,
    revenueYearHT:  year.ht - yearCredits.ht,
    unpaid, overdue, quotesOpen, drafts, quotes,
  }
}

/* ── Envoi par email ───────────────────────────────────────────
   Le PDF est produit par le navigateur, depuis la même feuille A4 que
   l'aperçu : il arrive ici en base64 et part en pièce jointe. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const emailList = v => String(v || '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)

async function sendByEmail(id, body, user) {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const doc = await SalesDocument.findById(id)
  if (!doc) throw notFound()
  if (doc.status === 'draft') throw httpError(422, 'Finalisez le document avant de l\'envoyer.')

  const to = emailList(body.to)
  const cc = emailList(body.cc)
  const bcc = emailList(body.bcc)
  if (!to.length) throw httpError(422, 'Indiquez l\'adresse email du destinataire.')
  const bad = [...to, ...cc, ...bcc].find(a => !EMAIL_RE.test(a))
  if (bad) throw httpError(422, `Adresse email invalide : ${bad}`)
  const subject = String(body.subject || '').trim().slice(0, 300)
  if (!subject) throw httpError(422, 'L\'objet de l\'email est requis.')
  // PDF facultatif pour une relance (on peut relancer sans rejoindre la facture).
  const pdf = String(body.pdf || '').replace(/^data:application\/pdf;[^,]*,/, '')
  const reminder = !!body.reminder
  if (!pdf && !reminder) throw httpError(422, 'Le PDF du document est manquant.')
  if (reminder && !(doc.kind === 'invoice' && ['issued', 'partial'].includes(doc.status))) {
    throw httpError(422, 'Seule une facture non soldée se relance.')
  }
  const filename = String(body.filename || `${doc.number}.pdf`).replace(/[\\/:*?"<>|]/g, '-').slice(0, 180)

  const [settings, app] = await Promise.all([getSettings(), AppSettings.findOne().lean()])
  const tracker = newTracker()
  await mailer.sendMail({
    trackUrl: tracker.url,
    signature: mailer.buildSignature(settings.emailSignature || "L'équipe commerciale", app?.company || {}),
    to: to.join(', '),
    cc: cc.length ? cc.join(', ') : undefined,
    bcc: bcc.length ? bcc.join(', ') : undefined,
    replyTo: user?.email || undefined,
    subject,
    text: String(body.message || '').slice(0, 10000),
    attachments: pdf ? [{ filename, content: Buffer.from(pdf, 'base64'), contentType: 'application/pdf' }] : [],
  })

  doc.emails.push({
    token: tracker.token, kind: reminder ? 'reminder' : 'send', tracked: !!tracker.url,
    to: to.join(', '), cc: cc.join(', '), subject, sentAt: new Date(),
    sentBy: user?.fullName || user?.username || '',
  })
  if (reminder) {
    doc.lastReminder = { to: to.join(', '), sentAt: new Date() }
    pushHistory(doc, user, 'Relance', to.join(', '))
  } else {
    doc.lastEmail = { to: to.join(', '), sentAt: new Date() }
    pushHistory(doc, user, 'Envoi par email', to.join(', '))
  }
  await doc.save()
  return getById(doc._id)
}

/* ── Pièces jointes ──────────────────────────────────────────── */

const path = require('path')
const fsp  = require('fs/promises')
const { BILLING_UPLOAD_DIR } = require('../../../middleware/uploadBilling')

async function addAttachment(id, file, user) {
  if (!file) throw httpError(422, 'Aucun fichier reçu.')
  const doc = mongoose.isValidObjectId(id) ? await SalesDocument.findById(id) : null
  if (!doc) {
    await fsp.unlink(file.path).catch(() => {})
    throw notFound()
  }
  // Le nom d'origine arrive en latin1 depuis multer : on le remet en UTF-8.
  const name = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200)
  doc.attachments.push({
    name, file: file.filename, mime: file.mimetype, size: file.size,
    uploadedBy: user?._id, userName: user?.fullName || user?.username,
  })
  pushHistory(doc, user, 'Pièce jointe ajoutée', name)
  await doc.save()
  return getById(doc._id)
}

async function findAttachment(id, attId) {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const doc = await SalesDocument.findById(id)
  const att = doc?.attachments.id(attId)
  if (!att) throw httpError(404, 'Pièce jointe introuvable.')
  return { doc, att, filePath: path.join(BILLING_UPLOAD_DIR, path.basename(att.file)) }
}

async function removeAttachment(id, attId, user) {
  const { doc, att, filePath } = await findAttachment(id, attId)
  att.deleteOne()
  pushHistory(doc, user, 'Pièce jointe supprimée', att.name)
  await doc.save()
  await fsp.unlink(filePath).catch(() => {})
  return getById(doc._id)
}

module.exports = {
  // Partagés avec services/delivery.
  recompute, pushHistory, copyLines, today, toDay, notFound,
  addAttachment, findAttachment, removeAttachment,
  getById, preview, createDraft, updateDraft, deleteDraft, finalize, setStatus,
  convertToInvoice, createCreditNote, duplicate, newVersion, reopenInvoice, list, stats, httpError, sendByEmail,
}
