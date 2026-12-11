import { useEffect, useRef, useState } from 'react'
import { X, Barcode, Check } from 'lucide-react'
import { listStockItems } from '../../api/billing'
import { formatDate } from '../../lib/money'

/* Exemplaires en stock, gardés le temps de la page : plusieurs lignes du même
   produit n'interrogent le serveur qu'une fois. */
const cache = new Map()
function loadItems(product, client) {
  const key = `${product}|${client || ''}`
  if (!cache.has(key)) cache.set(key, listStockItems(product, client).catch(() => { cache.delete(key); return [] }))
  return cache.get(key)
}

/**
 * N° de série livrés sur une ligne de bon de livraison : des pastilles, et une
 * saisie qui propose les numéros en stock du produit (ou accepte un numéro tapé).
 * `taken` : numéros déjà pris par les autres lignes, à ne pas reproposer.
 */
export default function SerialPicker({ product, client, value = [], max, taken = [], onChange }) {
  const [items, setItems] = useState(null)
  const [text, setText]   = useState('')
  const [open, setOpen]   = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!product) { setItems([]); return }
    let alive = true
    loadItems(product, client).then(list => { if (alive) setItems(list) })
    return () => { alive = false }
  }, [product, client])

  useEffect(() => {
    if (!open) return undefined
    const close = e => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const serialized = (items || []).filter(it => it.serialNumber)
  const lotsOnly = items && items.length > 0 && serialized.length === 0
  const q = text.trim().toLowerCase()
  const options = serialized
    .filter(it => !value.includes(it.serialNumber) && !taken.includes(it.serialNumber))
    .filter(it => !q || it.serialNumber.toLowerCase().includes(q))
    .slice(0, 40)

  const full = max != null && value.length >= max
  const add = sn => {
    const s = String(sn || '').trim()
    if (!s || value.includes(s) || full) return
    onChange([...value, s])
    setText('')
  }
  const remove = sn => onChange(value.filter(x => x !== sn))

  if (lotsOnly && !value.length) {
    return (
      <div className="bl-serial bl-serial--lots">
        <Barcode size={13} />
        <span>Suivi par lot : à la livraison, le stock sort les lots à la DLC la plus proche.</span>
      </div>
    )
  }

  return (
    <div className={`bl-serial${open ? ' bl-serial--open' : ''}`} ref={ref}>
      <span className="bl-serial-label">
        <Barcode size={13} /> N° de série
        {max != null && <small className={value.length === max ? 'bl-serial-ok' : ''}>{value.length}/{max}</small>}
      </span>
      <div className="bl-serial-box" onClick={() => !full && setOpen(true)}>
        {value.map(sn => (
          <span key={sn} className="bl-serial-chip">
            {sn}
            <button type="button" onClick={e => { e.stopPropagation(); remove(sn) }} title="Retirer"><X size={11} /></button>
          </span>
        ))}
        {!full && (
          <input className="bl-serial-input" value={text}
            placeholder={value.length ? '' : (serialized.length ? 'Choisir ou saisir un n° de série…' : 'Saisir un n° de série…')}
            onFocus={() => setOpen(true)}
            onChange={e => { setText(e.target.value); setOpen(true) }}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(options.length === 1 && q ? options[0].serialNumber : text) }
              if (e.key === 'Backspace' && !text && value.length) remove(value[value.length - 1])
              if (e.key === 'Escape') setOpen(false)
            }} />
        )}
      </div>
      {open && !full && (items === null || options.length > 0 || (q && !serialized.some(it => it.serialNumber.toLowerCase() === q))) && (
        <div className="bl-serial-pop">
          {items === null && <div className="bl-serial-empty"><span className="spinner" /></div>}
          {options.map(it => (
            <button key={it._id} type="button" className="bl-serial-opt" onClick={() => add(it.serialNumber)}>
              <strong>{it.serialNumber}</strong>
              {it.reserved && <span className="bl-serial-tag">Réservé pour ce client</span>}
              {it.expirationDate && <small>DLC {formatDate(it.expirationDate)}</small>}
            </button>
          ))}
          {q && !serialized.some(it => it.serialNumber.toLowerCase() === q) && (
            <button type="button" className="bl-serial-opt bl-serial-opt--free" onClick={() => add(text)}>
              <Check size={12} /> Ajouter « {text.trim()} »
              {product && <small>absent du stock</small>}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
