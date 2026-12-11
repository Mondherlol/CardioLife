import { useState, useEffect, useRef } from 'react'
import { ChevronDown, Check, X, CalendarDays, CalendarClock, Banknote, CircleDot } from 'lucide-react'
import { STATUSES_BY_KIND, statusLabel } from '../../api/billing'
import { toMillimes, millimesToInput } from '../../lib/money'

/**
 * Filtres des listes Devis / Factures / Avoirs : date d'émission (`DateRangeInline`),
 * statut, échéance ou validité et montant (`ListFilters`), chacun en menu.
 */

export const EMPTY_FILTERS = {
  statuses: [],
  date: { preset: '', from: '', to: '' },
  due:  { preset: '', from: '', to: '' },
  amountMin: null,   // millimes
  amountMax: null,
}

/* ── Dates ────────────────────────────────────────────────────── */

const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const fr  = s => (s ? s.split('-').reverse().join('/') : '')
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

function periodOf(preset) {
  const t = new Date()
  const y = t.getFullYear()
  const m = t.getMonth()
  switch (preset) {
    case 'today':     return [ymd(t), ymd(t)]
    case 'week': {
      const monday = addDays(t, -((t.getDay() + 6) % 7))
      return [ymd(monday), ymd(addDays(monday, 6))]
    }
    case 'month':     return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))]
    case 'lastMonth': return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))]
    case 'quarter': {
      const q = Math.floor(m / 3) * 3
      return [ymd(new Date(y, q, 1)), ymd(new Date(y, q + 3, 0))]
    }
    case 'year':      return [ymd(new Date(y, 0, 1)), ymd(new Date(y, 11, 31))]
    case 'lastYear':  return [ymd(new Date(y - 1, 0, 1)), ymd(new Date(y - 1, 11, 31))]
    case 'next7':     return [ymd(t), ymd(addDays(t, 7))]
    case 'expired':   return ['', ymd(addDays(t, -1))]
    default:          return ['', '']
  }
}

const DATE_PRESETS = [
  { id: 'today', label: "Aujourd'hui" },
  { id: 'week', label: 'Cette semaine' },
  { id: 'month', label: 'Ce mois' },
  { id: 'lastMonth', label: 'Mois dernier' },
  { id: 'quarter', label: 'Ce trimestre' },
  { id: 'year', label: 'Cette année' },
  { id: 'lastYear', label: 'Année dernière' },
]

const DUE_PRESETS = {
  invoice: [
    { id: 'overdue', label: 'En retard' },
    { id: 'next7', label: 'Dans les 7 jours' },
    { id: 'month', label: 'Ce mois' },
  ],
  quote: [
    { id: 'expired', label: 'Expirés' },
    { id: 'next7', label: 'Expirent sous 7 jours' },
    { id: 'month', label: 'Expirent ce mois' },
  ],
}

function rangeLabel(r, presets) {
  const p = presets.find(x => x.id === r.preset)
  if (p) return p.label
  if (r.from && r.to) return r.from === r.to ? fr(r.from) : `${fr(r.from)} → ${fr(r.to)}`
  if (r.from) return `depuis le ${fr(r.from)}`
  if (r.to) return `jusqu'au ${fr(r.to)}`
  return ''
}

const fmtShort = m => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 3 })

/* ── Paramètres envoyés à l'API ───────────────────────────────── */

export function filtersToParams(f) {
  const p = {}
  if (f.statuses.length) p.status = f.statuses.join(',')
  if (f.date.from) p.dateFrom = f.date.from
  if (f.date.to) p.dateTo = f.date.to
  if (f.due.preset === 'overdue') p.overdue = 'true'
  else {
    if (f.due.from) p.dueFrom = f.due.from
    if (f.due.to) p.dueTo = f.due.to
  }
  if (f.amountMin != null) p.amountMin = f.amountMin
  if (f.amountMax != null) p.amountMax = f.amountMax
  return p
}

export function activeCount(f) {
  return (f.statuses.length ? 1 : 0)
    + (f.date.from || f.date.to ? 1 : 0)
    + (f.due.preset || f.due.from || f.due.to ? 1 : 0)
    + (f.amountMin != null || f.amountMax != null ? 1 : 0)
}

/* ── Bouton + panneau ─────────────────────────────────────────── */

function FilterPopover({ icon: Icon, label, value, onClear, children, align = 'left' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onDown = e => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const onKey = e => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="bl-filter" ref={ref}>
      <button type="button" className={`bl-filter-btn${value ? ' bl-filter-btn--on' : ''}${open ? ' bl-filter-btn--open' : ''}`}
        onClick={() => setOpen(o => !o)}>
        <Icon size={14} />
        <span>{label}{value ? <> : <strong>{value}</strong></> : null}</span>
        {value
          ? <span className="bl-filter-clear" role="button" title="Retirer ce filtre"
              onClick={e => { e.stopPropagation(); onClear(); setOpen(false) }}><X size={12} /></span>
          : <ChevronDown size={13} className="bl-filter-caret" />}
      </button>
      {open && (
        <div className={`bl-filter-pop bl-filter-pop--${align}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

function RangePanel({ value, presets, onChange, close }) {
  const [from, setFrom] = useState(value.from)
  const [to, setTo]     = useState(value.to)
  const pick = id => {
    const [f, t] = periodOf(id)
    onChange({ preset: id, from: f, to: t })
    close()
  }
  const apply = () => { onChange({ preset: '', from, to }); close() }
  return (
    <div className="bl-range">
      <div className="bl-range-presets">
        {presets.map(p => (
          <button key={p.id} type="button"
            className={`bl-filter-preset${value.preset === p.id ? ' bl-filter-preset--on' : ''}`}
            onClick={() => pick(p.id)}>
            {p.label}
            {value.preset === p.id && <Check size={13} />}
          </button>
        ))}
      </div>
      <div className="bl-range-custom">
        <div className="bl-range-title">Dates précises</div>
        <label>Du
          <input type="date" className="bl-input" value={from} max={to || undefined}
            onChange={e => setFrom(e.target.value)} />
        </label>
        <label>Au
          <input type="date" className="bl-input" value={to} min={from || undefined}
            onChange={e => setTo(e.target.value)} />
        </label>
        <button type="button" className="btn btn--primary btn--sm bl-range-apply"
          disabled={!from && !to} onClick={apply}>
          Appliquer
        </button>
      </div>
    </div>
  )
}
function AmountPanel({ min, max, onChange, close }) {
  const [lo, setLo] = useState(millimesToInput(min))
  const [hi, setHi] = useState(millimesToInput(max))
  const apply = () => {
    onChange(lo === '' ? null : toMillimes(lo), hi === '' ? null : toMillimes(hi))
    close()
  }
  return (
    <>
      <div className="bl-filter-range">
        <label>Minimum (DT)
          <input className="bl-input bl-input--num" inputMode="decimal" value={lo} placeholder="0"
            onChange={e => setLo(e.target.value)} onKeyDown={e => e.key === 'Enter' && apply()} autoFocus />
        </label>
        <label>Maximum (DT)
          <input className="bl-input bl-input--num" inputMode="decimal" value={hi} placeholder="∞"
            onChange={e => setHi(e.target.value)} onKeyDown={e => e.key === 'Enter' && apply()} />
        </label>
      </div>
      <button type="button" className="btn btn--primary btn--sm bl-filter-apply" onClick={apply}>Appliquer</button>
    </>
  )
}

/* ── Date d'émission, toujours visible dans la barre ─────────────── */

export function DateRangeInline({ value, onChange }) {
  return (
    <FilterPopover icon={CalendarDays} label="Date" value={rangeLabel(value, DATE_PRESETS)}
      onClear={() => onChange(EMPTY_FILTERS.date)}>
      {close => <RangePanel value={value} presets={DATE_PRESETS} onChange={onChange} close={close} />}
    </FilterPopover>
  )
}
/* ── Barre ────────────────────────────────────────────────────── */

export default function ListFilters({ kind, filters, onChange, counts = {} }) {
  const set = patch => onChange({ ...filters, ...patch })
  const statuses = STATUSES_BY_KIND[kind] || []
  const duePresets = DUE_PRESETS[kind]

  const statusValue = filters.statuses.length === 0 ? ''
    : filters.statuses.length === 1 ? statusLabel(kind, filters.statuses[0])
    : `${filters.statuses.length} statuts`

  const amountValue = filters.amountMin != null && filters.amountMax != null
    ? `${fmtShort(filters.amountMin)} – ${fmtShort(filters.amountMax)} DT`
    : filters.amountMin != null ? `≥ ${fmtShort(filters.amountMin)} DT`
    : filters.amountMax != null ? `≤ ${fmtShort(filters.amountMax)} DT`
    : ''

  const toggleStatus = s => set({
    statuses: filters.statuses.includes(s) ? filters.statuses.filter(x => x !== s) : [...filters.statuses, s],
  })

  return (
    <>
      <FilterPopover icon={CircleDot} label="Statut" value={statusValue} onClear={() => set({ statuses: [] })}>
        {() => (
          <div className="bl-filter-checks">
            {statuses.map(s => {
              const on = filters.statuses.includes(s)
              return (
                <button key={s} type="button" className={`bl-filter-check${on ? ' bl-filter-check--on' : ''}`}
                  onClick={() => toggleStatus(s)}>
                  <span className="bl-filter-box">{on && <Check size={11} />}</span>
                  <span className="bl-filter-check-label">{statusLabel(kind, s)}</span>
                  <span className="bl-filter-count">{counts[s] || 0}</span>
                </button>
              )
            })}
          </div>
        )}
      </FilterPopover>

      {duePresets && (
        <FilterPopover icon={CalendarClock} label={kind === 'quote' ? 'Validité' : 'Échéance'}
          value={rangeLabel(filters.due, duePresets)} onClear={() => set({ due: EMPTY_FILTERS.due })}>
          {close => <RangePanel value={filters.due} presets={duePresets} onChange={due => set({ due })} close={close} />}
        </FilterPopover>
      )}

      <FilterPopover icon={Banknote} label="Montant" value={amountValue} align="right"
        onClear={() => set({ amountMin: null, amountMax: null })}>
        {close => (
          <AmountPanel min={filters.amountMin} max={filters.amountMax} close={close}
            onChange={(amountMin, amountMax) => set({ amountMin, amountMax })} />
        )}
      </FilterPopover>
    </>
  )
}
