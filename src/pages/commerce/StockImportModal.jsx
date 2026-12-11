import { useEffect, useState } from 'react'
import { toast } from 'react-toastify'
import { X, Search, PackagePlus, ImageOff, Check } from 'lucide-react'
import { listStockCandidates, importFromStock, mediaSrc } from '../../api/commerce'
import { formatApiError } from '../../api/billing'

/**
 * Produits du stock → fiches web en brouillon. Le nom, la marque, la
 * description et les images sont repris ; le reste se complète ensuite.
 */
export default function StockImportModal({ onClose, onDone }) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [picked, setPicked] = useState(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => {
      listStockCandidates(q).then(setRows).catch(err => toast.error(formatApiError(err)))
    }, 200)
    return () => clearTimeout(t)
  }, [q])

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = id => setPicked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  async function submit() {
    setBusy(true)
    try {
      const r = await importFromStock([...picked])
      toast.success(`${r.created} fiche${r.created > 1 ? 's' : ''} créée${r.created > 1 ? 's' : ''} en brouillon.`)
      onDone(r)
    } catch (err) {
      toast.error(formatApiError(err))
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal modal--md cm-import" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h2 className="modal-title"><PackagePlus size={17} /> Importer depuis le stock</h2>
            <p className="modal-subtitle">Chaque produit choisi devient une fiche en brouillon, à compléter avant la mise en ligne.</p>
          </div>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">
          <div className="search-wrap cm-import-search">
            <Search size={15} className="search-icon" />
            <input autoFocus className="search-input" placeholder="Rechercher un produit du stock…" value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <div className="cm-import-list">
            {!rows && <div className="table-loading"><span className="spinner" /></div>}
            {rows?.length === 0 && <p className="cm-import-empty">Aucun produit trouvé.</p>}
            {rows?.map(p => (
              <label key={p._id} className={`cm-import-row${p.linked ? ' cm-import-row--done' : ''}${picked.has(p._id) ? ' cm-import-row--on' : ''}`}>
                <input type="checkbox" disabled={p.linked} checked={picked.has(p._id)} onChange={() => toggle(p._id)} />
                <span className="cm-thumb cm-thumb--sm">{p.image ? <img src={mediaSrc(p.image)} alt="" loading="lazy" /> : <ImageOff size={14} />}</span>
                <span className="cm-import-text">
                  <strong>{p.name}</strong>
                  <small>{[p.brand, p.reference].filter(Boolean).join(' · ') || p.category}</small>
                </span>
                {p.linked && <span className="cm-import-done"><Check size={12} /> Déjà sur le site</span>}
              </label>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn btn--ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn--primary" disabled={!picked.size || busy} onClick={submit}>
            {busy ? <span className="spinner" /> : <PackagePlus size={15} />} Importer {picked.size || ''}
          </button>
        </div>
      </div>
    </div>
  )
}
