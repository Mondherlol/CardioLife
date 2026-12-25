import { useState, useEffect, useRef, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Layers, Package, HeartPulse } from 'lucide-react'
import { searchCatalog } from '../../api/billing'
import { formatAmount } from '../../lib/money'
import { useDebouncedValue } from '../../hooks/useInfiniteList'
import { useDeaMention, DeaMentionList, revealInList, dropStyle } from './deaMention'

/* Position fixe sous le champ, suivie au défilement et au redimensionnement. */
export function useAnchorRect(ref, visible) {
  const [rect, setRect] = useState(null)
  useLayoutEffect(() => {
    if (!visible) return undefined
    const place = () => setRect(ref.current?.getBoundingClientRect() || null)
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [visible, ref])
  return rect
}

/* Ferme la liste au clic en dehors du champ et de la liste. */
export function useOutsideClose(visible, refs, close) {
  useEffect(() => {
    if (!visible) return undefined
    const onDown = e => { if (!refs.some(r => r.current?.contains(e.target))) close() }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Désignation d'une ligne, avec suggestions pendant la frappe.
 *
 * Deux sources, en onglets dans la même liste :
 *  - le catalogue (produits et packs) : choisir remplit la ligne avec la fiche
 *    — référence, prix, description ;
 *  - le parc du client (`parc`) : on désigne un appareil, puis l'information à
 *    citer (n° de série, marque, dernier contrôle…), insérée au curseur.
 *    « @ » y mène directement (voir deaMention).
 *
 * Rien n'est choisi d'office : ce qu'on tape reste une ligne libre.
 * La liste est rendue dans <body>, en position fixe : le tableau des lignes
 * défile horizontalement et la couperait sinon.
 */
export default function LineLabelInput({
  value, onChange, onPick, onCite, parc = [], selection,
  placeholder = 'Désignation', className = 'bl-input',
}) {
  const [open, setOpen]       = useState(false)
  const [active, setActive]   = useState(-1)
  const [results, setResults] = useState([])
  // Onglet choisi à la souris ; « @ » impose le parc tant que la mention dure.
  const [tab, setTab]         = useState('catalog')
  const inputRef = useRef(null)
  const listRef  = useRef(null)
  // Le produit actif reste visible quand on descend au clavier.
  const activeRef = useRef(null)
  useEffect(() => { revealInList(activeRef.current) }, [active])

  // Le champ grandit en hauteur avec le texte : la désignation reste lisible en entier.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`
  }, [value])

  const closeAll = () => { setOpen(false); setTab('catalog') }
  // Citer n'est pas retaper la ligne : elle garde son produit du catalogue.
  const m = useDeaMention({
    value, onCite: onCite || onChange, parc, inputRef, selection,
    forced: tab === 'parc', onDone: closeAll,
  })

  // Le catalogue ne cherche pas « @2343 » : il garde le texte hors mention.
  const query = useDebouncedValue(m.mention ? '' : value.trim(), 150)

  // Recherche seulement champ ouvert : rien ne part au chargement d'un brouillon.
  useEffect(() => {
    if (!open || m.on) return undefined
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
  }, [query, open, m.on])

  const visible = open && (m.on || results.length > 0)
  const rect = useAnchorRect(inputRef, visible)
  useOutsideClose(visible, [inputRef, listRef], closeAll)

  function pick(entry) {
    setOpen(false)
    setResults([])
    onPick(entry, entry.source)
  }

  function onKeyDown(e) {
    // Une désignation tient sur une ligne : Entrée n'insère pas de saut.
    if (!visible) { if (e.key === 'Enter') e.preventDefault(); return }
    if (m.onKeyDown(e)) return
    if (m.on) {
      if (e.key === 'Enter') e.preventDefault()
      if (e.key === 'Escape' || e.key === 'Tab') closeAll()
      return
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % results.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i <= 0 ? results.length - 1 : i - 1)) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (active >= 0) pick(results[active])
      else setOpen(false)   // texte libre conservé
    } else if (e.key === 'Escape' || e.key === 'Tab') closeAll()
  }

  return (
    <>
      <textarea
        ref={inputRef}
        className={`${className} bl-autogrow`}
        rows={1}
        value={value}
        placeholder={parc.length ? `${placeholder} — @ pour citer un DAE` : placeholder}
        autoComplete="off"
        // Un collage multi-lignes devient une seule ligne.
        onChange={e => { m.syncCaret(e); setOpen(true); onChange(e.target.value.replace(/\s*\r?\n\s*/g, ' ')) }}
        onFocus={e => { m.syncCaret(e); setOpen(true) }}
        onClick={m.syncCaret}
        onKeyUp={e => { if (!['ArrowUp', 'ArrowDown'].includes(e.key)) m.syncCaret(e) }}
        onKeyDown={onKeyDown}
      />
      {visible && rect && createPortal(
        <div
          ref={listRef}
          className="bl-suggest"
          style={dropStyle(rect, Math.max(rect.width, 380))}
        >
          {/* Onglets : le catalogue, ou le parc du client. */}
          {parc.length > 0 && (
            <div className="bl-suggest-tabs" onMouseDown={e => e.preventDefault()}>
              <button type="button" className={`bl-suggest-tab${!m.on ? ' bl-suggest-tab--on' : ''}`}
                disabled={Boolean(m.mention)} onClick={() => setTab('catalog')}>
                <Package size={12} /> Catalogue
              </button>
              <button type="button" className={`bl-suggest-tab${m.on ? ' bl-suggest-tab--on' : ''}`}
                onClick={() => setTab('parc')}>
                <HeartPulse size={12} /> DAE du client ({parc.length})
              </button>
            </div>
          )}

          {m.on ? <DeaMentionList m={m} /> : (
            <>
              <div className="bl-suggest-hint">{query ? 'Produits et packs correspondants' : 'Vos produits et packs'} — ou tapez librement</div>
              {results.map((r, i) => (
                <button
                  key={`${r.source}-${r._id}`}
                  type="button"
                  className={`bl-catalog-item${i === active ? ' bl-catalog-item--active' : ''}`}
                  ref={i === active ? activeRef : undefined}
                  onMouseMove={() => { if (i !== active) setActive(i) }}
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
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}

/**
 * Description d'une ligne : un texte libre où « @ » cite aussi le parc du
 * client, comme dans la désignation. Sans parc, c'est un simple textarea.
 */
export function MentionTextarea({ value, onChange, parc = [], selection, className, ...rest }) {
  const [open, setOpen] = useState(false)
  const ref     = useRef(null)
  const listRef = useRef(null)
  const m = useDeaMention({ value, onCite: onChange, parc, inputRef: ref, selection, onDone: () => setOpen(false) })

  const visible = open && m.on
  const rect = useAnchorRect(ref, visible)
  useOutsideClose(visible, [ref, listRef], () => setOpen(false))

  function onKeyDown(e) {
    if (!visible) return
    if (m.onKeyDown(e)) return
    if (e.key === 'Escape') setOpen(false)
  }

  return (
    <>
      <textarea
        ref={ref}
        className={className}
        value={value}
        onChange={e => { m.syncCaret(e); setOpen(true); onChange(e.target.value) }}
        onFocus={e => { m.syncCaret(e); setOpen(true) }}
        onClick={e => { m.syncCaret(e); setOpen(true) }}
        onKeyUp={e => { if (!['ArrowUp', 'ArrowDown'].includes(e.key)) m.syncCaret(e) }}
        onKeyDown={onKeyDown}
        {...rest}
      />
      {visible && rect && createPortal(
        <div ref={listRef} className="bl-suggest"
          style={dropStyle(rect, Math.min(Math.max(rect.width * 0.5, 380), 520))}>
          <DeaMentionList m={m} />
        </div>,
        document.body,
      )}
    </>
  )
}
