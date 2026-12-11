const mongoose = require('mongoose')
const CatalogProduct = require('../models/CatalogProduct')
const CatalogCategory = require('../models/CatalogCategory')
const Product = require('../../../models/Product')
const { productInput, slugify, fail } = require('./input')
const { completeness } = require('./completeness')
const { searchRegex } = require('../../../utils/textSearch')
const { STATUSES, SLUG_RE } = require('../constants')

/** Slug libre : `base`, sinon `base-2`, `base-3`… */
async function uniqueSlug(base, exceptId = null) {
  const root = slugify(base) || 'produit'
  for (let i = 1; i < 500; i++) {
    const slug = i === 1 ? root : `${root}-${i}`
    const clash = await CatalogProduct.exists({ slug, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
    if (!clash) return slug
  }
  throw fail('Impossible de générer une adresse unique.', 409)
}

function listItem(p) {
  return {
    _id: p._id,
    slug: p.slug,
    status: p.status,
    order: p.order,
    name: p.name,
    brand: p.brand,
    reference: p.reference,
    mode: p.mode,
    badge: p.badge,
    featured: p.featured,
    category: p.category ? { _id: p.category._id, slug: p.category.slug, name: p.category.name } : null,
    image: p.images?.[0]?.path || null,
    price: p.price,
    stockProduct: p.stockProduct,
    completeness: completeness(p),
    updatedAt: p.updatedAt,
  }
}

async function list(query = {}) {
  const filter = {}
  const status = String(query.status || '')
  if (STATUSES.includes(status)) filter.status = status
  if (query.category && mongoose.isValidObjectId(query.category)) filter.category = query.category
  if (query.category === 'none') filter.category = null
  const q = String(query.q || '').trim().slice(0, 100)
  if (q) {
    const re = searchRegex(q)
    filter.$or = [{ 'name.fr': re }, { 'name.en': re }, { brand: re }, { reference: re }, { slug: re }]
  }
  const [items, counts] = await Promise.all([
    CatalogProduct.find(filter).populate('category', 'slug name').sort({ order: 1, createdAt: 1 }).limit(1000).lean(),
    CatalogProduct.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ])
  return {
    items: items.map(listItem),
    counts: Object.fromEntries([['all', counts.reduce((s, c) => s + c.n, 0)], ...counts.map(c => [c._id, c.n])]),
  }
}

async function getById(id) {
  if (!mongoose.isValidObjectId(id)) throw fail('Produit introuvable.', 404)
  const p = await CatalogProduct.findById(id)
    .populate('category', 'slug name')
    .populate('related', 'slug name images status')
    .populate('stockProduct', 'name reference brand stock images category')
    .lean()
  if (!p) throw fail('Produit introuvable.', 404)
  return { ...p, completeness: completeness(p) }
}

async function assertRefs(data, selfId) {
  if (data.category && !(await CatalogCategory.exists({ _id: data.category }))) throw fail('Catégorie introuvable.')
  if (data.stockProduct && !(await Product.exists({ _id: data.stockProduct }))) throw fail('Produit du stock introuvable.')
  if (data.related) data.related = data.related.filter(r => String(r) !== String(selfId || ''))
}

/** Passage en ligne : refusé tant qu'un point bloquant manque. */
function guardPublish(merged, data, existing) {
  if (data.status !== 'published') return
  const c = completeness(merged)
  if (!c.publishable) {
    const missing = c.missing.filter(m => m.required).map(m => m.label).join(', ')
    throw fail(`Impossible de mettre en ligne : ${missing}.`)
  }
  if (!existing?.publishedAt) data.publishedAt = new Date()
}

async function create(body, user) {
  const data = productInput(body)
  if (!data.name?.fr) throw fail('Le nom est obligatoire.')
  await assertRefs(data)
  data.slug = await uniqueSlug(data.slug || data.name.fr)
  data.status = data.status || 'draft'
  guardPublish(data, data, null)
  if (data.order === undefined) {
    const last = await CatalogProduct.findOne().sort({ order: -1 }).select('order').lean()
    data.order = (last?.order ?? -1) + 1
  }
  const p = await CatalogProduct.create({ ...data, createdBy: user?._id, updatedBy: user?._id })
  return getById(p._id)
}

async function update(id, body, user) {
  if (!mongoose.isValidObjectId(id)) throw fail('Produit introuvable.', 404)
  const existing = await CatalogProduct.findById(id).lean()
  if (!existing) throw fail('Produit introuvable.', 404)
  const data = productInput(body)
  if (data.name && !data.name.fr) throw fail('Le nom est obligatoire.')
  if (data.slug !== undefined) {
    if (!SLUG_RE.test(data.slug)) throw fail('Adresse invalide : lettres minuscules, chiffres et tirets.')
    if (await CatalogProduct.exists({ slug: data.slug, _id: { $ne: id } })) throw fail('Cette adresse est déjà utilisée.', 409)
  }
  await assertRefs(data, id)
  guardPublish({ ...existing, ...data }, data, existing)
  await CatalogProduct.updateOne({ _id: id }, { $set: { ...data, updatedBy: user?._id } }, { runValidators: true })
  return getById(id)
}

async function remove(id) {
  if (!mongoose.isValidObjectId(id)) throw fail('Produit introuvable.', 404)
  const res = await CatalogProduct.deleteOne({ _id: id })
  if (!res.deletedCount) throw fail('Produit introuvable.', 404)
  await CatalogProduct.updateMany({ related: id }, { $pull: { related: id } })
}

async function duplicate(id, user) {
  const src = await CatalogProduct.findById(id).lean()
  if (!src) throw fail('Produit introuvable.', 404)
  const { _id, createdAt, updatedAt, publishedAt, legacy, slug, ...rest } = src
  const copy = await CatalogProduct.create({
    ...rest,
    name: { fr: `${src.name.fr} (copie)`, en: src.name.en ? `${src.name.en} (copy)` : '' },
    slug: await uniqueSlug(`${slug}-copie`),
    status: 'draft',
    order: src.order + 0.5,
    createdBy: user?._id,
    updatedBy: user?._id,
  })
  return getById(copy._id)
}

/** Actions groupées. Les fiches incomplètes restent hors ligne et sont listées. */
async function bulk(body, user) {
  const ids = (Array.isArray(body?.ids) ? body.ids : []).filter(id => mongoose.isValidObjectId(id)).slice(0, 1000)
  if (!ids.length) throw fail('Aucun produit sélectionné.')
  const action = String(body?.action || '')
  const products = await CatalogProduct.find({ _id: { $in: ids } }).lean()
  const rejected = []
  let updated = 0

  if (action === 'publish') {
    for (const p of products) {
      const c = completeness(p)
      if (!c.publishable) { rejected.push({ _id: p._id, name: p.name.fr, missing: c.missing.filter(m => m.required).map(m => m.label) }); continue }
      await CatalogProduct.updateOne({ _id: p._id }, { $set: { status: 'published', publishedAt: p.publishedAt || new Date(), updatedBy: user?._id } })
      updated++
    }
  } else if (action === 'unpublish' || action === 'archive') {
    const res = await CatalogProduct.updateMany({ _id: { $in: ids } }, { $set: { status: action === 'archive' ? 'archived' : 'draft', updatedBy: user?._id } })
    updated = res.modifiedCount
  } else if (action === 'category') {
    const cat = body.category && mongoose.isValidObjectId(body.category) ? body.category : null
    if (cat && !(await CatalogCategory.exists({ _id: cat }))) throw fail('Catégorie introuvable.')
    const res = await CatalogProduct.updateMany({ _id: { $in: ids } }, { $set: { category: cat, updatedBy: user?._id } })
    updated = res.modifiedCount
  } else if (action === 'delete') {
    const res = await CatalogProduct.deleteMany({ _id: { $in: ids } })
    await CatalogProduct.updateMany({ related: { $in: ids } }, { $pull: { related: { $in: ids } } })
    updated = res.deletedCount
  } else throw fail('Action inconnue.')

  return { updated, rejected }
}

/** Nouvel ordre d'affichage : la liste des identifiants, du premier au dernier. */
async function reorder(ids) {
  const list = (Array.isArray(ids) ? ids : []).filter(id => mongoose.isValidObjectId(id))
  await CatalogProduct.bulkWrite(list.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: i } } } })))
  return { ok: true }
}

async function brands() {
  const values = await CatalogProduct.distinct('brand')
  return values.filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr'))
}

module.exports = { list, getById, create, update, remove, duplicate, bulk, reorder, brands, uniqueSlug }
