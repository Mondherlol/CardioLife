const { parse } = require('../richText')

/**
 * Ce que le public a le droit de voir, champ par champ. Une donnée qui n'est
 * pas écrite ici ne sort pas : ni fournisseur, ni prix d'achat, ni quantité en
 * stock, ni auteur, ni identifiant interne.
 */

/* Préfixe des médias, ex. https://api.cardiolife.tn. Sans lui, les chemins
   restent relatifs et le site les complète avec l'adresse de l'API. */
const mediaUrl = path => (path ? `${(process.env.CATALOG_MEDIA_BASE_URL || '').replace(/\/+$/, '')}${path}` : null)

/* L'anglais retombe sur le français tant qu'il n'est pas traduit. */
const loc = o => ({ fr: o?.fr || '', en: o?.en || o?.fr || '' })

function price(p) {
  const mode = p.price?.mode || 'quote'
  if (mode !== 'shown' || !(p.price?.amount > 0)) return { mode: mode === 'shown' ? 'quote' : mode }
  return {
    mode: 'shown',
    amount: p.price.amount / 1000,
    compareAt: p.price.compareAt > p.price.amount ? p.price.compareAt / 1000 : null,
    currency: 'TND',
    taxIncluded: true,
  }
}

/** `stockQty` : quantité du produit lié, lue seulement pour le mode « auto ». */
function availability(p, stockQty) {
  let status = p.availability?.mode || 'on_order'
  if (status === 'auto') status = stockQty > 0 ? 'in_stock' : 'on_order'
  return { status, leadTime: status === 'on_order' ? p.availability?.leadTime || null : null }
}

function category(c) {
  return c && c.slug ? { slug: c.slug, name: loc(c.name) } : null
}

function card(p, stockQty) {
  return {
    id: p.slug,
    slug: p.slug,
    name: loc(p.name),
    summary: loc(p.summary),
    brand: p.brand || null,
    reference: p.reference || null,
    mode: p.mode || null,
    badge: p.badge || null,
    featured: !!p.featured,
    category: category(p.category),
    image: p.images?.[0] ? { url: mediaUrl(p.images[0].path), alt: p.images[0].alt || '' } : null,
    price: price(p),
    availability: availability(p, stockQty),
    updatedAt: p.updatedAt,
  }
}

function full(p, stockQty, related = []) {
  return {
    ...card(p, stockQty),
    description: { fr: parse(p.description?.fr), en: parse(p.description?.en || p.description?.fr) },
    highlights: {
      fr: p.highlights?.fr || [],
      en: p.highlights?.en?.length ? p.highlights.en : p.highlights?.fr || [],
    },
    specs: (p.specs || []).map(s => ({ label: loc(s.label), value: loc(s.value) })),
    images: (p.images || []).map(i => ({ url: mediaUrl(i.path), alt: i.alt || '' })),
    documents: (p.documents || []).map(d => ({ url: mediaUrl(d.path), name: d.name, kind: d.kind })),
    related,
    seo: {
      title: loc(p.seo?.title?.fr ? p.seo.title : p.name),
      description: loc(p.seo?.description?.fr ? p.seo.description : p.summary),
    },
  }
}

function categoryView(c, count) {
  return {
    slug: c.slug,
    name: loc(c.name),
    description: loc(c.description),
    parent: c.parent?.slug || null,
    image: c.image ? mediaUrl(c.image) : null,
    order: c.order,
    productCount: count,
  }
}

module.exports = { card, full, categoryView }
