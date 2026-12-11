/**
 * Description HTML d'une fiche produit (éditeur du site web) → texte simple
 * pour une ligne de devis ou de facture : paragraphes conservés, puces « • »,
 * entités décodées, espaces superflus retirés.
 */

const ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»',
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô',
  ucirc: 'û', ugrave: 'ù', icirc: 'î', iuml: 'ï', euml: 'ë', deg: '°', euro: '€',
}

function decode(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

function htmlToText(html, max = 2000) {
  if (!html) return ''
  const text = decode(String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|ul|ol|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t ]+/g, ' ')
    .split('\n')
    .map(l => l.trim())
    // Une puce vide (liste imbriquée) ne laisse pas de ligne « • ».
    .filter(l => l && l !== '•')
    .join('\n')
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

module.exports = { htmlToText }
