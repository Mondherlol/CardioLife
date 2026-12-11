/**
 * Qualité d'une fiche : ce qui manque avant de la mettre en ligne (bloquant)
 * et ce qui la rendrait meilleure (conseillé). Le score guide la saisie ;
 * seuls les points bloquants empêchent la publication.
 */

const filled = s => typeof s === 'string' && s.trim().length > 0

const CHECKS = [
  { key: 'name',        label: 'Nom',                 required: true, test: p => filled(p.name?.fr) },
  { key: 'category',    label: 'Catégorie',           required: true, test: p => !!p.category },
  { key: 'image',       label: 'Image principale',    required: true, test: p => (p.images?.length || 0) > 0 },
  { key: 'summary',     label: 'Accroche',            required: true, test: p => filled(p.summary?.fr) },
  { key: 'price',       label: 'Prix affiché',        required: true, test: p => p.price?.mode !== 'shown' || p.price?.amount > 0 },
  { key: 'description', label: 'Description',         test: p => filled(p.description?.fr) },
  { key: 'brand',       label: 'Marque',              test: p => filled(p.brand) },
  { key: 'specs',       label: 'Caractéristiques',    test: p => (p.specs?.length || 0) > 0 },
  { key: 'english',     label: 'Traduction anglaise', test: p => filled(p.name?.en) && filled(p.summary?.en) },
  { key: 'gallery',     label: 'Galerie (2 images)',  test: p => (p.images?.length || 0) > 1 },
]

function completeness(product) {
  const missing = CHECKS.filter(c => !c.test(product)).map(({ key, label, required }) => ({ key, label, required: !!required }))
  return {
    score: Math.round(((CHECKS.length - missing.length) / CHECKS.length) * 100),
    publishable: !missing.some(m => m.required),
    missing,
  }
}

module.exports = { completeness, CHECKS }
