const multer = require('multer')
const path   = require('path')
const fs     = require('fs')
const crypto = require('crypto')

/* Pièces jointes des devis et factures (facture signée, bon de commande…).
   Rangées dans uploads/billing, que app.js ne sert PAS en statique : elles ne
   sortent que par la route authentifiée du module Facturation. */

const ALLOWED = new Set([
  'application/pdf',
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])

const DIR = path.join(__dirname, '..', 'uploads', 'billing')

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(DIR, { recursive: true })
    cb(null, DIR)
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8)
    cb(null, `${req.params.id}-${crypto.randomBytes(8).toString('hex')}${ext}`)
  },
})

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED.has(file.mimetype)) cb(null, true)
    else cb(Object.assign(new Error('Format non accepté : PDF, image, Word ou Excel.'), { status: 422 }))
  },
})

/** Un fichier `file` ; les erreurs de multer deviennent des réponses lisibles. */
function uploadBillingFile(req, res, next) {
  upload.single('file')(req, res, err => {
    if (!err) return next()
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'Fichier trop lourd (15 Mo maximum).' })
    res.status(err.status || 400).json({ message: err.message || 'Envoi du fichier impossible.' })
  })
}

module.exports = { uploadBillingFile, BILLING_UPLOAD_DIR: DIR }
