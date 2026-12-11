const BillingSettings = require('../models/BillingSettings')
const numbering = require('./numbering')
const { KINDS } = require('../constants')

/* Anciens textes de conditions mis d'office : retirés s'ils n'ont jamais été
   modifiés (un texte personnalisé est gardé). */
const OLD_DEFAULT_TERMS = {
  quoteTerms:   'Devis valable pour la durée indiquée. Toute commande vaut acceptation des présentes conditions.',
  invoiceTerms: 'Paiement à réception de facture, au plus tard à la date d\'échéance indiquée.',
}

/** Réglages courants, créés avec leurs valeurs par défaut au premier appel. */
async function getSettings() {
  const s = await BillingSettings.findOne()
  if (!s) return BillingSettings.create({})
  let changed = false
  for (const [k, text] of Object.entries(OLD_DEFAULT_TERMS)) {
    if (s[k] === text) { s[k] = ''; changed = true }
  }
  if (s.numberFormatV !== 2) {
    if (s.numberPadding === 5) s.numberPadding = 4
    s.numberFormatV = 2
    changed = true
  }
  // Bons de livraison, arrivés après les premiers réglages.
  if (!s.prefixes?.deliveryNote) { s.prefixes.deliveryNote = 'BL'; changed = true }
  if (changed) await s.save()
  return s
}

const SIMPLE_FIELDS = [
  'defaultTaxRate', 'stampDuty', 'stampOnQuotes', 'numberPadding',
  'quoteValidityDays', 'paymentDays', 'bankDetails', 'emailSignature', 'quoteTerms', 'invoiceTerms',
]

function fail(message) {
  const err = new Error(message)
  err.status = 422
  return err
}

async function updateSettings(body = {}) {
  const s = await getSettings()

  for (const key of SIMPLE_FIELDS) if (body[key] !== undefined) s[key] = body[key]

  if (Array.isArray(body.taxRates)) {
    const rates = body.taxRates
      .map(t => ({ rate: Number(t.rate), label: String(t.label || '').trim() }))
      .filter(t => Number.isFinite(t.rate) && t.rate >= 0 && t.rate <= 100)
    const unique = [...new Map(rates.map(t => [t.rate, t])).values()].sort((a, b) => b.rate - a.rate)
    if (!unique.length) throw fail('Au moins un taux de TVA est requis.')
    s.taxRates = unique.map(t => ({ ...t, label: t.label || (t.rate ? `TVA ${t.rate} %` : 'Exonéré') }))
  }
  if (!s.taxRates.some(t => t.rate === Number(s.defaultTaxRate))) s.defaultTaxRate = s.taxRates[0].rate

  if (body.prefixes && typeof body.prefixes === 'object') {
    for (const kind of KINDS) {
      const p = body.prefixes[kind]
      if (p === undefined) continue
      const clean = String(p).trim().toUpperCase()
      if (!/^[A-Z0-9]{1,6}$/.test(clean)) throw fail('Un préfixe compte 1 à 6 lettres ou chiffres.')
      s.prefixes[kind] = clean
    }
  }

  await s.save()

  // Reprise de numérotation : `nextNumbers: { invoice: 124 }` pour l'année en cours.
  if (body.nextNumbers && typeof body.nextNumbers === 'object') {
    const year = new Date().getFullYear()
    for (const kind of KINDS) {
      const n = Number(body.nextNumbers[kind])
      if (body.nextNumbers[kind] === undefined || body.nextNumbers[kind] === '') continue
      if (!Number.isInteger(n) || n < 1) throw fail('Le prochain numéro doit être un entier positif.')
      await numbering.setNext(kind, year, n)
    }
  }
  return s
}

/**
 * Modèle des nouveaux documents, réglé depuis l'éditeur par qui gère la
 * facturation : validité et conditions des devis, délai et conditions des
 * factures, notes et remise globale. Taux, timbre et numérotation n'y sont pas.
 */
async function updateDocDefaults(kind, body = {}) {
  if (!['quote', 'invoice'].includes(kind)) throw fail('Type de document invalide.')
  const s = await getSettings()
  const text = v => String(v ?? '').trim().slice(0, 4000)
  const int = (v, min, max, label) => {
    const n = Math.round(Number(v))
    if (!Number.isFinite(n) || n < min || n > max) throw fail(`${label} : entre ${min} et ${max}.`)
    return n
  }

  if (kind === 'quote') {
    if (body.validityDays !== undefined) s.quoteValidityDays = int(body.validityDays, 1, 365, 'Validité')
    if (body.terms !== undefined) s.quoteTerms = text(body.terms)
  } else {
    if (body.paymentDays !== undefined) s.paymentDays = int(body.paymentDays, 0, 365, 'Délai de paiement')
    if (body.terms !== undefined) s.invoiceTerms = text(body.terms)
  }

  const d = s.docDefaults[kind]
  if (kind === 'quote' && body.showValidity !== undefined) d.showValidity = body.showValidity !== false
  if (body.notes !== undefined) d.notes = text(body.notes)
  if (body.internalNotes !== undefined) d.internalNotes = text(body.internalNotes)
  if (body.globalDiscountPct !== undefined) {
    const p = Number(body.globalDiscountPct) || 0
    if (p < 0 || p > 100) throw fail('La remise globale doit être entre 0 et 100 %.')
    d.globalDiscountPct = p
  }
  s.markModified('docDefaults')
  await s.save()
  return settingsView()
}

/** Réglages + prochains numéros de l'année, pour l'écran des paramètres. */
async function settingsView() {
  const s = await getSettings()
  const year = new Date().getFullYear()
  const next = await numbering.peekAll(year)
  return {
    ...s.toObject(),
    year,
    nextNumbers: Object.fromEntries(KINDS.map(k => [k, next[k] || 1])),
  }
}

module.exports = { getSettings, updateSettings, updateDocDefaults, settingsView }
