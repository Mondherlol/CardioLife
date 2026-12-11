/**
 * Montant en toutes lettres, en français, pour le dinar tunisien.
 *
 *   amountInWords(1250500) → « Mille deux cent cinquante dinars et cinq cents millimes »
 *
 * Orthographe traditionnelle : « quatre-vingts » et « deux cents » prennent un
 * s quand ils terminent le nombre, « vingt et un », « soixante et onze »,
 * « mille » invariable, « millions » au pluriel.
 */

const UNITS = [
  'zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf',
  'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize',
  'dix-sept', 'dix-huit', 'dix-neuf',
]
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante']

/** 0 à 99. `final` : le nombre termine l'expression (quatre-vingts). */
function below100(n, final) {
  if (n < 20) return UNITS[n]
  if (n < 70) {
    const t = Math.floor(n / 10), u = n % 10
    if (u === 0) return TENS[t]
    if (u === 1) return `${TENS[t]} et un`
    return `${TENS[t]}-${UNITS[u]}`
  }
  if (n < 80) {
    const u = n - 60
    if (u === 11) return 'soixante et onze'
    return `soixante-${UNITS[u]}`
  }
  const u = n - 80
  if (u === 0) return final ? 'quatre-vingts' : 'quatre-vingt'
  return `quatre-vingt-${UNITS[u]}`
}

/** 0 à 999. */
function below1000(n, final) {
  const h = Math.floor(n / 100), r = n % 100
  if (h === 0) return below100(r, final)
  let head
  if (h === 1) head = 'cent'
  else head = `${UNITS[h]} cent${r === 0 && final ? 's' : ''}`
  return r === 0 ? head : `${head} ${below100(r, final)}`
}

/** Entier positif en lettres. */
function numberToWords(n) {
  n = Math.floor(Math.abs(Number(n) || 0))
  if (n === 0) return 'zéro'

  const parts = []
  const billions  = Math.floor(n / 1e9)
  const millions  = Math.floor((n % 1e9) / 1e6)
  const thousands = Math.floor((n % 1e6) / 1000)
  const rest      = n % 1000

  if (billions)  parts.push(`${below1000(billions, true)} milliard${billions > 1 ? 's' : ''}`)
  if (millions)  parts.push(`${below1000(millions, true)} million${millions > 1 ? 's' : ''}`)
  if (thousands) parts.push(thousands === 1 ? 'mille' : `${below1000(thousands, false)} mille`)
  if (rest)      parts.push(below1000(rest, true))

  return parts.join(' ')
}

const capitalize = s => s.charAt(0).toUpperCase() + s.slice(1)

/** Montant en millimes → phrase complète, majuscule initiale. */
function amountInWords(millimes) {
  const total  = Math.round(Math.abs(Number(millimes) || 0))
  const dinars = Math.floor(total / 1000)
  const mill   = total % 1000

  // « un million de dinars » : de devant un nom quand le nombre finit par million(s).
  const dinarWords = numberToWords(dinars)
  const de = /(million|milliard)s?$/.test(dinarWords) ? ' de' : ''
  let text = `${dinarWords}${de} dinar${dinars > 1 ? 's' : ''}`
  if (mill) text += ` et ${numberToWords(mill)} millime${mill > 1 ? 's' : ''}`
  return capitalize(text)
}

module.exports = { amountInWords, numberToWords }
