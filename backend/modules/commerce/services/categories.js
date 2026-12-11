const mongoose = require('mongoose')
const CatalogCategory = require('../models/CatalogCategory')
const CatalogProduct = require('../models/CatalogProduct')
const { categoryInput, slugify, fail } = require('./input')
const { SLUG_RE } = require('../constants')

async function list() {
  const [cats, counts] = await Promise.all([
    CatalogCategory.find().sort({ order: 1, createdAt: 1 }).lean(),
    CatalogProduct.aggregate([{ $group: { _id: { c: '$category', s: '$status' }, n: { $sum: 1 } } }]),
  ])
  return cats.map(c => {
    const mine = counts.filter(x => String(x._id.c) === String(c._id))
    return {
      ...c,
      productCount: mine.reduce((s, x) => s + x.n, 0),
      publishedCount: mine.filter(x => x._id.s === 'published').reduce((s, x) => s + x.n, 0),
    }
  })
}

async function uniqueSlug(base, exceptId) {
  const root = slugify(base) || 'categorie'
  for (let i = 1; i < 200; i++) {
    const slug = i === 1 ? root : `${root}-${i}`
    if (!(await CatalogCategory.exists({ slug, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }))) return slug
  }
  throw fail('Impossible de générer une adresse unique.', 409)
}

async function create(body) {
  const data = categoryInput(body)
  if (!data.name?.fr) throw fail('Le nom est obligatoire.')
  data.slug = await uniqueSlug(data.slug || data.name.fr)
  if (data.order === undefined) data.order = await CatalogCategory.countDocuments()
  return CatalogCategory.create(data)
}

async function update(id, body) {
  if (!mongoose.isValidObjectId(id)) throw fail('Catégorie introuvable.', 404)
  const data = categoryInput(body)
  if (data.name && !data.name.fr) throw fail('Le nom est obligatoire.')
  if (data.slug !== undefined) {
    if (!SLUG_RE.test(data.slug)) throw fail('Adresse invalide : lettres minuscules, chiffres et tirets.')
    if (await CatalogCategory.exists({ slug: data.slug, _id: { $ne: id } })) throw fail('Cette adresse est déjà utilisée.', 409)
  }
  if (data.parent && String(data.parent) === String(id)) throw fail('Une catégorie ne peut pas être sa propre parente.')
  const c = await CatalogCategory.findByIdAndUpdate(id, { $set: data }, { new: true, runValidators: true })
  if (!c) throw fail('Catégorie introuvable.', 404)
  return c
}

async function remove(id) {
  if (!mongoose.isValidObjectId(id)) throw fail('Catégorie introuvable.', 404)
  const n = await CatalogProduct.countDocuments({ category: id })
  if (n) throw fail(`Cette catégorie contient ${n} produit${n > 1 ? 's' : ''} : déplacez-les d’abord.`, 409)
  if (await CatalogCategory.exists({ parent: id })) throw fail('Cette catégorie a des sous-catégories.', 409)
  await CatalogCategory.deleteOne({ _id: id })
}

async function reorder(ids) {
  const list = (Array.isArray(ids) ? ids : []).filter(id => mongoose.isValidObjectId(id))
  await CatalogCategory.bulkWrite(list.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: i } } } })))
  return { ok: true }
}

module.exports = { list, create, update, remove, reorder }
