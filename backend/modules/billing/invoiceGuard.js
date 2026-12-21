const mongoose = require('mongoose')
const SalesDocument = require('./models/SalesDocument')
const { isAdmin, resolvePermissions } = require('../../middleware/access')

/**
 * Deux droits d'écriture dans la facturation :
 *  - `canManageBilling`  : devis, bons de livraison, prospects, clients ;
 *  - `canManageInvoices` : factures et avoirs — les créer, les modifier, les
 *    finaliser, transformer un devis en facture, émettre un avoir, encaisser.
 *
 * Un commercial prépare et suit ses devis ; la facture, elle, engage la
 * comptabilité et reste à qui on en confie la charge. La lecture, elle, ne
 * change pas : `canViewBilling` voit tout.
 */
const INVOICE_KINDS = ['invoice', 'creditNote']

function perms(user) { return resolvePermissions(user?.permissions) }
const canInvoices = user => isAdmin(user) || !!perms(user).canManageInvoices
const canQuotes   = user => isAdmin(user) || !!perms(user).canManageBilling

const deny = (res, what) => res.status(403).json({
  message: `Droit manquant : ${what}. Demandez-le à un administrateur.`,
})

/** Factures et avoirs seulement (transformer en facture, avoir, règlements). */
function invoicesOnly(req, res, next) {
  if (canInvoices(req.user)) return next()
  deny(res, 'gérer les factures')
}

/** Droit requis par le type de document : facture / avoir, ou devis / BL. */
function requireForKind(kind, req, res, next) {
  if (INVOICE_KINDS.includes(kind)) return canInvoices(req.user) ? next() : deny(res, 'gérer les factures')
  return canQuotes(req.user) ? next() : deny(res, 'gérer les devis')
}

/** Création : le type demandé dans le corps. */
function byBodyKind(req, res, next) {
  return requireForKind(req.body?.kind || 'quote', req, res, next)
}

/** Modèle par défaut d'un type (`/settings/defaults/:kind`). */
function byParamKind(req, res, next) {
  return requireForKind(req.params.kind, req, res, next)
}

/** Action sur un document existant : le type de ce document. */
async function byDocKind(req, res, next) {
  try {
    const doc = mongoose.isValidObjectId(req.params.id)
      ? await SalesDocument.findById(req.params.id).select('kind').lean()
      : null
    // Document introuvable : le contrôleur répondra 404.
    if (!doc) return next()
    return requireForKind(doc.kind, req, res, next)
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

module.exports = { INVOICE_KINDS, canInvoices, canQuotes, invoicesOnly, byBodyKind, byParamKind, byDocKind }
