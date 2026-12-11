const products = require('./services/products')
const categories = require('./services/categories')
const importer = require('./services/importer')
const media = require('./services/media')
const { STATUS_LABELS } = require('./constants')

/** Une erreur métier (`err.status`) devient une réponse lisible. */
const handle = fn => async (req, res) => {
  try {
    await fn(req, res)
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message })
    if (err.code === 11000) return res.status(409).json({ message: 'Cette adresse est déjà utilisée.' })
    if (err.name === 'ValidationError' || err.name === 'CastError') return res.status(422).json({ message: 'Données invalides.' })
    console.error('[commerce]', err)
    res.status(500).json({ message: 'Erreur serveur interne.' })
  }
}

module.exports = {
  meta: handle(async (req, res) => res.json({
    statusLabels: STATUS_LABELS,
    brands: await products.brands(),
    publicApi: '/api/catalog/v1',
  })),

  listProducts:  handle(async (req, res) => res.json(await products.list(req.query))),
  getProduct:    handle(async (req, res) => res.json(await products.getById(req.params.id))),
  createProduct: handle(async (req, res) => res.status(201).json(await products.create(req.body || {}, req.user))),
  updateProduct: handle(async (req, res) => res.json(await products.update(req.params.id, req.body || {}, req.user))),
  deleteProduct: handle(async (req, res) => { await products.remove(req.params.id); res.json({ ok: true }) }),
  duplicateProduct: handle(async (req, res) => res.status(201).json(await products.duplicate(req.params.id, req.user))),
  bulkProducts:  handle(async (req, res) => res.json(await products.bulk(req.body || {}, req.user))),
  reorderProducts: handle(async (req, res) => res.json(await products.reorder(req.body?.ids))),

  listCategories:  handle(async (req, res) => res.json(await categories.list())),
  createCategory:  handle(async (req, res) => res.status(201).json(await categories.create(req.body || {}))),
  updateCategory:  handle(async (req, res) => res.json(await categories.update(req.params.id, req.body || {}))),
  deleteCategory:  handle(async (req, res) => { await categories.remove(req.params.id); res.json({ ok: true }) }),
  reorderCategories: handle(async (req, res) => res.json(await categories.reorder(req.body?.ids))),

  stockCandidates: handle(async (req, res) => res.json(await importer.stockCandidates(req.query))),
  importFromStock: handle(async (req, res) => res.status(201).json(await importer.importFromStock(req.body?.ids, req.user))),
  importLegacy:    handle(async (req, res) => res.status(201).json(await importer.importLegacyCatalog(req.user))),

  upload: handle(async (req, res) => res.status(201).json(await media.save(req.file))),
}
