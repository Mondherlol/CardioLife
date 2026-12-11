/**
 * Calcul des montants d'un document commercial.
 *
 * Fonctions pures, sans base ni Express : c'est la partie où une erreur coûte
 * de l'argent, elle est couverte par `tests/calculator.test.js`.
 *
 * Règles :
 *  - Tous les montants sont des ENTIERS en millimes (1 DT = 1000). Aucun calcul
 *    ne se fait en dinars décimaux : 0,1 + 0,2 ne vaut pas 0,3 en virgule
 *    flottante, et une facture ne tolère pas l'à-peu-près.
 *  - Arrondi au millime le plus proche, demi vers le haut, à chaque étape
 *    visible sur le document (ligne, remise, base, taxe).
 *  - La TVA se calcule par taux, sur la base cumulée des lignes de ce taux —
 *    pas ligne par ligne — comme l'exige la ventilation imprimée en pied.
 *  - La remise globale se répartit sur les lignes au prorata : chaque base de
 *    TVA est ainsi réduite de sa part exacte.
 */

const round = n => Math.round(n + Number.EPSILON * Math.sign(n))

/** Quantité : nombre positif, 3 décimales au plus. */
function normQty(q) {
  const n = Number(q)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 1000) / 1000
}

/** Pourcentage entre 0 et 100, 2 décimales au plus. */
function normPct(p) {
  const n = Number(p)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(100, Math.round(n * 100) / 100)
}

/** Montant en millimes : entier positif. */
function normMillimes(m) {
  const n = Number(m)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n)
}

/**
 * @param {object} doc
 *   lines[]        { type, quantity, unitPrice (millimes), discountPct, taxRate }
 *   globalDiscountPct | globalDiscountAmount (millimes HT)
 *   vatExempt      exonération du client : toutes les lignes à 0 %
 *   stampDuty      timbre fiscal en millimes (0 = aucun)
 * @returns {{ lines, totals }} lignes enrichies de leurs montants, et totaux
 */
function computeDocument(doc = {}) {
  const globalPct = normPct(doc.globalDiscountPct)
  // Remise globale en montant HT (millimes) : prend le pas sur le pourcentage.
  const globalAmount = normMillimes(doc.globalDiscountAmount)
  const exempt    = !!doc.vatExempt

  const lines = (doc.lines || []).map(line => {
    if (line.type && line.type !== 'item') {
      return { ...line, totalHT: 0, lineDiscount: 0, grossHT: 0 }
    }
    const quantity    = normQty(line.quantity)
    const unitPrice   = normMillimes(line.unitPrice)
    const discountPct = normPct(line.discountPct)
    const taxRate     = exempt ? 0 : normPct(line.taxRate)

    const grossHT      = round(quantity * unitPrice)
    const lineDiscount = round(grossHT * discountPct / 100)
    const afterLine    = grossHT - lineDiscount
    const globalShare  = globalAmount ? 0 : round(afterLine * globalPct / 100)

    return {
      ...line, type: 'item', quantity, unitPrice, discountPct, taxRate,
      grossHT, lineDiscount, afterLine, globalShare,
    }
  })

  const items = lines.filter(l => l.type === 'item')

  // Remise globale en montant : répartie sur les lignes au prorata, le reste
  // d'arrondi sur la plus grosse, pour que la somme tombe juste.
  if (globalAmount) {
    const base = items.reduce((s, l) => s + l.afterLine, 0)
    const amount = Math.min(globalAmount, base)
    if (base > 0 && amount > 0) {
      for (const l of items) l.globalShare = round(l.afterLine * amount / base)
      const gap = amount - items.reduce((s, l) => s + l.globalShare, 0)
      if (gap) items.reduce((a, b) => (b.afterLine > a.afterLine ? b : a)).globalShare += gap
    }
  }
  for (const l of items) l.totalHT = l.afterLine - l.globalShare

  const subtotalHT     = items.reduce((s, l) => s + l.grossHT, 0)
  const lineDiscounts  = items.reduce((s, l) => s + l.lineDiscount, 0)
  const globalDiscount = items.reduce((s, l) => s + l.globalShare, 0)
  const netHT          = items.reduce((s, l) => s + l.totalHT, 0)

  // Ventilation de la TVA par taux, du plus élevé au plus bas.
  const byRate = new Map()
  for (const l of items) byRate.set(l.taxRate, (byRate.get(l.taxRate) || 0) + l.totalHT)
  const taxes = [...byRate.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([rate, base]) => ({ rate, base, amount: round(base * rate / 100) }))

  const totalTax  = taxes.reduce((s, t) => s + t.amount, 0)
  // Pas de timbre sur un document vide : il n'y a rien à facturer.
  const stampDuty = items.length ? normMillimes(doc.stampDuty) : 0
  const totalTTC  = netHT + totalTax + stampDuty

  // Les lignes ne gardent pas la part de remise globale : elle se lit au total.
  const cleanLines = lines.map(({ globalShare, afterLine, ...l }) => l)

  return {
    lines: cleanLines,
    totals: {
      subtotalHT,
      lineDiscounts,
      globalDiscount,
      discountTotal: lineDiscounts + globalDiscount,
      netHT,
      taxes,
      totalTax,
      stampDuty,
      totalTTC,
    },
  }
}

module.exports = { computeDocument, normQty, normPct, normMillimes }
