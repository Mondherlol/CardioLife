/**
 * PDF d'un devis, d'une facture ou d'un avoir, à partir de sa feuille A4
 * (`DocumentSheet`). Une feuille plus longue qu'une page se découpe sans
 * couper une ligne, ni le bloc des totaux, ni les signatures.
 *
 * Pour un PDF au texte sélectionnable, l'impression du navigateur
 * (« Enregistrer en PDF ») reste la meilleure voie : la page d'impression la
 * propose aussi.
 */
const pdfOptions = filename => ({
  margin: 0,
  filename,
  image: { type: 'jpeg', quality: 0.98 },
  html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
  jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
  pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.ds-bottom', '.ds-signatures', '.ds-parties'] },
})

/**
 * La feuille fait au moins 297 mm : une fois convertie en pixels puis arrondie,
 * html2pdf la juge un poil plus haute qu'une page A4 et ajoute une seconde page
 * blanche. Le temps de la capture, sa hauteur minimale passe juste sous la page.
 */
async function withFittedSheet(element, render) {
  const previous = element.style.minHeight
  element.style.minHeight = '296mm'
  try { return await render() }
  finally { element.style.minHeight = previous }
}

export async function downloadSheetPdf(element, filename) {
  const { default: html2pdf } = await import('html2pdf.js')
  await withFittedSheet(element, () => html2pdf().set(pdfOptions(filename)).from(element).save())
}

/** Même PDF, rendu en base64 (data URI) pour partir en pièce jointe d'un email. */
export async function sheetPdfBase64(element) {
  const { default: html2pdf } = await import('html2pdf.js')
  return withFittedSheet(element, () =>
    html2pdf().set(pdfOptions('document.pdf')).from(element).outputPdf('datauristring'))
}

/** Nom de fichier : « Facture FA-2026-00001 — Client.pdf ». */
export function sheetFilename(doc, label) {
  const name = [label, doc.number || 'brouillon', doc.clientName].filter(Boolean).join(' — ')
  return `${name.replace(/[\\/:*?"<>|]/g, '-')}.pdf`
}
