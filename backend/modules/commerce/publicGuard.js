/**
 * Protections de l'API publique du catalogue.
 *
 * Le catalogue est public par nature : il s'affiche sur cardiolife.tn. Une clé
 * glissée dans le code du site serait lisible par n'importe quel visiteur, elle
 * ne protégerait rien. La sécurité tient donc ailleurs :
 *   - lecture seule (GET, HEAD) : rien ne s'écrit par cette porte ;
 *   - seules les fiches « En ligne » sortent, champ par champ (publicView.js) ;
 *   - paramètres bornés et typés, jamais transmis tels quels à MongoDB ;
 *   - nombre de requêtes limité par adresse IP ;
 *   - CORS limité aux domaines du site, en-têtes de sécurité, cache court.
 */

const DEFAULT_ORIGINS = [
  'https://cardiolife.tn', 'https://www.cardiolife.tn',
  'http://localhost:5173', 'http://localhost:4173',
]
const allowedOrigins = () => (process.env.CATALOG_ALLOWED_ORIGINS
  ? process.env.CATALOG_ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
  : DEFAULT_ORIGINS)

function cors(req, res, next) {
  const origin = req.get('origin')
  if (origin && allowedOrigins().includes(origin)) {
    res.set('Access-Control-Allow-Origin', origin)
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
    res.set('Access-Control-Allow-Headers', 'Accept, Accept-Language, If-None-Match')
    res.set('Access-Control-Max-Age', '86400')
  }
  res.vary('Origin')
  if (req.method === 'OPTIONS') return res.status(204).end()
  next()
}

function readOnly(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next()
  res.set('Allow', 'GET, HEAD, OPTIONS')
  res.status(405).json({ message: 'API en lecture seule.' })
}

function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    // Une minute de fraîcheur, cinq de tolérance : une fiche corrigée est en ligne très vite.
    // s-maxage : les relais du site (Vercel, nginx) gardent aussi la réponse, et
    // n'interrogent CardioTrack qu'une fois par minute et par adresse.
    'Cache-Control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
  })
  next()
}

/**
 * Fenêtre glissante en mémoire, par IP. Derrière un proxy (nginx), définir
 * TRUST_PROXY pour que l'IP lue soit celle du visiteur et non celle du proxy.
 */
function rateLimit({ windowMs = 60_000, max = Number(process.env.CATALOG_RATE_LIMIT) || 240 } = {}) {
  const hits = new Map()
  setInterval(() => {
    const now = Date.now()
    for (const [ip, h] of hits) if (now - h.start > windowMs) hits.delete(ip)
  }, windowMs).unref()

  return (req, res, next) => {
    const ip = req.ip || 'unknown'
    const now = Date.now()
    let h = hits.get(ip)
    if (!h || now - h.start > windowMs) { h = { start: now, n: 0 }; hits.set(ip, h) }
    h.n++
    res.set('RateLimit-Limit', String(max))
    res.set('RateLimit-Remaining', String(Math.max(0, max - h.n)))
    if (h.n > max) {
      res.set('Retry-After', String(Math.ceil((h.start + windowMs - now) / 1000)))
      return res.status(429).json({ message: 'Trop de requêtes, réessayez dans un instant.' })
    }
    next()
  }
}

module.exports = { cors, readOnly, securityHeaders, rateLimit }
