import { useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { Printer, Download, X } from 'lucide-react'
import { getDocument, getBillingSettings, KIND_LABELS, formatApiError } from '../../api/billing'
import { getAppSettings } from '../../api/appSettings'
import DocumentSheet, { sheetParties } from '../../components/billing/DocumentSheet'
import { downloadSheetPdf, sheetFilename } from '../../lib/billingPdf'
import './SalesDocumentPrintPage.css'

/**
 * Le document seul, sans le cadre de l'application : « Imprimer » l'envoie à
 * l'imprimante (ou « Enregistrer en PDF », au texte sélectionnable), et
 * « Télécharger » produit directement le fichier.
 */
export default function SalesDocumentPrintPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const sheetRef = useRef(null)
  const [data, setData]   = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy]   = useState(false)

  useEffect(() => {
    Promise.all([getDocument(id), getAppSettings(), getBillingSettings()])
      .then(([doc, app, billing]) => {
        setData({ doc, ...sheetParties(doc, app.company, billing) })
        document.title = sheetFilename(doc, KIND_LABELS[doc.kind]).replace(/\.pdf$/, '')
      })
      .catch(err => setError(formatApiError(err)))
  }, [id])

  // « Imprimer » depuis l'aperçu : la boîte d'impression s'ouvre d'elle-même,
  // une fois le logo chargé.
  useEffect(() => {
    if (!data || params.get('print') !== '1') return undefined
    const timer = setTimeout(() => window.print(), 400)
    return () => clearTimeout(timer)
  }, [data, params])

  async function download() {
    setBusy(true)
    try { await downloadSheetPdf(sheetRef.current, sheetFilename(data.doc, KIND_LABELS[data.doc.kind])) }
    finally { setBusy(false) }
  }

  if (error) return <div className="bp-root"><div className="bp-msg">{error}</div></div>
  if (!data) return <div className="bp-root"><div className="bp-msg"><span className="spinner" /></div></div>

  return (
    <div className="bp-root">
      <div className="bp-toolbar">
        <span className="bp-title">{KIND_LABELS[data.doc.kind]} {data.doc.number || '(brouillon)'}</span>
        <div className="bp-actions">
          <button className="btn btn--ghost" onClick={download} disabled={busy}>
            {busy ? <span className="spinner" /> : <Download size={14} />} Télécharger le PDF
          </button>
          <button className="btn btn--primary" onClick={() => window.print()}>
            <Printer size={14} /> Imprimer
          </button>
          <button className="btn btn--ghost" onClick={() => window.close()} title="Fermer"><X size={14} /></button>
        </div>
      </div>
      <div className="bp-paper">
        <DocumentSheet ref={sheetRef} doc={data.doc} company={data.company} customer={data.customer} />
      </div>
    </div>
  )
}
