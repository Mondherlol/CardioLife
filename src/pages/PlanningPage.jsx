import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin   from '@fullcalendar/daygrid'
import timeGridPlugin  from '@fullcalendar/timegrid'
import interactionPlugin from '@fullcalendar/interaction'
import listPlugin      from '@fullcalendar/list'
import frLocale        from '@fullcalendar/core/locales/fr'
import { Plus, Wrench, Zap, CalendarClock, X, GraduationCap, Hammer, Printer, PauseCircle } from 'lucide-react'
import { toast } from 'react-toastify'
import { getAppointments, updateAppointment } from '../api/appointments'
import { getFormations, updateFormation, getFormationsAttente, getFormation } from '../api/formations'
import { getInterventions, updateIntervention } from '../api/interventions'
import { getInstallations } from '../api/installations'
import { getUsers } from '../api/users'
import EventModal from '../components/EventModal'
import FormationModal from '../components/FormationModal'
import ControlCreateModal from '../components/ControlCreateModal'
import ScheduleControlModal from '../components/ScheduleControlModal'
import InstallationPlanModal from '../components/InstallationPlanModal'
import { isToSchedule } from '../lib/scheduledControls'
import {
  FRESH_MS, rangeKey, getRange, setRange, markAllStale, clearRanges, side, loadView, saveView,
} from '../lib/planningCache'
import { AttenteListModal } from '../components/ControlAdminModals'
import AppointmentViewModal from '../components/AppointmentViewModal'
import { useAuth } from '../context/AuthContext'
import {
  TYPE_OPTS, TYPE_MAP, formatTime, localDateStr,
  DEDICATED_TYPES, controlTypeToPlanning, controlEventTitle,
  placeTitle, eventTooltip,
} from '../lib/appointmentConstants'

// Ré-export pour compatibilité (anciens imports depuis cette page).
export { TYPE_OPTS, STATUS_OPTS } from '../lib/appointmentConstants'

const CONTROL_LABELS = {
  semestriel:   'Contrôle semestriel',
  annuel:       'Contrôle annuel',
  hors_contrat: 'Contrôle hors contrat',
  intervention: 'Intervention',
  installation: 'Installation',
}

/** Délai lisible d'un coup d'œil : « dans 3 j », « dans 5 mois ». */
function relativeDays(date) {
  const target = new Date(date)
  const t = new Date(target.getFullYear(), target.getMonth(), target.getDate())
  const n = new Date(); n.setHours(0, 0, 0, 0)
  const days = Math.round((t - n) / 86400000)
  if (days <= 0)  return "auj."
  if (days === 1) return 'demain'
  if (days < 31)  return `${days} j`
  const months = Math.round(days / 30)
  return months < 12 ? `${months} mois` : `${Math.round(days / 365)} an${days >= 730 ? 's' : ''}`
}

/**
 * Tous les contrôles restant à faire, du plus proche au plus lointain.
 *
 * Le calendrier n'affiche qu'une période à la fois ; cette liste donne la suite
 * complète, sans horizon. Elle vit dans une modale pour ne pas encombrer la
 * colonne de gauche.
 */
function UpcomingControlsModal({ items, onClose, onOpen }) {
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal modal--md">
        <div className="modal-header">
          <h2 className="modal-title">
            <CalendarClock size={16} /> Prochains contrôles ({items.length})
          </h2>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">
          {items.length === 0 ? (
            <p className="plan-side-empty" style={{ padding: '24px 0', textAlign: 'center' }}>
              Aucun contrôle planifié.
            </p>
          ) : (
            <ul className="plan-next-list plan-next-list--modal">
              {items.map(iv => {
                const d = new Date(iv.scheduledDate)
                return (
                  <li key={iv._id} className="plan-next-item" onClick={() => onOpen(iv._id)}>
                    <span className="plan-next-date">
                      <span className="plan-next-day">
                        {d.toLocaleDateString('fr-FR', { day: '2-digit' })}
                      </span>
                      <span className="plan-next-month">
                        {d.toLocaleDateString('fr-FR', { month: 'short' })}
                      </span>
                      <span className="plan-next-year">{d.getFullYear()}</span>
                    </span>
                    <span className="plan-next-main">
                      <span className="plan-next-title">{iv.clientName || 'Client'}</span>
                      <span className="plan-next-sub">
                        {CONTROL_LABELS[iv.controlType] || 'Contrôle'}
                        {iv.siteName ? ` · ${iv.siteName}` : ''}
                      </span>
                    </span>
                    <span className="plan-next-in">{relativeDays(iv.scheduledDate)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn btn--primary" onClick={onClose}>Fermer</button>
        </div>
      </div>
    </div>
  )
}

/* ── Helpers événements ─────────────────────────────────────── */

function toFCEvent(a) {
  const tc = TYPE_MAP[a.type] || TYPE_MAP.autre
  return {
    id:              a._id,
    title:           placeTitle(a.clientName) || a.title,
    start:           a.start,
    end:             a.end || undefined,
    allDay:          a.allDay,
    backgroundColor: tc.color,
    borderColor:     tc.color,
    textColor:       '#fff',
    extendedProps:   {
      kind: 'appointment', type: a.type, status: a.status,
      place: { client: a.clientName || a.title },
      tooltip: eventTooltip(a.type, a.title),
      description: a.description, _raw: a,
    },
  }
}

// Un contrôle (intervention, collection séparée) en lecture seule. Son type de
// planning distingue semestriel, annuel et hors contrat.
// Un contrôle à venir se déplace au glisser-déposer (date réelle) ; sa durée,
// elle, n'a pas de sens dans le planning.
function toInterventionEvent(iv, canMove, withFormation = false) {
  const type  = controlTypeToPlanning(iv.controlType)
  const color = TYPE_MAP[type].color
  const start = new Date(iv.scheduledDate)
  const toSchedule = isToSchedule(iv)
  return {
    id:              `intv-${iv._id}`,
    title:           controlEventTitle(iv),
    start,
    end:             new Date(start.getTime() + 60 * 60000),
    // Échéance théorique : fond clair, texte et pointillé de la couleur du type.
    backgroundColor: toSchedule ? '#fff' : color,
    borderColor:     color,
    textColor:       toSchedule ? color : '#fff',
    startEditable:   canMove && iv.status !== 'termine',
    durationEditable: false,
    extendedProps:   {
      kind: 'intervention', type, status: iv.status, toSchedule, _intv: iv,
      place:   { client: iv.clientName, site: iv.siteName || iv.site?.name },
      withFormation,
      tooltip: eventTooltip(type, iv.objet) + (withFormation ? ' + Formation des agents' : ''),
    },
  }
}

/* Une pose « à installer » qui n'a pas (ou plus) de visite d'installation :
   ancienne pose planifiée avant les visites, ou appareil non posé lors du
   passage. Les poses programmées, elles, arrivent avec les visites. */
const orphanPose = i => i.scheduledDate && (!i.visit || i.visit.status === 'termine')

// Une pose d'installation « à installer » en lecture seule.
function toInstallationEvent(inst) {
  const color = TYPE_MAP.installation.color
  const start = new Date(inst.scheduledDate)
  return {
    id:              `inst-${inst._id}`,
    title:           placeTitle(inst.clientName, inst.site?.name) || 'Installation',
    start,
    end:             new Date(start.getTime() + 60 * 60000),
    backgroundColor: color,
    borderColor:     color,
    textColor:       '#fff',
    editable:        false,
    extendedProps:   {
      kind: 'installation', type: 'installation', status: inst.status, _inst: inst,
      place:   { client: inst.clientName, site: inst.site?.name },
      tooltip: eventTooltip('installation', [inst.deviceType, inst.serialNumber].filter(Boolean).join(' · ')),
    },
  }
}

// Une formation (collection Formation, source de vérité) — éditable dans le planning.
function toFormationEvent(f) {
  const color = TYPE_MAP.formation.color
  const start = new Date(f.date)
  const end   = f.end ? new Date(f.end) : new Date(start.getTime() + 60 * 60000)
  return {
    id:              f._id,
    title:           placeTitle(f.clientName, f.site?.name || f.siteName) || f.title,
    start,
    end,
    backgroundColor: color,
    borderColor:     color,
    textColor:       '#fff',
    editable:        true,
    extendedProps:   {
      kind: 'formation', type: 'formation', status: f.status, _raw: f,
      place:   { client: f.clientName || f.title, site: f.site?.name || f.siteName },
      tooltip: eventTooltip('formation', f.title),
    },
  }
}

function todayRange() {
  const now   = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).toISOString()
  const end   = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).toISOString()
  return { start, end }
}

/* ── Main page ──────────────────────────────────────────────── */

export default function PlanningPage() {
  const navigate = useNavigate()
  const calendarRef = useRef(null)
  const calWrapRef = useRef(null)

  /* Popover « +N » d'un jour chargé : FullCalendar le pose sous la case du
     jour, sans regarder la place qui reste. Sur une case basse (ou une
     tablette), il dépassait sous le bas de l'écran : les dernières visites
     restaient coupées, impossibles à atteindre au doigt même liste défilée
     à fond. On le remonte dans la zone visible, et s'il est encore trop
     haut, sa liste se raccourcit (elle défile). */
  useEffect(() => {
    const wrap = calWrapRef.current
    if (!wrap) return undefined
    const fit = pop => {
      const wr = wrap.getBoundingClientRect()
      const lo = Math.max(wr.top, 0) + 8
      const hi = Math.min(wr.bottom, window.innerHeight) - 8
      pop.style.maxHeight = ''
      let r = pop.getBoundingClientRect()
      if (r.bottom <= hi) return
      const shift = Math.min(r.bottom - hi, r.top - lo)
      if (shift > 0) {
        pop.style.top = `${parseFloat(pop.style.top || '0') - shift}px`
        r = pop.getBoundingClientRect()
      }
      if (r.bottom > hi) pop.style.maxHeight = `${Math.max(160, hi - r.top)}px`
    }
    const mo = new MutationObserver(muts => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue
          const pop = n.classList.contains('fc-popover') ? n : n.querySelector('.fc-popover')
          if (pop) requestAnimationFrame(() => fit(pop))
        }
      }
    })
    mo.observe(wrap, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [])
  const [modal,       setModal]       = useState(null)
  // Les formations ont leur fiche dédiée (agents, attestations, documents) :
  // elles ne passent pas par la modal de rendez-vous.
  const [fmnModal,    setFmnModal]    = useState(null)
  // Un contrôle se crée avec la même fiche que depuis la page Contrôles.
  const [ctrlModal,   setCtrlModal]   = useState(null)
  // Caler un contrôle déjà prévu par le contrat (date réelle, technicien).
  const [schedModal,  setSchedModal]  = useState(null)
  // Programmer une installation (pose de DAE réservés).
  const [instModal,   setInstModal]   = useState(null)
  /* Contrôles en attente de RDV : hors calendrier, listés à part. `?attente=1`
     (alerte du tableau de bord) ouvre directement la liste. */
  const [params, setParams] = useSearchParams()
  const [attenteOpen,  setAttenteOpen]  = useState(Boolean(params.get('attente')))
  const [attenteCount, setAttenteCount] = useState(side.attenteCount)
  /* Formations reportées « date à définir » : même liste, onglet à part.
     `?attente=formations` (alerte du tableau de bord) ouvre cet onglet. */
  const [fmnAttenteCount, setFmnAttenteCount] = useState(side.fmnAttenteCount || 0)
  const fetchFmnAttente = useCallback(() => {
    getFormationsAttente()
      .then(list => {
        side.fmnAttenteCount = Array.isArray(list) ? list.length : 0
        setFmnAttenteCount(side.fmnAttenteCount)
      })
      .catch(() => {})
  }, [])
  useEffect(() => { fetchFmnAttente() }, [fetchFmnAttente])
  const [attenteKey,   setAttenteKey]   = useState(0)
  const [viewing,     setViewing]     = useState(null)   // RDV consulté sans droit d'édition
  // Dernières valeurs connues d'abord : le retour sur la page est immédiat.
  const [todayEvents, setTodayEvents] = useState(side.today || [])
  const [upcoming,     setUpcoming]     = useState(side.upcoming || [])   // contrôles à venir, tous horizons
  const [upcomingOpen, setUpcomingOpen] = useState(false)
  // Vue, date et filtre retrouvés au retour d'une fiche.
  const [initialView] = useState(() => loadView())
  const [typeFilter,  setTypeFilter]  = useState(initialView.typeFilter || null)
  useEffect(() => { saveView({ typeFilter }) }, [typeFilter])
  // Revenir sur la page : tout ce qui est en mémoire sera revérifié.
  useState(() => { markAllStale(); return null })
  const [users,       setUsers]       = useState([])

  /* Le technicien lit le planning, il ne l'écrit pas : le serveur refuse ses
     écritures, l'interface ne les propose donc pas. */
  const { user } = useAuth()
  const readOnlyPlanning = user?.role === 'technicien'

  useEffect(() => {
    getUsers().then(data => setUsers(Array.isArray(data) ? data : [])).catch(() => {})
  }, [])

  const fetchToday = useCallback(() => {
    const { start, end } = todayRange()
    Promise.all([
      getAppointments({ start, end }).catch(() => []),
      getInterventions({ from: start, to: end, light: '1' }).catch(() => []),
      getInstallations({ status: 'a_installer', from: start, to: end }).catch(() => ({ data: [] })),
      getFormations({ from: start, to: end }).catch(() => []),
    ]).then(([appts, intvs, instRes, fmns]) => {
      const insts = Array.isArray(instRes) ? instRes : (instRes?.data || [])
      const items = [
        ...(Array.isArray(appts) ? appts : []).map(a => ({
          ...a, _kind: 'appointment', _raw: a, title: placeTitle(a.clientName) || a.title,
        })),
        ...(Array.isArray(intvs) ? intvs : []).filter(i => i.scheduledDate).map(i => ({
          _id: i._id, _kind: 'intervention',
          title: controlEventTitle(i),
          start: i.scheduledDate, type: controlTypeToPlanning(i.controlType),
          clientName: i.clientName, status: i.status,
        })),
        ...insts.filter(orphanPose).map(i => ({
          _id: i._id, _kind: 'installation',
          title: placeTitle(i.clientName, i.site?.name) || 'Installation',
          start: i.scheduledDate, type: 'installation',
          clientName: i.clientName, status: i.status,
        })),
        ...(Array.isArray(fmns) ? fmns : []).map(f => ({
          _id: f._id, _kind: 'formation',
          title: placeTitle(f.clientName, f.site?.name || f.siteName) || f.title,
          start: f.date, end: f.end, type: 'formation',
          clientName: f.clientName, status: f.status, _raw: f,
        })),
      ].sort((a, b) => new Date(a.start) - new Date(b.start))
      side.today = items
      setTodayEvents(items)
    }).catch(() => {})
  }, [])

  useEffect(() => { fetchToday() }, [fetchToday])

  /* Tous les contrôles encore à faire, sans horizon : le calendrier montre un
     mois à la fois, cette liste donne la suite — y compris les échéances les
     plus lointaines — dans l'ordre où elles tomberont. */
  const fetchUpcoming = useCallback(() => {
    getInterventions({ light: '1' })
      .then(data => {
        const now = new Date(); now.setHours(0, 0, 0, 0)
        const list = Array.isArray(data) ? data : []
        side.attenteCount = list.filter(i => i.enAttente && i.status !== 'termine').length
        side.upcoming = list
          .filter(i => i.status !== 'termine' && i.scheduledDate && !i.enAttente
            && new Date(i.scheduledDate) >= now)
          .sort((a, b) => new Date(a.scheduledDate) - new Date(b.scheduledDate))
        setAttenteCount(side.attenteCount)
        setUpcoming(side.upcoming)
      })
      .catch(() => {})
  }, [])

  useEffect(() => { fetchUpcoming() }, [fetchUpcoming])

  /* Après une modification faite ici : les périodes en mémoire ne disent plus
     vrai, on repart du serveur. */
  function refetch() {
    clearRanges()
    calendarRef.current?.getApi().refetchEvents()
    fetchToday()
  }

  /* Tout ce qu'affiche une période, toutes sources confondues : le filtre par
     type s'applique ensuite, sans requête — changer de filtre est immédiat. */
  function fetchRange(info) {
    return Promise.all([
      getAppointments({ start: info.startStr, end: info.endStr }).catch(() => []),
      getInterventions({ from: info.startStr, to: info.endStr, light: '1' }).catch(() => []),
      getInstallations({ status: 'a_installer', from: info.startStr, to: info.endStr }).catch(() => ({ data: [] })),
      getFormations({ from: info.startStr, to: info.endStr }).catch(() => []),
    ]).then(([appts, intvs, instRes, fmns]) => ({
      appts: Array.isArray(appts) ? appts : [],
      intvs: Array.isArray(intvs) ? intvs : [],
      insts: Array.isArray(instRes) ? instRes : (instRes?.data || []),
      fmns:  Array.isArray(fmns) ? fmns : [],
    }))
  }

  const buildEvents = useCallback(({ appts, intvs, insts, fmns }) => {
    const want = t => !typeFilter || t === typeFilter
    /* Une visite et sa formation le même jour : un seul événement « + Formation »
       plutôt que deux pavés côte à côte. La formation reprise ailleurs (autre
       jour, reportée) garde le sien. */
    const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()
    const fById   = new Map(fmns.map(f => [String(f._id), f]))
    const merged  = new Set()
    const withFormationOf = i => {
      const f = i.formation?.formation && fById.get(String(i.formation.formation))
      if (!f || f.status === 'annule' || !sameDay(f.date, i.scheduledDate)) return false
      merged.add(String(f._id))
      return true
    }
    const intvEvents = intvs
      .filter(i => i.scheduledDate && (want(controlTypeToPlanning(i.controlType)) || (typeFilter === 'formation' && i.formation?.formation)))
      .map(i => toInterventionEvent(i, !readOnlyPlanning, withFormationOf(i)))
      // Filtre « Formation » : seules les visites qui en portent une restent.
      .filter(e => typeFilter !== 'formation' || e.extendedProps.withFormation)
    return [
      ...appts.filter(a => !typeFilter || (!DEDICATED_TYPES.includes(typeFilter) && a.type === typeFilter)).map(toFCEvent),
      ...intvEvents,
      ...(want('installation') ? insts.filter(orphanPose).map(toInstallationEvent) : []),
      ...(want('formation') ? fmns.filter(f => !merged.has(String(f._id))).map(toFormationEvent) : []),
    ]
  }, [typeFilter, readOnlyPlanning])

  /* Période déjà vue : affichée tout de suite depuis la mémoire, puis
     revérifiée en arrière-plan. Le calendrier n'est redessiné que si le serveur
     dit autre chose. */
  const loadEvents = useCallback((info, success, fail) => {
    const key = rangeKey(info)
    const hit = getRange(key)
    if (hit) success(buildEvents(hit.data))
    if (hit && Date.now() - hit.at < FRESH_MS) return

    fetchRange(info)
      .then(data => {
        const changed = setRange(key, data)
        if (!hit) success(buildEvents(data))
        else if (changed) calendarRef.current?.getApi().refetchEvents()
      })
      .catch(err => { if (!hit) fail(err) })
  }, [buildEvents])

  function handleSelect(info) {
    // Le technicien ne compose pas le planning : sélectionner un créneau ne
    // doit rien ouvrir.
    if (readOnlyPlanning) { info.view.calendar.unselect(); return }
    setModal({ mode: 'create', slot: info })
    info.view.calendar.unselect()
  }

  function handleEventClick(info) {
    const ep = info.event.extendedProps
    // Un contrôle reste ouvrable : c'est le travail du technicien.
    if (ep.kind === 'intervention')  { navigate(`/interventions/${ep._intv._id}`); return }
    if (ep.kind === 'installation')  { navigate(`/devices/${ep._inst._id}`); return }
    if (readOnlyPlanning) { setViewing(ep._raw); return }
    if (ep.kind === 'formation')     { setFmnModal({ mode: 'edit', formation: ep._raw }); return }
    setModal({ mode: 'edit', entityKind: 'appointment', entity: ep._raw })
  }

  async function handleEventDrop(info) {
    const ep = info.event.extendedProps
    const id = ep._raw?._id || info.event.id
    try {
      if (ep.kind === 'intervention') {
        // Déplacer un contrôle, c'est lui donner sa date réelle.
        await updateIntervention(ep._intv._id, { scheduledDate: info.event.start.toISOString() })
        const what = ep._intv.controlType === 'installation' ? 'Installation déplacée'
          : ep._intv.controlType === 'intervention' ? 'Intervention déplacée' : 'Contrôle déplacé'
        toast.success(`${what} au ${info.event.start.toLocaleDateString('fr-FR')}.`)
        refetch()
        fetchUpcoming()
        return
      }
      if (ep.kind === 'formation') {
        await updateFormation(id, { date: info.event.startStr, end: info.event.endStr || undefined })
      } else {
        await updateAppointment(id, {
          start:  info.event.startStr,
          end:    info.event.endStr || undefined,
          allDay: info.event.allDay,
        })
      }
      fetchToday()
    } catch {
      info.revert()
      toast.error('Impossible de déplacer l\'événement.')
    }
  }

  async function handleEventResize(info) {
    const ep = info.event.extendedProps
    const id = ep._raw?._id || info.event.id
    try {
      if (ep.kind === 'formation') {
        await updateFormation(id, { date: info.event.startStr, end: info.event.endStr })
      } else {
        await updateAppointment(id, { start: info.event.startStr, end: info.event.endStr })
      }
    } catch {
      info.revert()
      toast.error('Impossible de redimensionner.')
    }
  }

  function handleTodayClick(e) {
    if (e._kind === 'intervention') { navigate(`/interventions/${e._id}`); return }
    if (e._kind === 'installation') { navigate(`/devices/${e._id}`); return }
    if (readOnlyPlanning) { setViewing(e._raw); return }
    if (e._kind === 'formation')    { setFmnModal({ mode: 'edit', formation: e._raw }); return }
    setModal({ mode: 'edit', entityKind: 'appointment', entity: e._raw })
  }

  return (
    <div className="plan-page">

      {/* ── Left sidebar ─────────────────────────── */}
      <aside className="plan-side">

        {!readOnlyPlanning && (
          <div className="plan-side-section">
            <button className="btn btn--primary plan-add-btn" style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => setModal({ mode: 'create', slot: null })}>
              <Plus size={14} /> Nouveau RDV
            </button>
            {/* Une formation se programme aussi souvent qu'un rendez-vous :
                elle mérite son entrée directe. */}
            <button className="btn btn--ghost plan-add-btn" style={{ width: '100%', justifyContent: 'center', marginTop: 6 }}
              onClick={() => setFmnModal({ mode: 'create', slot: null })}>
              <GraduationCap size={14} /> Nouvelle formation
            </button>
            <button className="btn btn--ghost plan-add-btn" style={{ width: '100%', justifyContent: 'center', marginTop: 6 }}
              onClick={() => setSchedModal({ date: null })}>
              <Wrench size={14} /> Programmer un contrôle
            </button>
            <button className="btn btn--ghost plan-add-btn" style={{ width: '100%', justifyContent: 'center', marginTop: 6 }}
              onClick={() => setCtrlModal({ date: null, kind: 'intervention' })}>
              <Hammer size={14} /> Nouvelle intervention
            </button>
            <button className="btn btn--ghost plan-add-btn" style={{ width: '100%', justifyContent: 'center', marginTop: 6 }}
              onClick={() => setInstModal({ date: null })}>
              <Zap size={14} /> Programmer une installation
            </button>
            {/* La semaine affichée dans le calendrier (ou la semaine en cours). */}
            <button className="btn btn--ghost plan-add-btn" style={{ width: '100%', justifyContent: 'center', marginTop: 6 }}
              onClick={() => {
                const d = calendarRef.current?.getApi().getDate() || new Date()
                window.open(`/interventions/bons?semaine=${localDateStr(d)}`, '_blank')
              }}>
              <Printer size={14} /> Bons de la semaine
            </button>
          </div>
        )}

        <div className="plan-side-section">
          <h3 className="plan-side-title">Aujourd'hui</h3>
          {todayEvents.length === 0 ? (
            <p className="plan-side-empty">Aucun rendez-vous</p>
          ) : (
            <ul className="plan-today-list">
              {todayEvents.map(e => (
                <li key={`${e._kind}-${e._id}`} className="plan-today-item"
                  onClick={() => handleTodayClick(e)}>
                  <span className="plan-today-dot"
                    style={{ background: TYPE_MAP[e.type]?.color || '#6b7280' }} />
                  <div>
                    <div className="plan-today-title">
                      {e._kind === 'intervention' && <Wrench size={11} style={{ verticalAlign: -1, marginRight: 4 }} />}
                      {e._kind === 'installation' && <Zap size={11} style={{ verticalAlign: -1, marginRight: 4 }} />}
                      {e.title}
                    </div>
                    {!e.allDay && (
                      <div className="plan-today-time">
                        {formatTime(e.start)}{e.end ? ` → ${formatTime(e.end)}` : ''}
                      </div>
                    )}
                    {e.clientName && <div className="plan-today-time">{e.clientName}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* La liste complète encombrait la colonne : elle passe derrière un
            bouton qui l'ouvre en modale. */}
        <div className="plan-side-section">
          <button type="button" className="btn btn--ghost plan-ctrl-btn"
            onClick={() => setUpcomingOpen(true)}>
            <CalendarClock size={14} /> Prochains contrôles
            <span className="plan-ctrl-count">{upcoming.length}</span>
          </button>
          {/* Contrôles dus que le client n'a pas encore voulu caler. */}
          <button type="button" className="btn btn--ghost plan-ctrl-btn" style={{ marginTop: 6 }}
            onClick={() => setAttenteOpen(true)}>
            <PauseCircle size={14} /> En attente de planification
            <span className={`plan-ctrl-count${attenteCount + fmnAttenteCount ? ' plan-ctrl-count--wait' : ''}`}>{attenteCount + fmnAttenteCount}</span>
          </button>
        </div>

        <div className="plan-side-section">
          <h3 className="plan-side-title">Filtrer par type</h3>
          <div className="plan-type-list">
            <button
              className={`plan-type-btn${typeFilter === null ? ' plan-type-btn--all' : ''}`}
              onClick={() => setTypeFilter(null)}>
              Tous les types
            </button>
            {TYPE_OPTS.map(t => (
              <button key={t.value}
                className={`plan-type-btn${typeFilter === t.value ? ' plan-type-btn--active' : ''}`}
                style={typeFilter === t.value
                  ? { background: t.color + '20', borderColor: t.color, color: t.color }
                  : {}}
                onClick={() => setTypeFilter(prev => prev === t.value ? null : t.value)}>
                <span className="plan-type-dot" style={{ background: t.color }} />
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="plan-side-section">
          <h3 className="plan-side-title">Légende</h3>
          <div className="plan-status-list">
            {/* Contrôle du contrat pas encore calé : à glisser sur sa vraie date. */}
            <div className="plan-status-item" title="Contrôle du contrat sans technicien assigné — glissez-le sur le bon jour, ou programmez-le">
              <span className="plan-status-dot plan-status-dot--dashed" />
              Sans technicien
            </div>
          </div>
        </div>

      </aside>

      {/* ── Calendar ─────────────────────────────── */}
      <div className="plan-cal-wrap" ref={calWrapRef}>
        <FullCalendar
          ref={calendarRef}
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin, listPlugin]}
          locale={frLocale}
          initialView={initialView.view || 'dayGridMonth'}
          initialDate={initialView.date || undefined}
          // Vue et date retenues : le retour d'une fiche revient ici même.
          datesSet={info => saveView({
            view: info.view.type,
            date: info.view.calendar.getDate().toISOString(),
          })}
          headerToolbar={{
            left:   'prev,next today',
            center: 'title',
            right:  'dayGridMonth,timeGridWeek,timeGridDay,listWeek',
          }}
          buttonText={{
            today: "Auj.",
            month: 'Mois',
            week:  'Sem.',
            day:   'Jour',
            list:  'Liste',
          }}
          editable={!readOnlyPlanning}
          selectable={!readOnlyPlanning}
          selectMirror
          // Vue mois : seulement les jours du mois affiché (ni grisés du mois
          // précédent / suivant, ni 6e semaine de remplissage).
          showNonCurrentDates={false}
          fixedWeekCount={false}
          /* Toutes les semaines de la même hauteur : la grille se partage la
             place, et chaque jour montre ce qui tient dans sa case (« +N en
             plus » pour le reste). Un nombre fixe d'événements étirait la
             semaine chargée au détriment des autres. */
          dayMaxEvents
          expandRows
          eventDisplay="block"
          displayEventTime={false}
          nowIndicator
          events={loadEvents}
          select={handleSelect}
          eventClick={handleEventClick}
          eventDrop={handleEventDrop}
          eventResize={handleEventResize}
          height="100%"
          eventClassNames={info => {
            const status = info.event.extendedProps.status
            const cls = []
            if (status === 'fait' || status === 'termine') cls.push('fc-event--fait')
            if (status === 'annule') cls.push('fc-event--annule')
            if (info.event.extendedProps.toSchedule) cls.push('fc-event--a-programmer')
            if (info.event.extendedProps.withFormation) cls.push('fc-event--with-formation')
            return cls
          }}
          eventContent={info => {
            /* Le client, puis le site : la couleur dit déjà de quoi il s'agit
               (contrôle, intervention, formation…), l'infobulle le précise. */
            const { place = {} } = info.event.extendedProps
            const client = place.client || info.event.title
            const site   = place.site && place.site.toLowerCase() !== String(client).toLowerCase() ? place.site : ''
            return (
              <div className="plan-event-inner">
                <span className="plan-event-title">
                  {info.event.extendedProps.withFormation && (
                    <span className="plan-event-fbadge" title="Contrôle + formation des agents">
                      <GraduationCap size={10} /> +F
                    </span>
                  )}
                  {client}
                </span>
                {site && <span className="plan-event-client">{site}</span>}
              </div>
            )
          }}
          eventDidMount={info => {
            const tip = info.event.extendedProps.tooltip
            if (tip) info.el.title = `${tip}\n${info.event.title}`
          }}
        />
      </div>

      {/* ── Modal ────────────────────────────────── */}
      {modal && (
        <EventModal
          mode={modal.mode}
          entity={modal.entity}
          entityKind={modal.entityKind}
          slot={modal.slot}
          users={users}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); refetch() }}
          onDeleted={() => { setModal(null); refetch() }}
          onChanged={() => refetch()}
          // Le créneau retenu suit : choisir « Formation » dans la modal de RDV
          // ouvre la fiche formation sur la même case du calendrier.
          onSwitchToFormation={slot => { setModal(null); setFmnModal({ mode: 'create', slot }) }}
          onSwitchToControl={(slot, opts = {}) => {
            setModal(null)
            setCtrlModal({ date: slot?.startStr || null, kind: opts.kind, objet: opts.objet })
          }}
          onSwitchToScheduled={(slot, type, title) => {
            setModal(null)
            setSchedModal({ date: slot?.startStr || null, type, title })
          }}
          onSwitchToInstallation={(slot, client) => {
            setModal(null)
            setInstModal({ date: slot?.startStr || null, client })
          }}
        />
      )}

      {attenteOpen && (
        <AttenteListModal
          refreshKey={attenteKey}
          onClose={() => {
            setAttenteOpen(false)
            if (params.get('attente')) { params.delete('attente'); setParams(params, { replace: true }) }
          }}
          onOpen={id => navigate(`/interventions/${id}`)}
          onSchedule={readOnlyPlanning ? null : iv => setSchedModal({ date: null, control: iv })}
          initialTab={params.get('attente') === 'formations' ? 'formations' : 'controles'}
          onOpenFormation={f => {
            getFormation(f._id)
              .then(full => { setAttenteOpen(false); setFmnModal({ mode: 'edit', formation: full }) })
              .catch(err => toast.error(err.message))
          }}
          onFormationChanged={() => { fetchFmnAttente(); refetch() }}
        />
      )}

      {schedModal && (
        <ScheduleControlModal
          presetDate={schedModal.date}
          presetType={schedModal.type}
          presetControl={schedModal.control}
          presetTitle={schedModal.title}
          onClose={() => setSchedModal(null)}
          onDone={() => { setSchedModal(null); refetch(); fetchUpcoming(); setAttenteKey(k => k + 1) }}
          onHorsContrat={date => { setSchedModal(null); setCtrlModal({ date }) }}
        />
      )}

      {instModal && (
        <InstallationPlanModal
          clientId={instModal.client?.id}
          clientName={instModal.client?.name}
          presetDate={instModal.date}
          onClose={() => setInstModal(null)}
          onDone={() => { setInstModal(null); refetch(); fetchUpcoming() }}
        />
      )}

      {ctrlModal && (
        <ControlCreateModal
          kind={ctrlModal.kind}
          presetDate={ctrlModal.date}
          presetObjet={ctrlModal.objet}
          onClose={() => setCtrlModal(null)}
          onCreated={() => { setCtrlModal(null); refetch(); fetchUpcoming() }}
        />
      )}

      {fmnModal && (
        <FormationModal
          mode={fmnModal.mode}
          formation={fmnModal.formation}
          slot={fmnModal.slot}
          users={users}
          onClose={() => setFmnModal(null)}
          onSaved={() => { setFmnModal(null); refetch(); fetchFmnAttente() }}
          onDeleted={() => { setFmnModal(null); refetch(); fetchFmnAttente() }}
          onChanged={() => { refetch(); fetchFmnAttente() }}
        />
      )}

      {viewing && (
        <AppointmentViewModal appointment={viewing} onClose={() => setViewing(null)} />
      )}

      {upcomingOpen && (
        <UpcomingControlsModal
          items={upcoming}
          onClose={() => setUpcomingOpen(false)}
          onOpen={id => { setUpcomingOpen(false); navigate(`/interventions/${id}`) }}
        />
      )}
    </div>
  )
}
