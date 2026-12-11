import { useState, useEffect, useRef } from 'react'
import { Building2, Sparkles, Search, Plus, ArrowLeft } from 'lucide-react'
import { lookupBillingClients } from '../../api/billing'
import { useDebouncedValue } from '../../hooks/useInfiniteList'

const TYPES = {
  client:   { icon: Building2, label: 'Client',   noun: 'client',   desc: 'Déjà client de CardioLife' },
  prospect: { icon: Sparkles,  label: 'Prospect', noun: 'prospect', desc: 'Pas encore client' },
}

/**
 * Destinataire du document : on choisit d'abord Client ou Prospect, puis on
 * cherche dans ce type ou on en crée un (`onCreate(isProspect, name)`).
 */
export default function ClientTypePicker({ onPick, onCreate, invalid = false }) {
  const [type, setType] = useState(null)

  if (!type) {
    return (
      <div className={`bl-ctype${invalid ? ' bl-ctype--error' : ''}`}>
        {Object.entries(TYPES).map(([key, t]) => (
          <button key={key} type="button" className={`bl-ctype-btn bl-ctype-btn--${key}`} onClick={() => setType(key)}>
            <span className="bl-ctype-icon"><t.icon size={22} /></span>
            <span className="bl-ctype-label">{t.label}</span>
            <span className="bl-ctype-desc">{t.desc}</span>
          </button>
        ))}
      </div>
    )
  }

  return (
    <TypeSearch
      key={type}
      type={type}
      invalid={invalid}
      onBack={() => setType(null)}
      onPick={onPick}
      onCreate={name => onCreate(type === 'prospect', name)}
    />
  )
}

function TypeSearch({ type, invalid, onBack, onPick, onCreate }) {
  const t = TYPES[type]
  const [q, setQ]             = useState('')
  const [open, setOpen]       = useState(false)
  const [active, setActive]   = useState(-1)
  const [matches, setMatches] = useState([])
  const [loading, setLoading] = useState(false)
  const wrapRef = useRef(null)
  const query = useDebouncedValue(q.trim(), 200)

  useEffect(() => {
    let alive = true
    setLoading(true)
    lookupBillingClients(query, type === 'prospect')
      .then(list => { if (alive) { setMatches(list.slice(0, 8)); setActive(-1) } })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [query, type])

  useEffect(() => {
    if (!open) return undefined
    const close = e => { if (!wrapRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  // La liste se ferme avant d'ouvrir la fenêtre de création, sinon elle reste par-dessus.
  function create() {
    setOpen(false)
    onCreate(q.trim())
  }

  function onKeyDown(e) {
    // Entrée : la suggestion surlignée, sinon le nom identique, sinon création avec le nom tapé.
    if (e.key === 'Enter') {
      e.preventDefault()
      const typed = q.trim()
      if (open && active >= 0 && matches[active]) { onPick(matches[active]); return }
      const same = matches.find(c => c.name.trim().toLowerCase() === typed.toLowerCase())
      if (typed && same) { onPick(same); return }
      if (typed) create()
      return
    }
    if (!open || !matches.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % matches.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i <= 0 ? matches.length - 1 : i - 1)) }
    else if (e.key === 'Escape') setOpen(false)
  }

  return (
    <div className="bl-ctype-search">
      <div className="bl-ctype-head">
        <button type="button" className="bl-ctype-back" onClick={onBack} title="Changer de type">
          <ArrowLeft size={14} />
        </button>
        <span className={`bl-ctype-tag bl-ctype-tag--${type}`}><t.icon size={13} /> {t.label}</span>
      </div>

      <div className="bl-inline">
        <div className="bl-ctype-field" ref={wrapRef}>
          <Search size={15} className="bl-ctype-field-icon" />
          <input
            className={`bl-input${invalid ? ' bl-input--error' : ''}`}
            value={q}
            autoFocus
            autoComplete="off"
            placeholder={`Rechercher un ${t.noun}…`}
            onChange={e => { setQ(e.target.value); setOpen(true) }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
          />
          {open && (
            <div className="bl-suggest bl-suggest--inline">
              {matches.map((c, i) => (
                <button
                  key={c._id}
                  type="button"
                  className={`bl-catalog-item${i === active ? ' bl-catalog-item--active' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => onPick(c)}
                >
                  <span>
                    <div className="bl-catalog-item-name">{c.name}</div>
                    <div className="bl-catalog-item-sub">
                      {[c.address?.city, c.billing?.taxId && `MF ${c.billing.taxId}`].filter(Boolean).join(' · ')}
                    </div>
                  </span>
                </button>
              ))}
              {!loading && !matches.length && (
                <div className="bl-suggest-hint">
                  {query ? `Aucun ${t.noun} « ${query} »` : `Aucun ${t.noun} pour l'instant`}
                </div>
              )}
              <button type="button" className="bl-ctype-create" onMouseDown={e => e.preventDefault()}
                onClick={create}>
                <Plus size={14} /> {query ? `Créer le ${t.noun} « ${query} »` : `Nouveau ${t.noun}`}
              </button>
            </div>
          )}
        </div>
        <button type="button" className="btn btn--primary" onClick={create}>
          <Plus size={15} /> Nouveau {t.noun}
        </button>
      </div>
    </div>
  )
}
