const path   = require('path')
const fs     = require('fs')
const fsp    = require('fs/promises')
const crypto = require('crypto')
const multer = require('multer')
const AppSettings = require('../models/AppSettings')
const { resetBusinessData } = require('../utils/resetData')

/* Le logo vit avec les autres uploads : il doit survivre à un redéploiement du
   code, ce qui exclut de l'écrire dans les fichiers statiques du front. */
const LOGO_DIR = path.join(__dirname, '../uploads/company')
fs.mkdirSync(LOGO_DIR, { recursive: true })

const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']

const uploadLogo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LOGO_DIR),
    filename:    (_req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(
    LOGO_TYPES.includes(file.mimetype) ? null : new Error("Format d'image non supporté."),
    LOGO_TYPES.includes(file.mimetype),
  ),
}).single('logo')

/* ── Signataires des attestations ─────────────────────────────── */

/* Les cachets scannés livrés avec l'application (public/attestation). */
const BUNDLED_SIGNATURES = ['ahmed', 'mounir']

const DEFAULT_SIGNERS = [
  { key: 'ahmed',  label: 'Ahmed',  name: 'Ahmed MARZOUKI',  image: '@ahmed' },
  { key: 'mounir', label: 'Mounir', name: 'Mounir MARZOUKI', image: '@mounir' },
]

const SIGNATURE_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const UPLOADED_IMAGE  = /^[0-9a-f-]{36}\.(png|jpe?g|webp)$/i

const uploadSignature = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LOGO_DIR),
    filename:    (_req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(
    SIGNATURE_TYPES.includes(file.mimetype) ? null : new Error('Image PNG, JPEG ou WebP attendue.'),
    SIGNATURE_TYPES.includes(file.mimetype),
  ),
}).single('image')

/** Ce que l'écran reçoit : la liste livrée tant qu'aucune n'a été enregistrée. */
function present(settings) {
  const json = settings.toObject()
  if (!Array.isArray(json.attestationSigners)) json.attestationSigners = DEFAULT_SIGNERS
  return json
}

/** Valide la liste reçue ; renvoie un message d'erreur, ou la liste propre. */
function cleanSigners(list) {
  if (!Array.isArray(list) || list.length > 20) return 'Liste de formateurs invalide.'
  const keys = new Set()
  const out = []
  for (const s of list) {
    const key   = String(s?.key || '')
    const label = String(s?.label || '').trim().slice(0, 40)
    const name  = String(s?.name || '').trim().slice(0, 80)
    const image = String(s?.image || '')
    if (!/^[\w-]{1,40}$/.test(key) || keys.has(key)) return 'Formateur en double ou mal identifié.'
    if (!label) return 'Chaque formateur doit avoir un nom de bouton.'
    const okImage = image === ''
      || (image.startsWith('@') && BUNDLED_SIGNATURES.includes(image.slice(1)))
      || (UPLOADED_IMAGE.test(image) && fs.existsSync(path.join(LOGO_DIR, image)))
    if (!okImage) return `Cachet introuvable pour « ${label} ».`
    keys.add(key)
    out.push({ key, label, name, image })
  }
  return out
}

/** Images téléversées qu'une liste de signataires référence. */
const uploadedImages = list => new Set((list || []).map(s => s.image).filter(i => UPLOADED_IMAGE.test(i || '')))

/* Champs libres de l'identité — le logo passe par sa propre route (fichier). */
const COMPANY_FIELDS = ['name', 'address', 'city', 'phone', 'email', 'website', 'taxId', 'footer']

async function get(req, res) {
  const settings = await AppSettings.findOne() ?? await AppSettings.create({})
  res.json(present(settings))
}

async function update(req, res) {
  const { maxFileSizeMB, maxTotalSpaceMB, defaultUploadFolderId, company, attestationSigners } = req.body
  let settings = await AppSettings.findOne()
  if (!settings) settings = new AppSettings()
  if (maxFileSizeMB   != null) settings.maxFileSizeMB   = Number(maxFileSizeMB)
  if (maxTotalSpaceMB != null) settings.maxTotalSpaceMB = Number(maxTotalSpaceMB)
  if (defaultUploadFolderId !== undefined) settings.defaultUploadFolderId = defaultUploadFolderId || null
  if (company && typeof company === 'object') {
    for (const key of COMPANY_FIELDS) {
      if (company[key] !== undefined) settings.company[key] = String(company[key] ?? '')
    }
  }
  /* Formateurs des attestations : `null` rétablit la liste livrée. Les cachets
     téléversés qui ne servent plus sont effacés après l'enregistrement. */
  let dropped = []
  if (attestationSigners !== undefined) {
    const before = uploadedImages(settings.attestationSigners)
    if (attestationSigners === null) {
      settings.attestationSigners = undefined
    } else {
      const clean = cleanSigners(attestationSigners)
      if (typeof clean === 'string') return res.status(422).json({ message: clean })
      settings.attestationSigners = clean
    }
    const after = uploadedImages(settings.attestationSigners)
    dropped = [...before].filter(i => !after.has(i))
  }
  await settings.save()
  await Promise.all(dropped.map(f => fsp.rm(path.join(LOGO_DIR, f), { force: true }).catch(() => {})))
  res.json(present(settings))
}

/** Cachet d'un formateur : le fichier est gardé, la fiche le référence à l'enregistrement. */
function setSignatureImage(req, res) {
  if (!req.file) return res.status(400).json({ message: 'Aucun fichier reçu.' })
  res.json({ image: req.file.filename })
}

/* ── Logo de l'entreprise ─────────────────────────────────────── */

async function setLogo(req, res) {
  if (!req.file) return res.status(400).json({ message: 'Aucun fichier reçu.' })
  const settings = await AppSettings.findOne() ?? new AppSettings()
  const previous = settings.company.logo
  settings.company.logo = req.file.filename
  await settings.save()
  // L'ancien fichier ne sert plus : le garder ne ferait qu'user le quota.
  if (previous) await fsp.rm(path.join(LOGO_DIR, previous), { force: true }).catch(() => {})
  res.json(present(settings))
}

/** Retour au logo livré avec l'application. */
async function deleteLogo(req, res) {
  const settings = await AppSettings.findOne() ?? new AppSettings()
  const previous = settings.company.logo
  settings.company.logo = null
  await settings.save()
  if (previous) await fsp.rm(path.join(LOGO_DIR, previous), { force: true }).catch(() => {})
  res.json(present(settings))
}

/* ── Réinitialisation de la base ──────────────────────────────── */

/**
 * POST /api/app-settings/reset — remise à zéro complète, hors comptes.
 *
 * Réservée au super admin et protégée par une phrase de confirmation : le geste
 * est irréversible et ne doit pas pouvoir partir d'un clic malheureux. Ce qui
 * est effacé — et ce qui survit — est décrit dans `utils/resetData`.
 */
async function reset(req, res) {
  if (req.user.role !== 'superadmin') {
    return res.status(403).json({ message: 'Réservé au Super Admin.' })
  }
  if (String(req.body?.confirm || '').trim().toUpperCase() !== 'REINITIALISER') {
    return res.status(422).json({ message: 'Confirmation manquante.' })
  }

  const deleted = await resetBusinessData({
    keepFiles: req.body?.keepFiles === true,
    wipeTodos: req.body?.wipeTodos === true,
  })

  console.warn(`[RESET] Base réinitialisée par ${req.user.username} (${req.user._id})`,
    JSON.stringify(deleted))

  res.json({
    message: 'Base réinitialisée. Les comptes utilisateurs ont été conservés.',
    deleted,
  })
}

module.exports = {
  get, update, uploadLogo, setLogo, deleteLogo, reset,
  uploadSignature, setSignatureImage,
}
