const router = require('express').Router()
const multer = require('multer')
const ctrl = require('./controller')
const { protect } = require('../../middleware/auth')
const { requireAnyToWrite } = require('../../middleware/access')
const { requireAdminOrSuperAdmin } = require('../../middleware/permissions')
const { MAX_DOCUMENT } = require('./services/media')

/* Administration du catalogue web. Lecture : consulter ou gérer l'e-commerce.
   Écriture (et donc mise en ligne) : gérer seulement. */
router.use(protect)
router.use(requireAnyToWrite(['canViewCommerce', 'canManageCommerce'], ['canManageCommerce']))

// En mémoire : le type est vérifié sur les octets avant toute écriture sur disque.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT, files: 1 } })
const single = (req, res, next) => upload.single('file')(req, res, err => {
  if (!err) return next()
  const tooBig = err.code === 'LIMIT_FILE_SIZE'
  res.status(tooBig ? 413 : 400).json({ message: tooBig ? 'Fichier trop lourd (20 Mo maximum).' : 'Envoi refusé.' })
})

router.get('/meta', ctrl.meta)

router.get('/products', ctrl.listProducts)
router.post('/products', ctrl.createProduct)
router.post('/products/bulk', ctrl.bulkProducts)
router.post('/products/reorder', ctrl.reorderProducts)
router.get('/products/:id', ctrl.getProduct)
router.patch('/products/:id', ctrl.updateProduct)
router.delete('/products/:id', ctrl.deleteProduct)
router.post('/products/:id/duplicate', ctrl.duplicateProduct)

router.get('/categories', ctrl.listCategories)
router.post('/categories', ctrl.createCategory)
router.post('/categories/reorder', ctrl.reorderCategories)
router.patch('/categories/:id', ctrl.updateCategory)
router.delete('/categories/:id', ctrl.deleteCategory)

router.get('/stock-products', ctrl.stockCandidates)
router.post('/import/stock', ctrl.importFromStock)
// Reprise de l'ancien site : une opération d'installation, réservée aux admins.
router.post('/import/legacy', requireAdminOrSuperAdmin, ctrl.importLegacy)

router.post('/media', single, ctrl.upload)

module.exports = router
