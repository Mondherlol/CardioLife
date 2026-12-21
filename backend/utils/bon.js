const { BON_NATURES } = require('../models/Intervention')

/**
 * Applique au `bon` d'une intervention ou d'une formation les réglages reçus
 * de l'écran du bon. Lève une erreur `status: 400` sur une nature inconnue.
 */
function applyBon(target, body) {
  const { nature, signataire, reference, bonCommande, designations, retirees, quantites, lignes, sousLignes } = body
  // Une nature seule (ancien client) vaut une liste d'un élément.
  const natures = nature === undefined ? undefined
    : [...new Set((Array.isArray(nature) ? nature : [nature]).filter(Boolean))]
  if (natures && !natures.every(n => BON_NATURES.includes(n))) {
    const err = new Error("Nature d'intervention inconnue.")
    err.status = 400
    throw err
  }

  if (!target.bon) target.bon = {}
  if (reference !== undefined) target.bon.reference = String(reference).trim()
  if (bonCommande !== undefined) target.bon.bonCommande = String(bonCommande).trim()
  if (natures) target.bon.nature = natures
  if (designations !== undefined) {
    // Texte vide = retour au libellé par défaut : on n'en garde pas la trace.
    const clean = Object.entries(designations && typeof designations === 'object' ? designations : {})
      .filter(([k, v]) => /^[\w-]+\|[\w-]+$/.test(k) && typeof v === 'string' && v.trim())
      .map(([k, v]) => [k, v.trim().slice(0, 1000)])
    target.bon.designations = clean.length ? new Map(clean) : undefined
  }
  if (retirees !== undefined) {
    // Lignes proposées mais écartées du bon (une seule formation pour trois DAE…).
    const keys = [...new Set((Array.isArray(retirees) ? retirees : [])
      .filter(k => typeof k === 'string' && /^[\w-]+\|[\w-]+$/.test(k)))].slice(0, 200)
    target.bon.retirees = keys.length ? keys : undefined
  }
  if (quantites !== undefined) {
    // Quantité par ligne proposée ; 1 est la valeur par défaut, inutile de la garder.
    const clean = Object.entries(quantites && typeof quantites === 'object' ? quantites : {})
      .filter(([k, v]) => /^[\w-]+\|[\w-]+$/.test(k)
        && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) !== 1)
      .map(([k, v]) => [k, Number(v)])
    target.bon.quantites = clean.length ? new Map(clean) : undefined
  }
  if (sousLignes !== undefined) {
    /* Ligne modèle / n° de série réécrite, par ligne. Le texte vide compte :
       il efface la ligne du bon. */
    const clean = Object.entries(sousLignes && typeof sousLignes === 'object' ? sousLignes : {})
      .filter(([k, v]) => /^[\w-]+\|[\w-]+$/.test(k) && typeof v === 'string')
      .map(([k, v]) => [k, v.trim().slice(0, 1000)])
      .slice(0, 200)
    target.bon.sousLignes = clean.length ? new Map(clean) : undefined
  }
  if (lignes !== undefined) {
    if (!Array.isArray(lignes)) {
      const err = new Error('Lignes du bon invalides.')
      err.status = 400
      throw err
    }
    // Lignes ajoutées à la main ; une ligne sans libellé n'a rien à dire au client.
    const clean = lignes
      .map(l => ({
        label: String(l?.label || '').trim().slice(0, 1000),
        qty:   Number.isFinite(Number(l?.qty)) && Number(l.qty) >= 0 ? Number(l.qty) : 1,
      }))
      .filter(l => l.label)
      .slice(0, 100)
    target.bon.lignes = clean.length ? clean : undefined
  }
  if (signataire !== undefined) {
    const name = String(signataire || '').trim()
    /* La signature vaut à la date où elle est recueillie, pas à l'impression —
       ni à chaque sauvegarde automatique : la date ne bouge que si le nom change. */
    if (name !== (target.bon.signataire || '')) target.bon.signedAt = name ? new Date() : undefined
    target.bon.signataire = name
  }
  target.markModified('bon')
}

module.exports = { applyBon }
