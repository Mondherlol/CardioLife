const crypto = require('crypto')

/* Comparaison en temps constant : la durée de la réponse ne dit pas combien
   de caractères de la clé sont justes. */
function sameKey(provided, expected) {
  const a = Buffer.from(String(provided || ''))
  const b = Buffer.from(String(expected))
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function requireSiteApiKey(req, res, next) {
  const expected = process.env.PUBLIC_SITE_API_KEY
  if (!expected) return next()

  if (sameKey(req.get('x-site-api-key'), expected)) return next()

  return res.status(401).json({ message: 'Cle API site invalide ou manquante.' })
}

module.exports = { requireSiteApiKey }
