/**
 * Montants de la facturation : le serveur parle en millimes (entiers), l'écran
 * en dinars à trois décimales. Les conversions se font ici et nulle part
 * ailleurs.
 */

/** 1250500 → « 1 250,500 » (sans devise). */
export function formatAmount(millimes) {
  const n = Number(millimes) || 0
  return (n / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
}

/** 1250500 → « 1 250,500 DT ». */
export const formatMoney = millimes => `${formatAmount(millimes)} DT`

/** Saisie « 1 250,5 » / « 1250.5 » → 1250500. Vide ou invalide → 0. */
export function toMillimes(input) {
  if (input === '' || input == null) return 0
  const n = Number(String(input).replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : 0
}

/** 1250500 → « 1250,5 », pour pré-remplir un champ de saisie. */
export function millimesToInput(millimes) {
  if (millimes == null || millimes === 0) return ''
  return String(Number(millimes) / 1000).replace('.', ',')
}

/** Quantité ou pourcentage saisi → nombre. */
export function parseNumber(input) {
  if (input === '' || input == null) return 0
  const n = Number(String(input).replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

export const numberToInput = n => (n == null || n === 0 ? '' : String(n).replace('.', ','))

/** Date ISO → « 03/12/2026 ». */
export function formatDate(d) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
}

/** Date → « AAAA-MM-JJ » pour un champ <input type="date">. */
export function toDateInput(d) {
  if (!d) return ''
  const x = new Date(d)
  return Number.isNaN(x.getTime()) ? '' : x.toISOString().slice(0, 10)
}
