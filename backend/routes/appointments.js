const router = require('express').Router()
const multer = require('multer')
const ctrl   = require('../controllers/appointmentsController')
const { protect } = require('../middleware/auth')

router.use(protect)

router.get('/',       ctrl.getAll)
router.post('/',      ctrl.create)
router.put('/:id',    ctrl.update)
router.delete('/:id', ctrl.remove)

// Bon PDF généré par le navigateur : gardé en mémoire, le contrôleur le range.
const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 40 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === 'application/pdf'),
})

// Bon d'intervention d'un rendez-vous « autre » (même écran que les visites).
router.get('/:id/bon',   ctrl.getBon)
router.patch('/:id/bon', ctrl.saveBon)
router.post('/:id/bon-pdf', (req, res, next) => {
  pdfUpload.single('file')(req, res, err => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ message: 'PDF trop volumineux.' })
    if (err) return res.status(400).json({ message: err.message })
    next()
  })
}, ctrl.saveBonPdf)

module.exports = router
