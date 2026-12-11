const path = require('path')
const mongoose = require('mongoose')
const CatalogProduct = require('../models/CatalogProduct')
const CatalogCategory = require('../models/CatalogCategory')
const Product = require('../../../models/Product')
const { copyIn } = require('./media')
const { uniqueSlug } = require('./products')
const { htmlToText } = require('../../billing/services/htmlToText')
const { fail } = require('./input')

const SEED_DIR = path.join(__dirname, '..', 'seed')

/**
 * Reprise du catalogue de l'ancien site cardiolife.tn (WooCommerce), enrichi
 * des textes du nouveau site : voir `seed/catalog.json`. L'opération peut être
 * relancée sans risque : une catégorie ou une fiche déjà présente (même
 * adresse, ou même produit WordPress) n'est ni recréée ni écrasée.
 */
async function importLegacyCatalog(user) {
  const seed = require(path.join(SEED_DIR, 'catalog.json'))
  const result = { categoriesCreated: 0, productsCreated: 0, productsSkipped: 0, linkedToStock: 0 }

  const catIds = {}
  for (const c of seed.categories) {
    let cat = await CatalogCategory.findOne({ slug: c.slug })
    if (!cat) { cat = await CatalogCategory.create(c); result.categoriesCreated++ }
    catIds[c.slug] = cat._id
  }

  // Produits du stock issus du même WordPress : on les relie par le nom.
  const stock = await Product.find({}).select('name').lean()
  const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  const stockByName = new Map(stock.map(p => [fold(p.name), p._id]))
  const woo = require(path.join(SEED_DIR, 'woo-names.json'))

  for (const p of seed.products) {
    const exists = await CatalogProduct.exists({ $or: [{ slug: p.slug }, { 'legacy.wooId': p.legacy.wooId }] })
    if (exists) { result.productsSkipped++; continue }
    const images = []
    for (const file of p.images) {
      images.push({ path: await copyIn(path.join(SEED_DIR, 'images', file), file), alt: p.name.fr })
    }
    const stockProduct = stockByName.get(fold(woo[p.legacy.wooId])) || null
    if (stockProduct) result.linkedToStock++
    await CatalogProduct.create({
      slug: p.slug,
      status: 'published',
      publishedAt: new Date(),
      order: p.order,
      category: catIds[p.category] || null,
      brand: p.brand,
      mode: p.mode,
      badge: p.badge,
      featured: p.badge === 'popular',
      name: p.name,
      summary: p.summary,
      description: p.description,
      images,
      price: { mode: 'quote' },
      availability: { mode: 'in_stock' },
      stockProduct,
      legacy: p.legacy,
      createdBy: user?._id,
      updatedBy: user?._id,
    })
    result.productsCreated++
  }
  return result
}

/**
 * Produits du stock → fiches web en brouillon. Le texte est repris, les
 * images aussi ; le reste (accroche, catégorie du site, traduction) est à
 * compléter avant la mise en ligne.
 */
async function importFromStock(ids, user) {
  const list = (Array.isArray(ids) ? ids : []).filter(id => mongoose.isValidObjectId(id)).slice(0, 200)
  if (!list.length) throw fail('Aucun produit sélectionné.')
  const products = await Product.find({ _id: { $in: list } }).lean()
  const already = new Set((await CatalogProduct.find({ stockProduct: { $in: list } }).select('stockProduct').lean()).map(p => String(p.stockProduct)))
  const cats = await CatalogCategory.find().select('slug').lean()
  const created = []
  let order = ((await CatalogProduct.findOne().sort({ order: -1 }).select('order').lean())?.order ?? -1) + 1

  for (const sp of products) {
    if (already.has(String(sp._id))) continue
    const name = sp.webCard?.title || sp.name
    const text = htmlToText(sp.webCard?.description || sp.description || '', 30000)
    const p = await CatalogProduct.create({
      slug: await uniqueSlug(sp.webCard?.slug || name),
      status: 'draft',
      order: order++,
      category: cats.find(c => c.slug === sp.category)?._id || null,
      brand: sp.brand || '',
      reference: sp.reference || '',
      mode: sp.deviceMode || null,
      name: { fr: name, en: '' },
      summary: { fr: '', en: '' },
      // Les puces « • » de la conversion deviennent des puces de liste.
      description: { fr: text.replace(/^• /gm, '- '), en: '' },
      highlights: { fr: (sp.webCard?.features || []).slice(0, 10), en: [] },
      images: (sp.images || []).filter(f => /^[\w.-]+$/.test(f)).slice(0, 12).map(f => ({ path: `/uploads/products/${f}`, alt: name })),
      stockProduct: sp._id,
      availability: { mode: 'auto' },
      createdBy: user?._id,
      updatedBy: user?._id,
    })
    created.push(p._id)
  }
  return { created: created.length, skipped: products.length - created.length, ids: created }
}

/** Produits du stock, pour la fenêtre d'import : sans prix d'achat ni fournisseur. */
async function stockCandidates(query = {}) {
  const { searchRegex } = require('../../../utils/textSearch')
  const filter = { isActive: { $ne: false } }
  const q = String(query.q || '').trim().slice(0, 100)
  if (q) { const re = searchRegex(q); filter.$or = [{ name: re }, { reference: re }, { brand: re }] }
  const [products, linked] = await Promise.all([
    Product.find(filter).select('name reference brand category images').sort({ name: 1 }).limit(300).lean(),
    CatalogProduct.find({ stockProduct: { $ne: null } }).select('stockProduct').lean(),
  ])
  const done = new Set(linked.map(l => String(l.stockProduct)))
  return products.map(p => ({
    _id: p._id, name: p.name, reference: p.reference, brand: p.brand, category: p.category,
    image: p.images?.[0] ? `/uploads/products/${p.images[0]}` : null,
    linked: done.has(String(p._id)),
  }))
}

module.exports = { importLegacyCatalog, importFromStock, stockCandidates }
