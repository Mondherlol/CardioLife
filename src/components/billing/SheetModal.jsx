import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, ExternalLink, Printer, Download } from 'lucide-react'
import DocumentSheet from './DocumentSheet'

/**
 * Le document en grand, dans une fenêtre au-dessus de la page.
 * De là : l'ouvrir dans un nouvel onglet, l'imprimer, ou télécharger le PDF.
 */
export default function SheetModal({ doc, company, customer, title, onClose, onPdf, pdfBusy }) {
  const printUrl = `/facturation/document/${doc._id}/imprimer`

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    // La page derrière ne défile plus pendant la lecture.
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return createPortal(
    <div className="bl-sheet-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bl-sheet-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="bl-sheet-modal-head">
          <strong>{title}</strong>
          <div className="bl-sheet-modal-actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => window.open(printUrl, '_blank')}>
              <ExternalLink size={13} /> Nouvel onglet
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => window.open(`${printUrl}?print=1`, '_blank')}>
              <Printer size={13} /> Imprimer
            </button>
            {onPdf && (
              <button type="button" className="btn btn--primary btn--sm" onClick={onPdf} disabled={pdfBusy}>
                {pdfBusy ? <span className="spinner" /> : <Download size={13} />} PDF
              </button>
            )}
            <button type="button" className="modal-close" onClick={onClose} title="Fermer (Échap)"><X size={18} /></button>
          </div>
        </div>
        <div className="bl-sheet-modal-body">
          <DocumentSheet doc={doc} company={company} customer={customer} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
