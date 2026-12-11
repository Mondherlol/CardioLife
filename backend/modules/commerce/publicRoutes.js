const router = require('express').Router()
const CatalogProduct = require('./models/CatalogProduct')
const CatalogCategory = require('./models/CatalogCategory')
const Product = require('../../models/Product')
const view = require('./services/publicView')
const { cors, readOnly, securityHeaders, rateLimit } = require('./publicGuard')
const { searchRegex } = require('../../utils/textSearch')
const { MODES, SLUG_RE } = require('./constants')

/**
 * API publique du catalogue, version 1 — lecture seule.
 *
 *   GET /api/catalog/v1/categories
 *   GET /api/catalog/v1/products?category=&brand=&mode=&q=&featured=1&page=&limit=&sort=
 *   GET /api/catalog/v1/products/:slug
 *   GET /api/catalog/v1/redirects        anciennes adresses WordPress → nouvelles fiches
 */

router.use(cors, readOnly, securityHeaders, rateLimit())

const PUBLISHED = { status: 'published' }
const param = (v, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const handle = fn => async (req, res) => {
  try { await fn(req, res) } catch (err) {
    console.error('[catalog]', err)
    res.status(500).json({ message: 'Erreur serveur interne.' })
  }
}

/* Seules les catégories visibles comptent ; une fiche rangée dans une
   catégorie masquée ne sort pas non plus. */
async function visibleCategories() {
  return CatalogCategory.find({ isVisible: true }).populate('parent', 'slug').sort({ order: 1 }).lean()
}

/** Quantités du stock lié, lues seulement pour les fiches en disponibilité « auto ». */
async function stockQuantities(products) {
  const ids = products.filter(p => p.availability?.mode === 'auto' && p.stockProduct).map(p => p.stockProduct)
  if (!ids.length) return new Map()
  const rows = await Product.find({ _id: { $in: ids } }).select('stock').lean()
  return new Map(rows.map(r => [String(r._id), r.stock || 0]))
}

const qty = (map, p) => map.get(String(p.stockProduct)) || 0

router.get('/', (req, res) => res.json({
  name: 'CardioLife Catalog API',
  version: 1,
  endpoints: ['/categories', '/products', '/products/:slug', '/redirects'],
}))

router.get('/categories', handle(async (req, res) => {
  const cats = await visibleCategories()
  const counts = await CatalogProduct.aggregate([
    { $match: { ...PUBLISHED, category: { $in: cats.map(c => c._id) } } },
    { $group: { _id: '$category', n: { $sum: 1 } } },
  ])
  const byId = new Map(counts.map(c => [String(c._id), c.n]))
  res.json({ data: cats.map(c => view.categoryView(c, byId.get(String(c._id)) || 0)) })
}))

const SORTS = {
  order: { order: 1, createdAt: 1 },
  name: { 'name.fr': 1 },
  recent: { publishedAt: -1 },
}

router.get('/products', handle(async (req, res) => {
  const cats = await visibleCategories()
  const filter = { ...PUBLISHED, category: { $in: cats.map(c => c._id) } }

  const category = param(req.query.category, 120)
  if (category) {
    const cat = cats.find(c => c.slug === category)
    if (!cat) return res.json({ data: [], total: 0, page: 1, totalPages: 0 })
    // Une catégorie parente inclut ses sous-catégories.
    const ids = [cat._id, ...cats.filter(c => String(c.parent?._id) === String(cat._id)).map(c => c._id)]
    filter.category = { $in: ids }
  }
  const brand = param(req.query.brand, 80)
  if (brand) filter.brand = new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
  const mode = param(req.query.mode, 30)
  if (MODES.includes(mode)) filter.mode = mode
  if (req.query.featured === '1' || req.query.featured === 'true') filter.featured = true
  const q = param(req.query.q, 80)
  if (q) {
    const re = searchRegex(q)
    filter.$or = [{ 'name.fr': re }, { 'name.en': re }, { brand: re }, { reference: re }, { 'summary.fr': re }]
  }

  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 24, 1), 100)
  const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), 1000)
  const sort = SORTS[param(req.query.sort, 20)] || SORTS.order

  const [total, products] = await Promise.all([
    CatalogProduct.countDocuments(filter),
    CatalogProduct.find(filter).populate('category', 'slug name').sort(sort).skip((page - 1) * limit).limit(limit).lean(),
  ])
  const stock = await stockQuantities(products)
  res.json({
    data: products.map(p => view.card(p, qty(stock, p))),
    total, page, totalPages: Math.ceil(total / limit),
  })
}))

router.get('/products/:slug', handle(async (req, res) => {
  const slug = param(req.params.slug, 120).toLowerCase()
  if (!SLUG_RE.test(slug)) return res.status(404).json({ message: 'Produit introuvable.' })
  const cats = await visibleCategories()
  const p = await CatalogProduct.findOne({ ...PUBLISHED, slug, category: { $in: cats.map(c => c._id) } })
    .populate('category', 'slug name').lean()
  if (!p) return res.status(404).json({ message: 'Produit introuvable.' })

  // Produits associés : ceux choisis, sinon la même catégorie.
  let related = await CatalogProduct.find({
    ...PUBLISHED,
    category: { $in: cats.map(c => c._id) },
    _id: p.related?.length ? { $in: p.related } : { $ne: p._id },
    ...(p.related?.length ? {} : { category: p.category?._id }),
  }).populate('category', 'slug name').sort({ order: 1 }).limit(8).lean()
  if (p.related?.length) related = p.related.map(id => related.find(r => String(r._id) === String(id))).filter(Boolean)

  const stock = await stockQuantities([p, ...related])
  res.json(view.full(p, qty(stock, p), related.map(r => view.card(r, qty(stock, r)))))
}))

router.get('/redirects', handle(async (req, res) => {
  const rows = await CatalogProduct.find({ ...PUBLISHED, 'legacy.slug': { $nin: [null, ''] } }).select('slug legacy.slug').lean()
  res.json({ data: rows.map(r => ({ from: `/product/${r.legacy.slug}/`, slug: r.slug })) })
}))

router.use((req, res) => res.status(404).json({ message: 'Ressource inconnue.' }))

module.exports = router
