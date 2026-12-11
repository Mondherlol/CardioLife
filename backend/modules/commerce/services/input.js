const mongoose = require('mongoose')
const { MODES, BADGES, PRICE_MODES, AVAILABILITY, DOCUMENT_KINDS, STATUSES, LIMITS } = require('../constants')
const { normalize } = require('../richText')

/**
 * Corps de requête → champs autorisés, typés et bornés. Seules les clés
 * présentes dans le corps sont renvoyées : un PATCH ne touche que ce qu'il
 * envoie. Tout le reste (dates, auteur, lien WordPress) est ignoré.
 */

const fail = (message, status = 422) => Object.assign(new Error(message), { status })

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const loc = (v, max) => ({ fr: str(obj(v).fr, max), en: str(obj(v).en, max) })
const rich = (v, max) => ({ fr: normalize(obj(v).fr, max), en: normalize(obj(v).en, max) })
const oneOf = (v, list, fallback = null) => (list.includes(v) ? v : fallback)

/* Les fichiers viennent du dossier d'envoi du serveur, jamais d'une URL externe. */
const MEDIA_PATH = /^\/uploads\/[a-z0-9][a-z0-9/_.-]*$/i
const mediaPath = p => {
  const s = str(p, 300)
  return MEDIA_PATH.test(s) && !s.includes('..') ? s : null
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/œ/g, 'oe')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.slug)
}

const millimes = v => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0 || n > 1e11) throw fail('Montant invalide.')
  return Math.round(n)
}

const has = (body, key) => Object.prototype.hasOwnProperty.call(body, key)

function productInput(body = {}) {
  const out = {}
  if (has(body, 'slug')) out.slug = slugify(body.slug)
  if (has(body, 'status')) out.status = oneOf(body.status, STATUSES, 'draft')
  if (has(body, 'order')) out.order = Number.isFinite(Number(body.order)) ? Number(body.order) : 0
  if (has(body, 'category')) {
    out.category = body.category && mongoose.isValidObjectId(body.category) ? body.category : null
  }
  if (has(body, 'brand')) out.brand = str(body.brand, 80)
  if (has(body, 'reference')) out.reference = str(body.reference, 80)
  if (has(body, 'mode')) out.mode = oneOf(body.mode, MODES)
  if (has(body, 'badge')) out.badge = oneOf(body.badge, BADGES)
  if (has(body, 'featured')) out.featured = !!body.featured

  if (has(body, 'name')) out.name = loc(body.name, LIMITS.name)
  if (has(body, 'summary')) out.summary = loc(body.summary, LIMITS.summary)
  if (has(body, 'description')) out.description = rich(body.description, LIMITS.description)
  if (has(body, 'highlights')) {
    const list = v => (Array.isArray(v) ? v : []).map(x => str(x, LIMITS.highlight)).filter(Boolean).slice(0, LIMITS.highlights)
    out.highlights = { fr: list(obj(body.highlights).fr), en: list(obj(body.highlights).en) }
  }
  if (has(body, 'specs')) {
    out.specs = (Array.isArray(body.specs) ? body.specs : [])
      .map(s => ({ label: loc(obj(s).label, LIMITS.specText), value: loc(obj(s).value, LIMITS.specText) }))
      .filter(s => s.label.fr && s.value.fr)
      .slice(0, LIMITS.specs)
  }
  if (has(body, 'images')) {
    out.images = (Array.isArray(body.images) ? body.images : [])
      .map(i => ({ path: mediaPath(obj(i).path), alt: str(obj(i).alt, 160) }))
      .filter(i => i.path)
      .slice(0, LIMITS.images)
  }
  if (has(body, 'documents')) {
    out.documents = (Array.isArray(body.documents) ? body.documents : [])
      .map(d => ({ path: mediaPath(obj(d).path), name: str(obj(d).name, 120) || 'Document', kind: oneOf(obj(d).kind, DOCUMENT_KINDS, 'other') }))
      .filter(d => d.path)
      .slice(0, LIMITS.documents)
  }
  if (has(body, 'price')) {
    const p = obj(body.price)
    out.price = { mode: oneOf(p.mode, PRICE_MODES, 'quote'), amount: millimes(p.amount), compareAt: millimes(p.compareAt) }
  }
  if (has(body, 'availability')) {
    const a = obj(body.availability)
    out.availability = { mode: oneOf(a.mode, AVAILABILITY, 'on_order'), leadTime: str(a.leadTime, 60) }
  }
  if (has(body, 'stockProduct')) {
    out.stockProduct = body.stockProduct && mongoose.isValidObjectId(body.stockProduct) ? body.stockProduct : null
  }
  if (has(body, 'related')) {
    out.related = [...new Set((Array.isArray(body.related) ? body.related : []).map(String))]
      .filter(id => mongoose.isValidObjectId(id))
      .slice(0, LIMITS.related)
  }
  if (has(body, 'seo')) {
    const s = obj(body.seo)
    out.seo = { title: loc(s.title, LIMITS.seoTitle), description: loc(s.description, LIMITS.seoDescription) }
  }
  return out
}

function categoryInput(body = {}) {
  const out = {}
  if (has(body, 'slug')) out.slug = slugify(body.slug)
  if (has(body, 'name')) out.name = loc(body.name, 80)
  if (has(body, 'description')) out.description = loc(body.description, 300)
  if (has(body, 'parent')) out.parent = body.parent && mongoose.isValidObjectId(body.parent) ? body.parent : null
  if (has(body, 'image')) out.image = mediaPath(body.image) || ''
  if (has(body, 'order')) out.order = Number.isFinite(Number(body.order)) ? Number(body.order) : 0
  if (has(body, 'isVisible')) out.isVisible = !!body.isVisible
  return out
}

module.exports = { productInput, categoryInput, slugify, fail }
