import { get, post, patch, del, upload, STATIC_BASE } from './http'

const qs = params => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString()
  return s ? `?${s}` : ''
}

/* ── Fiches produit du site ── */
export const listCatalogProducts   = (params = {}) => get(`/commerce/products${qs(params)}`)
export const getCatalogProduct     = id => get(`/commerce/products/${id}`)
export const createCatalogProduct  = data => post('/commerce/products', data)
export const updateCatalogProduct  = (id, data) => patch(`/commerce/products/${id}`, data)
export const deleteCatalogProduct  = id => del(`/commerce/products/${id}`)
export const duplicateCatalogProduct = id => post(`/commerce/products/${id}/duplicate`)
export const bulkCatalogProducts   = (ids, action, extra = {}) => post('/commerce/products/bulk', { ids, action, ...extra })
export const reorderCatalogProducts = ids => post('/commerce/products/reorder', { ids })
export const getCommerceMeta       = () => get('/commerce/meta')

/* ── Catégories du site ── */
export const listCatalogCategories  = () => get('/commerce/categories')
export const createCatalogCategory  = data => post('/commerce/categories', data)
export const updateCatalogCategory  = (id, data) => patch(`/commerce/categories/${id}`, data)
export const deleteCatalogCategory  = id => del(`/commerce/categories/${id}`)
export const reorderCatalogCategories = ids => post('/commerce/categories/reorder', { ids })

/* ── Imports ── */
export const listStockCandidates = (q = '') => get(`/commerce/stock-products${qs({ q })}`)
export const importFromStock     = ids => post('/commerce/import/stock', { ids })
export const importLegacyCatalog = () => post('/commerce/import/legacy')

/* ── Médias : image (JPG, PNG, WebP) ou document PDF ── */
export function uploadCommerceMedia(file) {
  const fd = new FormData()
  fd.append('file', file)
  return upload('/commerce/media', fd)
}

/** Chemin `/uploads/...` → URL affichable. */
export const mediaSrc = path => (!path ? '' : /^https?:/.test(path) ? path : `${STATIC_BASE}${path}`)

/* ── Libellés ── */
export const STATUS_META = {
  draft:     { label: 'Brouillon', tone: 'gray' },
  published: { label: 'En ligne',  tone: 'green' },
  archived:  { label: 'Archivé',   tone: 'amber' },
}
export const MODE_LABELS = { automatique: 'Automatique', 'semi-automatique': 'Semi-automatique' }
export const BADGE_LABELS = { popular: 'Populaire', new: 'Nouveau', promo: 'Promo' }
export const PRICE_MODE_LABELS = { quote: 'Sur devis', shown: 'Prix affiché', hidden: 'Masqué' }
export const AVAILABILITY_LABELS = {
  auto: 'Selon le stock',
  in_stock: 'En stock',
  on_order: 'Sur commande',
  out_of_stock: 'Indisponible',
}
export const DOCUMENT_KIND_LABELS = {
  datasheet: 'Fiche technique',
  manual: 'Notice',
  certificate: 'Certificat',
  other: 'Autre',
}
