/**
 * Module e-commerce : le catalogue publié sur cardiolife.tn.
 *
 * Il est indépendant du stock. Une fiche web peut s'appuyer sur un produit du
 * stock (import, disponibilité), mais elle a son propre nom, ses propres
 * textes et ses propres images : ce qu'on montre au public n'est pas ce qu'on
 * gère en entrepôt.
 */

const STATUSES = ['draft', 'published', 'archived']
const STATUS_LABELS = { draft: 'Brouillon', published: 'En ligne', archived: 'Archivé' }

const MODES = ['automatique', 'semi-automatique']
const BADGES = ['popular', 'new', 'promo']

/* Prix : affiché sur le site, remplacé par « sur devis », ou absent. */
const PRICE_MODES = ['quote', 'shown', 'hidden']

/* « auto » lit le stock du produit lié : en stock s'il en reste, sinon sur
   commande. La quantité elle-même ne sort jamais. */
const AVAILABILITY = ['auto', 'in_stock', 'on_order', 'out_of_stock']

const DOCUMENT_KINDS = ['datasheet', 'manual', 'certificate', 'other']

const LIMITS = {
  slug: 120,
  name: 160,
  summary: 400,
  description: 30000,
  highlight: 160,
  highlights: 10,
  specs: 40,
  specText: 200,
  images: 12,
  documents: 10,
  related: 12,
  seoTitle: 70,
  seoDescription: 170,
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

module.exports = {
  STATUSES, STATUS_LABELS, MODES, BADGES, PRICE_MODES, AVAILABILITY, DOCUMENT_KINDS, LIMITS, SLUG_RE,
}
