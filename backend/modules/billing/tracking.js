const crypto = require('crypto')
const router = require('express').Router()
const SalesDocument = require('./models/SalesDocument')

/**
 * Suivi d'ouverture des emails : une image transparente de 1 px, propre à
 * chaque envoi, que la messagerie du client télécharge à l'ouverture.
 *
 * Route publique (le client n'est pas connecté) : elle ne révèle rien, répond
 * toujours la même image, et ne fait qu'horodater l'envoi qui porte ce jeton.
 *
 * Limites : un client qui bloque les images n'est jamais vu « lu » ; Apple Mail
 * (protection de la vie privée) peut l'être sans avoir été ouvert.
 */

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
// Ce qui arrive dans les toutes premières secondes vient des antivirus et
// filtres anti-spam qui inspectent le mail, pas du destinataire. Court exprès :
// Gmail garde l'image en cache, un premier affichage ignoré ne revient pas.
const SCAN_DELAY_MS = 3000

/** Adresse publique du serveur, vue depuis la messagerie du client. Vide en local. */
function publicBase() {
  const raw = process.env.PUBLIC_URL || String(process.env.CLIENT_ORIGIN || '').split(',')[0]
  const base = String(raw || '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base) || /\/\/(localhost|127\.|0\.0\.0\.0|192\.168\.|10\.)/i.test(base)) return ''
  return base
}

/** Jeton et adresse du pixel d'un nouvel envoi ; url vide si le suivi est impossible. */
function newTracker() {
  const token = crypto.randomBytes(16).toString('hex')
  const base = publicBase()
  return { token, url: base ? `${base}/api/mail-open/${token}.gif` : '' }
}

router.get('/:file', async (req, res) => {
  const token = String(req.params.file).replace(/\.gif$/i, '')
  if (/^[a-f0-9]{32}$/.test(token)) {
    try {
      const now = new Date()
      const r = await SalesDocument.updateOne(
        { emails: { $elemMatch: { token, sentAt: { $lte: new Date(now - SCAN_DELAY_MS) } } } },
        {
          $inc: { 'emails.$[e].opens': 1 },
          $set: { 'emails.$[e].lastOpenedAt': now },
          $min: { 'emails.$[e].firstOpenedAt': now },
        },
        { arrayFilters: [{ 'e.token': token }] },
      )
      console.log(`[mail-open] ${token.slice(0, 6)} ${r.modifiedCount ? 'compté' : 'ignoré (trop tôt ou inconnu)'} · ${String(req.get('user-agent') || '?').slice(0, 80)}`)
    } catch (e) {
      console.error('[billing:tracking]', e.message)
    }
  }
  res.set({
    'Content-Type': 'image/gif',
    'Content-Length': PIXEL.length,
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    Pragma: 'no-cache',
  })
  res.end(PIXEL)
})

module.exports = { router, newTracker, publicBase }
