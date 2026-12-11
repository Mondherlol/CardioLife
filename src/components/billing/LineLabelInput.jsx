import { useState, useEffect, useRef, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Layers, Package } from 'lucide-react'
import { searchCatalog } from '../../api/billing'
import { formatAmount } from '../../lib/money'
import { useDebouncedValue } from '../../hooks/useInfiniteList'

/**
 * Désignation d'une ligne, avec suggestions du catalogue pendant la frappe.
 *
 * Le catalogue s'ouvre dès qu'on entre dans le champ et se filtre à chaque lettre.
 * Rien n'est choisi d'office : ce qu'on tape reste une ligne libre tant qu'on
 * ne prend pas une suggestion (clic, ou ↑ ↓ puis Entrée). Choisir un produit
 * remplit la ligne avec sa fiche : référence, prix, description.
 *
 * La liste est rendue dans <body>, en position fixe : le tableau des lignes
 * défile horizontalement et la couperait sinon.
 */
export default function LineLabelInput({ value, onChange, onPick, placeholder = 'Désignation', className = 'bl-input' }) {
  const [open, setOpen]       = useState(false)
  const [active, setActive]   = useState(-1)
  const [results, setResults] = useState([])
  const [rect, setRect]       = useState(null)
  const inputRef = useRef(null)
  const listRef  = useRef(null)
  const query    = useDebouncedValue(value.trim(), 150)

  // Recherche seulement champ ouvert : rien ne part au chargement d'un brouillon.
  useEffect(() => {
    if (!open) return undefined
    let alive = true
    searchCatalog(query)
      .then(r => {
        if (!alive) return
        setResults([
          ...r.products.map(p => ({ ...p, source: 'product' })),
          ...r.packs.map(p => ({ ...p, source: 'pack' })),
        ].slice(0, 10))
        setActive(-1)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [query, open])

  const visible = open && results.length > 0

  // Position de la liste sous le champ, suivie au défilement.
  useLayoutEffect(() => {
    if (!visible) return undefined
    const place = () => setRect(inputRef.current?.getBoundingClientRect() || null)
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [visible])

  useEffect(() => {
    if (!visible) return undefined
    const close = e => {
      if (!inputRef.current?.contains(e.target) && !listRef.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [visible])

  function pick(entry) {
    setOpen(false)
    setResults([])
    onPick(entry, entry.source)
  }

  function onKeyDown(e) {
    if (!visible) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % results.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i <= 0 ? results.length - 1 : i - 1)) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (active >= 0) pick(results[active])
      else setOpen(false)   // texte libre conservé
    } else if (e.key === 'Escape' || e.key === 'Tab') setOpen(false)
  }

  return (
    <>
      <input
        ref={inputRef}
        className={className}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={e => { setOpen(true); onChange(e.target.value) }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {visible && rect && createPortal(
        <div
          ref={listRef}
          className="bl-suggest"
          style={{ top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 380) }}
        >
          <div className="bl-suggest-hint">{query ? 'Produits et packs correspondants' : 'Vos produits et packs'} — ou tapez librement</div>
          {results.map((r, i) => (
            <button
              key={`${r.source}-${r._id}`}
              type="button"
              className={`bl-catalog-item${i === active ? ' bl-catalog-item--active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={e => e.preventDefault()}
              onClick={() => pick(r)}
            >
              <span>
                <div className="bl-catalog-item-name">
                  {r.source === 'pack' ? <Layers size={12} /> : <Package size={12} />} {r.name}
                </div>
                <div className="bl-catalog-item-sub">
                  {r.source === 'pack'
                    ? r.content.slice(0, 3).join(' · ')
                    : [r.reference, r.brand, r.category].filter(Boolean).join(' · ')}
                </div>
              </span>
              <span className="bl-amount">{r.unitPrice ? `${formatAmount(r.unitPrice)} DT` : '—'}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}
