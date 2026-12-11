/**
 * Texte enrichi léger des fiches produit.
 *
 *   ## Intertitre
 *   Un paragraphe, avec du **gras**.
 *   - une puce
 *   1. une étape numérotée
 *
 * Pas de HTML, volontairement : l'API publique renvoie des blocs que le site
 * affiche comme du texte. Rien de ce qui est saisi ici ne peut s'exécuter dans
 * le navigateur d'un visiteur.
 */

const LIST_ITEM = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/
const HEADING = /^\s*#{2,4}\s+(.*)$/

/** Texte saisi → texte rangé : fins de ligne unifiées, caractères de contrôle retirés, longueur bornée. */
function normalize(text, max = 30000) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max)
}

/**
 * Texte → blocs :
 *   { type: 'heading', text }
 *   { type: 'paragraph', text }
 *   { type: 'list', ordered, items: [text] }
 * Le gras reste dans le texte sous la forme `**…**`.
 */
function parse(text) {
  const blocks = []
  let para = null
  let list = null
  const endPara = () => { if (para) blocks.push({ type: 'paragraph', text: para.join(' ') }); para = null }
  const endList = () => { if (list) blocks.push(list); list = null }

  for (const raw of normalize(text).split('\n')) {
    const line = raw.trim()
    if (!line) { endPara(); endList(); continue }

    const h = line.match(HEADING)
    if (h) { endPara(); endList(); blocks.push({ type: 'heading', text: h[1].trim() }); continue }

    const li = line.match(LIST_ITEM)
    if (li) {
      endPara()
      const ordered = li[1] !== undefined
      if (list && list.ordered !== ordered) endList()
      if (!list) list = { type: 'list', ordered, items: [] }
      list.items.push(li[2].trim())
      continue
    }

    endList()
    if (!para) para = []
    para.push(line)
  }
  endPara()
  endList()
  return blocks
}

/** Sans marqueurs : pour la recherche et les balises meta. */
function toPlain(text) {
  return normalize(text)
    .replace(/\*\*/g, '')
    .replace(/^\s*#{2,4}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

module.exports = { normalize, parse, toPlain }
