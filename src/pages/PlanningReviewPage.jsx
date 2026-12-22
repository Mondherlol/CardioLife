import { useState, useEffect, useMemo, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  Search, X, Save, PauseCircle, ChevronDown, ChevronRight, AlertTriangle,
  CheckCircle2, Wand2, ArrowUpDown, ExternalLink, Lock,
} from 'lucide-react'
import { getPlanningReview, applyPlanningReview } from '../api/contracts'

/**
 * Analyse du planning — une ligne par contrat actif.
 *
 * Chaque site ne doit avoir qu'UNE visite prévue. La ligne montre le contrat,
 * le dernier contrôle réalisé, les visites prévues aujourd'hui (et d'où elles
 * viennent), et propose la visite à garder. On corrige la date / le type puis
 * « Enregistrer » : toutes les visites prévues du site sont remplacées par
 * celle-ci. « En attente » la met en attente de RDV.
 */

const TYPES = [
  { value: 'semestriel', label: 'Semestriel' },
  { value: 'annuel',     label: 'Annuel' },
]
const TYPE_LABEL = { semestriel: 'Semestriel', annuel: 'Annuel', hors_contrat: 'Hors contrat' }

const ORIGIN_LABEL = {
  import:    'Import Excel',
  contrat:   'Calendrier contrat',
  cloture:   'Prévue à la clôture',
  checklist: 'Checklist',
  main:      'À la main',
  analyse:   'Analyse',
  recalage:  'Recalage auto',
  attente:   'En attente',
  autre:     'Autre',
}

const fmt   = d => (d ? new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' }) : '—')
const toDay = d => {
  if (!d) return ''
  const x = new Date(d)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}
const addDay = day => {
  const x = new Date(`${day}T12:00:00`)
  x.setDate(x.getDate() + 1)
  return toDay(x)
}

/** Ligne propre : une seule visite prévue, identique à la proposition. */
function isClean(r) {
  if (r.pending.length !== 1) return false
  const p = r.pending[0]
  return toDay(p.date) === toDay(r.proposal.date) && p.type === r.proposal.type && p.enAttente === r.proposal.attente
}

const todayDay = toDay(new Date())

export default function PlanningReviewPage() {
  const [rows,    setRows]    = useState([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState('')
  const [edits,   setEdits]   = useState({})     // contractId → { date, type }
  const [open,    setOpen]    = useState({})     // contractId → bool (visites prévues dépliées)
  const [busy,    setBusy]    = useState({})     // contractId → bool
  const [search,  setSearch]  = useState('')
  const [filter,  setFilter]  = useState('todo') // todo | late | clean | all
  const [sort,    setSort]    = useState({ key: 'client', dir: 1 })
  const [bulk,    setBulk]    = useState(null)   // { done, total }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRows(await getPlanningReview())
      setEdits({})
    } catch (err) {
      setError(err.message || 'Chargement impossible.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const valueOf = r => edits[r.contractId] || { date: toDay(r.proposal.date), type: r.proposal.type }

  function setEdit(r, patch) {
    setEdits(e => ({ ...e, [r.contractId]: { ...valueOf(r), ...patch } }))
  }

  async function apply(r, { attente = false, silent = false } = {}) {
    const v = valueOf(r)
    if (!attente && !v.date) { toast.warn('Choisissez une date.'); return false }
    if (!attente && r.last && v.date <= toDay(r.last.date)) {
      toast.warn(`La date doit suivre le dernier contrôle clôturé (${fmt(r.last.date)}).`)
      return false
    }
    setBusy(b => ({ ...b, [r.contractId]: true }))
    try {
      const row = await applyPlanningReview(r.contractId, { date: v.date, type: v.type, attente })
      setRows(list => list.map(x => (x.contractId === r.contractId ? row : x)))
      setEdits(e => { const n = { ...e }; delete n[r.contractId]; return n })
      if (!silent) toast.success(`${r.clientName} — ${attente ? 'mis en attente de RDV' : `contrôle ${TYPE_LABEL[v.type].toLowerCase()} le ${fmt(`${v.date}T12:00:00`)}`}`)
      return true
    } catch (err) {
      toast.error(`${r.clientName} : ${err.message || 'enregistrement impossible.'}`)
      return false
    } finally {
      setBusy(b => ({ ...b, [r.contractId]: false }))
    }
  }

  const counts = useMemo(() => ({
    todo:  rows.filter(r => !isClean(r)).length,
    late:  rows.filter(r => r.pending.some(p => p.late)).length,
    clean: rows.filter(isClean).length,
    all:   rows.length,
  }), [rows])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = rows.filter(r => {
      if (filter === 'todo'  && isClean(r)) return false
      if (filter === 'clean' && !isClean(r)) return false
      if (filter === 'late'  && !r.pending.some(p => p.late)) return false
      if (!q) return true
      return [r.clientName, r.siteName, r.contractNumber].some(s => String(s || '').toLowerCase().includes(q))
    })
    const key = {
      client:  r => `${r.clientName} ${r.siteName}`.toLowerCase(),
      end:     r => r.endDate || '',
      last:    r => r.last?.date || '',
      pending: r => r.pending.length,
      next:    r => valueOf(r).date || '',
    }[sort.key]
    return [...list].sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sort.dir)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filter, search, sort, edits])

  // Propositions applicables d'un coup : lignes affichées, à corriger, avec une date.
  const bulkRows = shown.filter(r => !isClean(r) && !r.proposal.locked && (r.proposal.date || r.proposal.attente))

  async function applyAll() {
    if (!bulkRows.length) return
    if (!window.confirm(`Appliquer la proposition sur ${bulkRows.length} contrat(s) ?\n\nPour chacun, toutes les visites prévues sont remplacées par UNE seule (date et type proposés, ou ceux que vous avez modifiés). Les visites supprimées restent consultables dans le journal des suppressions.`)) return
    setBulk({ done: 0, total: bulkRows.length })
    let ok = 0
    for (const r of bulkRows) {
      if (await apply(r, { attente: !edits[r.contractId] && r.proposal.attente, silent: true })) ok++
      setBulk(b => ({ ...b, done: b.done + 1 }))
    }
    setBulk(null)
    toast.success(`${ok} / ${bulkRows.length} contrat(s) remis à une seule visite.`)
  }

  function SortTh({ k, children, className }) {
    const on = sort.key === k
    return (
      <th className={`pr-th-sort${on ? ' pr-th-sort--on' : ''}${className ? ` ${className}` : ''}`}
        onClick={() => setSort(s => ({ key: k, dir: s.key === k ? -s.dir : 1 }))}>
        {children} <ArrowUpDown size={11} />
      </th>
    )
  }

  return (
    <div className="page-content page-content--table-scroll">
      <div className="page-header">
        <div>
          <h1 className="page-title">Analyse du planning</h1>
          <p className="page-subtitle">
            Une seule visite prévue par contrat. Corrigez la date ou le type puis enregistrez :
            les visites prévues du site sont remplacées par celle-ci.
          </p>
        </div>
        <button className="btn btn--primary" disabled={!bulkRows.length || !!bulk} onClick={applyAll}
          title="Applique la proposition (ou votre saisie) sur les lignes affichées à corriger">
          {bulk ? <span className="spinner spinner--sm" /> : <Wand2 size={14} />}
          {bulk ? `${bulk.done} / ${bulk.total}…` : `Appliquer les propositions (${bulkRows.length})`}
        </button>
      </div>

      <div className="table-toolbar">
        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input className="search-input" placeholder="Client, site ou n° de contrat…"
            value={search} onChange={e => setSearch(e.target.value)} />
          {search && <button className="search-clear" onClick={() => setSearch('')}><X size={13} /></button>}
        </div>
        <div className="ct-view-toggle">
          {[
            ['todo',  `À corriger (${counts.todo})`],
            ['late',  `Avec retard (${counts.late})`],
            ['clean', `OK (${counts.clean})`],
            ['all',   `Tous (${counts.all})`],
          ].map(([id, label]) => (
            <button key={id} type="button" className={`ct-view-btn${filter === id ? ' ct-view-btn--active' : ''}`}
              onClick={() => setFilter(id)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        {error && <div className="table-error"><AlertTriangle size={15} /> {error}</div>}
        {loading ? (
          <div className="table-loading"><span className="spinner" /></div>
        ) : !shown.length ? (
          <div className="table-empty">Aucun contrat dans cette vue.</div>
        ) : (
          <table className="table pr-table">
            <thead>
              <tr>
                <SortTh k="client">Client / site</SortTh>
                <SortTh k="end">Contrat</SortTh>
                <SortTh k="last">Dernier contrôle</SortTh>
                <SortTh k="pending">Prévues aujourd'hui</SortTh>
                <SortTh k="next" className="pr-col-next">Prochain contrôle</SortTh>
                <th>Pourquoi cette date</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map(r => {
                const v      = valueOf(r)
                const clean  = isClean(r)
                const isOpen = open[r.contractId] ?? false
                const kept   = r.pending.find(p => String(p.id) === String(r.proposal.keepId))
                const dirty  = !!edits[r.contractId]
                const late   = v.date && v.date < todayDay
                const minDay = r.last ? addDay(toDay(r.last.date)) : undefined
                return (
                  <tr key={r.contractId} className={clean ? 'pr-row--clean' : ''}>
                    <td>
                      <Link to={`/clients/${r.clientId}?tab=controles`} target="_blank" className="pr-client">
                        {r.clientName} <ExternalLink size={11} />
                      </Link>
                      <div className="pr-sub">{r.siteName}</div>
                    </td>
                    <td>
                      <Link to={`/contrats/${r.contractId}`} target="_blank" className="pr-contract">
                        {r.contractNumber || 'Contrat'}
                      </Link>
                      <div className="pr-sub">
                        {r.startDate ? `${fmt(r.startDate)} → ${fmt(r.endDate)}` : 'Dates non renseignées'}
                      </div>
                      <div className="pr-sub">{r.autoRenew ? 'Renouvelé auto' : 'Sans renouvellement'}</div>
                    </td>
                    <td>
                      {r.last ? (
                        <>
                          <div>{fmt(r.last.date)}</div>
                          <span className={`pr-type pr-type--${r.last.type}`}>{TYPE_LABEL[r.last.type]}</span>
                        </>
                      ) : <span className="pr-sub">Aucun</span>}
                    </td>
                    <td>
                      <button type="button" className={`pr-count${r.pending.length > 1 ? ' pr-count--warn' : ''}`}
                        onClick={() => setOpen(o => ({ ...o, [r.contractId]: !isOpen }))}>
                        {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        {r.pending.length} visite{r.pending.length > 1 ? 's' : ''}
                        {r.pending.some(p => p.late) && <AlertTriangle size={12} />}
                      </button>
                      {isOpen && (
                        <ul className="pr-pending">
                          {r.pending.map(p => (
                            <li key={p.id} className={String(p.id) === String(r.proposal.keepId) ? 'pr-pending--kept' : ''}
                              title={p.origin.text}>
                              <Link to={`/interventions/${p.id}`} target="_blank">
                                {p.enAttente ? 'En attente' : fmt(p.date)}
                              </Link>
                              {' '}<span className={`pr-type pr-type--${p.type}`}>{TYPE_LABEL[p.type]}</span>
                              {p.late && <span className="pr-late">retard</span>}
                              <span className="pr-origin">{ORIGIN_LABEL[p.origin.kind] || p.origin.kind}</span>
                              {p.technicienName && <span className="pr-sub"> · {p.technicienName}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="pr-col-next">
                      {r.proposal.locked ? (
                        <span className="pr-sub"><Lock size={12} /> Visite en cours</span>
                      ) : (
                        <div className="pr-next">
                          <input type="date" className="form-input form-input--plain pr-date" value={v.date}
                            min={minDay} onChange={e => setEdit(r, { date: e.target.value })} />
                          <select className="form-input form-input--plain pr-select" value={v.type}
                            onChange={e => setEdit(r, { type: e.target.value })}>
                            {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                          </select>
                          {late && <span className="pr-late">en retard</span>}
                          {!dirty && r.proposal.attente && <span className="pr-origin">en attente</span>}
                        </div>
                      )}
                    </td>
                    <td className="pr-reason">
                      {clean && <div className="pr-ok"><CheckCircle2 size={12} /> Une seule visite, conforme</div>}
                      <div>{dirty ? 'Saisie manuelle (pas encore enregistrée)' : r.proposal.reason}</div>
                      {kept && !dirty && (
                        <div className="pr-sub">Origine de la visite gardée : {kept.origin.text}</div>
                      )}
                    </td>
                    <td className="pr-actions">
                      {!r.proposal.locked && (
                        <>
                          <button type="button" className="btn btn--primary btn--sm" disabled={busy[r.contractId] || !!bulk}
                            onClick={() => apply(r)} title="Remplace toutes les visites prévues du site par celle-ci">
                            {busy[r.contractId] ? <span className="spinner spinner--sm" /> : <Save size={13} />}
                            Enregistrer
                          </button>
                          <button type="button" className="btn btn--ghost btn--sm" disabled={busy[r.contractId] || !!bulk}
                            onClick={() => {
                              if (window.confirm(`${r.clientName} — retirer les visites prévues et mettre le prochain contrôle en attente de RDV ?`)) apply(r, { attente: true })
                            }} title="Retire les visites prévues : un seul contrôle, en attente de RDV">
                            <PauseCircle size={13} /> En attente
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
