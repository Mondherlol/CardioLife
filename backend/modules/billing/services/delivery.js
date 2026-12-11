const mongoose = require('mongoose')
const SalesDocument = require('../models/SalesDocument')
const Product       = require('../../../models/Product')
const ProductItem   = require('../../../models/ProductItem')
const StockMovement = require('../../../models/StockMovement')
const { syncProductStock } = require('../../../utils/productItems')
const { getSettings } = require('./settings')
const docs = require('./documents')

/**
 * Bons de livraison.
 *
 *   devis ou facture ──► BL brouillon ──► finalisé « à livrer » ──► « livré »
 *                                                                    │
 *                                     sortie du stock (facultative) ◄┘
 *
 * Un BL reprend ce qui reste à livrer de son document d'origine : on peut
 * livrer en plusieurs fois. Le stock ne sort qu'à la livraison, quand le
 * matériel a réellement quitté l'entrepôt.
 */

const { httpError, getById, notFound } = docs

/** Clé d'une ligne pour rapprocher ce qui est commandé de ce qui est livré. */
const lineKey = l => `${l.product || ''}|${String(l.label || '').trim().toLowerCase()}`

/** Quantités déjà prévues dans les BL (non annulés) d'un devis et de sa facture. */
async function alreadyDelivered({ quoteId, invoiceId }) {
  const or = [quoteId && { sourceQuote: quoteId }, invoiceId && { sourceInvoice: invoiceId }].filter(Boolean)
  if (!or.length) return new Map()
  const notes = await SalesDocument.find({ kind: 'deliveryNote', status: { $ne: 'cancelled' }, $or: or })
    .select('lines').lean()
  const done = new Map()
  for (const n of notes) {
    for (const l of n.lines) {
      if (l.type !== 'item') continue
      done.set(lineKey(l), (done.get(lineKey(l)) || 0) + (Number(l.quantity) || 0))
    }
  }
  return done
}

/** Devis (envoyé, accepté, facturé) ou facture émise → BL brouillon du reste à livrer. */
async function createFromSource(id, user) {
  const settings = await getSettings()
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const src = await SalesDocument.findById(id)
  if (!src || !['quote', 'invoice'].includes(src.kind)) throw notFound()
  const okStatus = src.kind === 'quote'
    ? ['sent', 'accepted', 'invoiced'].includes(src.status)
    : ['issued', 'partial', 'paid'].includes(src.status)
  if (!okStatus) {
    throw httpError(422, src.kind === 'quote'
      ? 'Seul un devis envoyé, accepté ou facturé se livre.'
      : 'Seule une facture émise et non annulée se livre.')
  }

  const quoteId   = src.kind === 'quote' ? src._id : src.sourceQuote
  const invoiceId = src.kind === 'invoice' ? src._id : src.invoice
  const done = await alreadyDelivered({ quoteId, invoiceId })

  // Reste à livrer, ligne par ligne ; les titres de section suivent leurs lignes.
  const lines = []
  for (const l of docs.copyLines(src.lines)) {
    if (l.type !== 'item') { lines.push(l); continue }
    const key = lineKey(l)
    const used = Math.min(done.get(key) || 0, l.quantity)
    done.set(key, (done.get(key) || 0) - used)
    const left = Math.round((l.quantity - used) * 1000) / 1000
    if (left > 0) lines.push({ ...l, quantity: left, serials: undefined })
  }
  const items = lines.filter(l => l.type === 'item')
  if (!items.length) throw httpError(409, `Tout ce qui figure sur ${src.number} est déjà prévu dans un bon de livraison.`)
  // Sections restées sans ligne derrière elles : retirées.
  const kept = lines.filter((l, i) => l.type === 'item' || lines.slice(i + 1).some(x => x.type === 'item'))

  const note = new SalesDocument({
    kind: 'deliveryNote',
    client: src.client, clientName: src.clientName, site: src.site,
    subject: src.subject, reference: src.reference,
    lines: kept,
    globalDiscountPct: src.globalDiscountPct,
    globalDiscountAmount: 0,
    vatExempt: src.vatExempt,
    showPrices: false,
    issueDate: docs.today(),
    sourceQuote: quoteId || undefined,
    sourceInvoice: src.kind === 'invoice' ? src._id : undefined,
    createdBy: user._id,
  })
  docs.recompute(note, settings)
  docs.pushHistory(note, user, 'Création', `Depuis ${src.kind === 'quote' ? 'le devis' : 'la facture'} ${src.number}`)
  await note.save()

  await SalesDocument.updateMany(
    { _id: { $in: [quoteId, src.kind === 'invoice' ? src._id : null].filter(Boolean) } },
    { $addToSet: { deliveryNotes: note._id } },
  )
  return getById(note._id)
}

/** BL → facture brouillon, lignes et prix repris (n° de série compris). */
async function invoiceFromDelivery(id, user) {
  const settings = await getSettings()
  const note = mongoose.isValidObjectId(id) ? await SalesDocument.findById(id) : null
  if (!note || note.kind !== 'deliveryNote') throw notFound()
  if (!['pending', 'delivered'].includes(note.status)) throw httpError(422, 'Finalisez d\'abord le bon de livraison.')
  if (note.invoice) throw httpError(409, 'Ce bon de livraison est déjà facturé.')
  if (note.sourceInvoice) throw httpError(409, 'Ce bon de livraison vient d\'une facture : il n\'est pas à refacturer.')

  // Le devis d'origine passe « facturé » — s'il ne l'est pas déjà par une autre voie.
  const quote = note.sourceQuote ? await SalesDocument.findById(note.sourceQuote) : null
  if (quote?.invoice) {
    const inv = await SalesDocument.findById(quote.invoice).select('number').lean()
    throw httpError(409, `Le devis ${quote.number} est déjà facturé${inv?.number ? ` (${inv.number})` : ''}.`)
  }

  const invoice = new SalesDocument({
    kind: 'invoice',
    client: note.client, clientName: note.clientName, site: note.site,
    subject: note.subject, reference: note.reference,
    lines: docs.copyLines(note.lines),
    globalDiscountPct: quote ? quote.globalDiscountPct : note.globalDiscountPct,
    globalDiscountAmount: quote ? quote.globalDiscountAmount : 0,
    vatExempt: note.vatExempt,
    paymentDays: quote?.paymentDays ?? settings.paymentDays,
    issueDate: docs.today(),
    notes: quote?.notes,
    terms: settings.invoiceTerms,
    sourceQuote: quote?._id,
    sourceDelivery: note._id,
    createdBy: user._id,
  })
  docs.recompute(invoice, settings)
  docs.pushHistory(invoice, user, 'Création', `Depuis le bon de livraison ${note.number}`)
  await invoice.save()

  note.invoice = invoice._id
  docs.pushHistory(note, user, 'Facturé', 'Facture brouillon créée')
  await note.save()
  if (quote) {
    quote.status  = 'invoiced'
    quote.invoice = invoice._id
    docs.pushHistory(quote, user, 'Facturé', `Depuis le bon de livraison ${note.number}`)
    await quote.save()
  }
  return getById(invoice._id)
}

/* ── Sortie du stock ─────────────────────────────────────────── */

const IN_STOCK = ProductItem.IN_STOCK_STATUSES

/**
 * Ce que la livraison prendra dans le stock, sans rien écrire : pour chaque
 * ligne liée à un produit, les exemplaires désignés par leur n° de série, puis
 * les plus anciens (DLC la plus proche d'abord). Le matériel réservé pour ce
 * client passe en premier ; celui réservé pour un autre n'est jamais pris.
 * Lève une erreur lisible si quelque chose manque.
 */
async function planExit(note) {
  const plan = []
  const clientId = String(note.client)
  const reservedForOther = it => it.status === 'reserve' && it.reservedFor?.client && String(it.reservedFor.client) !== clientId

  for (const l of note.lines) {
    if (l.type !== 'item' || !l.product) continue
    const product = await Product.findById(l.product).select('name requiresSerialNumber stock category')
    if (!product) continue
    const qty = Number(l.quantity) || 0
    if (!Number.isInteger(qty)) throw httpError(422, `${l.label} : une quantité entière est nécessaire pour sortir du stock.`)
    const serials = l.serials || []
    if (serials.length > qty) throw httpError(422, `${l.label} : ${serials.length} n° de série pour ${qty} unité${qty > 1 ? 's' : ''}.`)
    if (product.requiresSerialNumber && serials.length < qty) {
      throw httpError(422, `${l.label} : indiquez le n° de série de chaque appareil (${serials.length}/${qty}).`)
    }

    const picks = []   // { item, take }
    if (serials.length) {
      const found = await ProductItem.find({ product: product._id, serialNumber: { $in: serials } })
      for (const sn of serials) {
        const it = found.find(x => x.serialNumber === sn)
        if (!it) throw httpError(422, `${l.label} : le n° ${sn} n'existe pas dans le stock.`)
        if (!IN_STOCK.includes(it.status)) throw httpError(422, `${l.label} : le n° ${sn} n'est plus en stock (${ProductItem.STATUS_LABELS[it.status]}).`)
        if (reservedForOther(it)) throw httpError(422, `${l.label} : le n° ${sn} est réservé pour un autre client.`)
        picks.push({ item: it, take: it.quantity ?? 1 })
      }
    }

    let left = qty - picks.reduce((s, p) => s + p.take, 0)
    if (left > 0) {
      const taken = new Set(picks.map(p => String(p.item._id)))
      const candidates = (await ProductItem.find({
        product: product._id,
        status: { $in: ['disponible', 'reserve'] },
        // Une unité qui porte un n° de série sort par son numéro : on ne la prend
        // au hasard que pour un produit qui n'en exige pas.
        ...(product.requiresSerialNumber ? { _id: null } : {}),
      }).sort({ expirationDate: 1, entryDate: 1 }))
        .filter(it => !taken.has(String(it._id)) && !reservedForOther(it))
        .sort((a, b) => (b.status === 'reserve') - (a.status === 'reserve'))
      const available = candidates.reduce((s, it) => s + (it.quantity ?? 1), 0)
      if (available < left) {
        throw httpError(422, `Stock insuffisant pour ${l.label} : ${available + (qty - left)} disponible${available > 1 ? 's' : ''} pour ${qty} à livrer.`)
      }
      for (const it of candidates) {
        if (left <= 0) break
        const take = Math.min(it.quantity ?? 1, left)
        picks.push({ item: it, take })
        left -= take
      }
    }
    plan.push({ line: l, product, qty, picks })
  }
  return plan
}

async function applyExit(note, plan, user, date) {
  const ids = []
  const why = `Bon de livraison ${note.number} — ${note.clientName}`
  for (const { product, qty, picks } of plan) {
    const before = product.stock
    for (const { item, take } of picks) {
      const from = item.status
      const all = take >= (item.quantity ?? 1)
      if (all) {
        item.status   = 'vendu'
        item.saleDate = date
        item.client   = note.client
        if (note.site) item.site = note.site
        item.reservedFor = undefined
      } else {
        item.quantity = (item.quantity ?? 1) - take
      }
      item.history.push({
        action: `Livré — ${note.number}`, from, to: item.status,
        note: all ? note.clientName : `${take} livré${take > 1 ? 's' : ''} à ${note.clientName}`,
        user: user._id, date: new Date(),
      })
      await item.save()
      ids.push(item._id)
    }
    await StockMovement.create({
      product: product._id,
      type: 'sortie',
      quantity: qty,
      previousStock: before,
      newStock: Math.max(0, before - qty),
      reason: why,
      serialNumbers: picks.map(p => p.item.serialNumber).filter(Boolean),
      createdBy: user._id,
    })
    await syncProductStock(product._id)
  }
  return ids
}

/** BL à livrer → livré : date, réceptionnaire, et sortie du stock si demandée. */
async function deliver(id, body, user) {
  const note = mongoose.isValidObjectId(id) ? await SalesDocument.findById(id) : null
  if (!note || note.kind !== 'deliveryNote') throw notFound()
  if (note.status !== 'pending') {
    throw httpError(409, note.status === 'delivered' ? 'Ce bon de livraison est déjà livré.' : 'Finalisez d\'abord le bon de livraison.')
  }
  const date = docs.toDay(body.date) || docs.today()
  if (date > docs.today()) throw httpError(422, 'La date de livraison ne peut pas être dans le futur.')
  if (note.issueDate && date < docs.toDay(note.issueDate)) throw httpError(422, 'La livraison ne peut pas précéder la date du bon.')

  // Verrou : un double clic ne sort pas le stock deux fois.
  const locked = await SalesDocument.findOneAndUpdate(
    { _id: note._id, status: 'pending', finalizing: { $ne: true } },
    { $set: { finalizing: true } },
  )
  if (!locked) throw httpError(409, 'Livraison déjà en cours d\'enregistrement.')
  try {
    // N° de série relevés au moment de livrer : { [id de ligne]: ['SN1', …] }.
    if (body.serials && typeof body.serials === 'object') {
      for (const l of note.lines) {
        const v = body.serials[String(l._id)]
        if (l.type !== 'item' || !Array.isArray(v)) continue
        const clean = [...new Set(v.map(s => String(s || '').trim().slice(0, 80)).filter(Boolean))].slice(0, 200)
        l.serials = clean.length ? clean : undefined
      }
    }
    let ids = []
    let units = 0
    if (body.stock !== false) {
      const plan = await planExit(note)
      ids = await applyExit(note, plan, user, date)
      units = plan.reduce((s, p) => s + p.qty, 0)
    }
    note.status      = 'delivered'
    note.deliveredAt = date
    note.receivedBy  = String(body.receivedBy || '').trim().slice(0, 120) || undefined
    note.stockItems  = ids
    note.stockExited = body.stock !== false && ids.length > 0
    docs.pushHistory(note, user, 'Livré', [
      note.receivedBy && `Reçu par ${note.receivedBy}`,
      note.stockExited ? `${units} article${units > 1 ? 's' : ''} sorti${units > 1 ? 's' : ''} du stock` : 'Sans sortie de stock',
    ].filter(Boolean).join(' · '))
    await note.save()
  } finally {
    await SalesDocument.updateOne({ _id: note._id }, { $unset: { finalizing: 1 } })
  }
  return getById(note._id)
}

/** Exemplaires en stock d'un produit, pour choisir les n° de série à livrer. */
async function stockItems(productId, clientId) {
  if (!mongoose.isValidObjectId(productId)) return []
  const items = await ProductItem.find({ product: productId, status: { $in: ['disponible', 'reserve'] } })
    .select('serialNumber lotNumber expirationDate status quantity reservedFor.client')
    .sort({ expirationDate: 1, entryDate: 1 })
    .limit(300)
    .lean()
  return items
    .filter(it => it.status !== 'reserve' || !it.reservedFor?.client || String(it.reservedFor.client) === String(clientId))
    .map(it => ({
      _id: it._id,
      serialNumber: it.serialNumber || '',
      lotNumber: it.lotNumber || '',
      expirationDate: it.expirationDate,
      quantity: it.quantity ?? 1,
      reserved: it.status === 'reserve',
    }))
}

module.exports = { createFromSource, invoiceFromDelivery, deliver, stockItems }
