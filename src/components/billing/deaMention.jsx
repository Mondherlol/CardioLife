import { useState, useEffect, useRef } from 'react'
import { HeartPulse, ChevronLeft, ChevronRight } from 'lucide-react'

/**
 * Mention « @ » du parc client, partagée par la désignation et la description
 * d'une ligne de devis / facture.
 *
 * « @ » ouvre le parc. Ce qui suit filtre les appareils (n° de série, modèle,
 * site), puis, l'appareil choisi, ses informations (« @sn », « @marque »,
 * « @controle »). L'appareil reste sélectionné : le « @ » suivant propose
 * d'emblée ses informations — « Autre DAE », ou Retour arrière sur un « @ »
 * vide, pour en changer. ↑ ↓, Entrée ou Tab, Échap pour garder le texte.
 */

/* Recherche sans accents ni casse : « defib » trouve « Défibrillateur ». */
export const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/* « @mot » juste avant le curseur : la mention en cours de frappe. */
function mentionAt(value, caret) {
  const before = value.slice(0, caret)
  const m = /(^|\s)@([^\s@]*)$/.exec(before)
  return m ? { start: before.length - m[2].length - 1, query: m[2] } : null
}

/** « Zoll AED Plus N° 234323 » — la référence d'un appareil dans une ligne. */
export function deaRef(d) {
  return [d.model, d.serialNumber && `N° ${d.serialNumber}`].filter(Boolean).join(' ')
}

/**
 * Fait défiler la liste (et elle seule) pour montrer `el`. scrollIntoView
 * déplaçait aussi la page : la liste, en position fixe, partait hors écran.
 */
export function revealInList(el) {
  const list = el?.closest('.bl-suggest')
  if (!list) return
  const r = el.getBoundingClientRect()
  const l = list.getBoundingClientRect()
  if (r.top < l.top + 4) list.scrollTop -= l.top + 4 - r.top
  else if (r.bottom > l.bottom - 4) list.scrollTop += r.bottom - (l.bottom - 4)
}

/**
 * Place la liste sous le champ, ou au-dessus quand la place manque en bas de
 * l'écran ; sa hauteur ne dépasse jamais la place disponible.
 */
export function dropStyle(rect, width) {
  const MAX = 340
  const below = window.innerHeight - rect.bottom - 12
  const above = rect.top - 12
  const up = below < Math.min(MAX, 240) && above > below
  return up
    ? { bottom: window.innerHeight - rect.top + 4, left: rect.left, width, maxHeight: Math.min(MAX, above) }
    : { top: rect.bottom + 4, left: rect.left, width, maxHeight: Math.min(MAX, below) }
}

const fmtDate = d => (d ? new Date(d).toLocaleDateString('fr-FR') : '')

/** Ce qu'on peut citer d'un appareil ; `keys` : les mots qui le retrouvent après « @ ». */
function deaFields(d) {
  return [
    { id: 'ref',      label: 'Modèle + N° de série',  value: deaRef(d),                  keys: 'ref reference tout dae complet' },
    { id: 'sn',       label: 'N° de série',           value: d.serialNumber,              keys: 'sn serie numero n°' },
    { id: 'model',    label: 'Modèle',                value: d.model,                     keys: 'modele model nom produit' },
    { id: 'brand',    label: 'Marque',                value: d.brand,                     keys: 'marque brand fabricant' },
    { id: 'site',     label: 'Site',                  value: d.siteName,                  keys: 'site lieu' },
    { id: 'location', label: 'Emplacement',           value: d.location,                  keys: 'emplacement localisation position' },
    { id: 'last',     label: 'Dernier contrôle',      value: fmtDate(d.lastControlDate),  keys: 'dernier controle date visite' },
    { id: 'next',     label: 'Prochain contrôle',     value: fmtDate(d.nextControlDate),  keys: 'prochain controle echeance date' },
    { id: 'install',  label: "Date d'installation",   value: fmtDate(d.installationDate), keys: 'installation pose mise service date' },
    { id: 'elec',     label: 'Péremption électrodes', value: fmtDate(d.electrodesExpiry), keys: 'electrodes peremption expiration date' },
    { id: 'batt',     label: 'Péremption batterie',   value: fmtDate(d.batteryExpiry),    keys: 'batterie peremption expiration date' },
  ].filter(f => f.value)
}

/**
 * État et clavier de la mention.
 *
 *  value / onCite - texte du champ, et son remplaçant une fois l'info citée
 *  parc           - appareils du client ({ model, serialNumber, siteName… })
 *  inputRef       - le champ, pour replacer le curseur
 *  forced         - le parc est ouvert sans « @ » (onglet du menu) : l'info se
 *                   cite alors au curseur
 *  onDone         - appelé une fois l'info citée (fermer la liste…)
 */
export function useDeaMention({ value, onCite, parc = [], inputRef, forced = false, onDone, selection }) {
  const [caret, setCaret]   = useState(0)
  /* Appareil désigné : propre au champ, ou partagé (`selection` = [id, setId])
     entre la désignation et la description d'une même ligne. */
  const [ownSel, setOwnSel] = useState(null)
  const selId    = selection ? selection[0] : ownSel
  const setSelId = selection ? selection[1] : setOwnSel
  const [active, setActive] = useState(0)

  const mention  = parc.length ? mentionAt(value, caret) : null
  const on       = parc.length > 0 && (Boolean(mention) || forced)
  const selected = parc.find(d => String(d._id) === String(selId)) || (parc.length === 1 ? parc[0] : null)
  const step     = on && selected ? 'fields' : 'deas'

  const q = fold(mention?.query || '')
  let items = []
  if (on && step === 'deas') {
    items = parc
      .filter(d => !q || [d.serialNumber, d.model, d.brand, d.siteName, d.location].some(v => fold(v).includes(q)))
      .slice(0, 12)
      .map(d => ({ kind: 'dea', d }))
  } else if (on) {
    items = deaFields(selected)
      .filter(f => !q || fold(`${f.label} ${f.keys} ${f.value}`).includes(q))
      .map(f => ({ kind: 'field', f }))
    if (parc.length > 1) items.push({ kind: 'back' })
  }

  // Le premier choix est en surbrillance : Entrée suffit.
  useEffect(() => { setActive(0) }, [on, step, mention?.query])

  /* Remplace « @… » (ou insère au curseur) par `text`, curseur juste après. */
  function replace(text, { keep = false, spaced = true } = {}) {
    const start  = mention ? mention.start : caret
    const before = value.slice(0, start)
    const after  = value.slice(caret)
    const sepBefore = spaced && before && !/\s$/.test(before) ? ' ' : ''
    const sepAfter  = !spaced || /^\s/.test(after) ? '' : ' '
    const next = `${before}${sepBefore}${text}${sepAfter}${after}`
    const pos  = (before + sepBefore + text + sepAfter).length
    onCite(next)
    if (!keep) onDone?.()
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  /* Appareil désigné : la mention repart à vide, sur ses informations. */
  function selectDea(d) {
    setSelId(d._id)
    if (mention) replace('@', { keep: true, spaced: false })
  }
  function back() {
    setSelId(null)
    if (mention?.query) replace('@', { keep: true, spaced: false })
  }

  function choose(i) {
    const it = items[i]
    if (!it) return
    if (it.kind === 'dea') selectDea(it.d)
    else if (it.kind === 'back') back()
    else replace(it.f.value)
  }

  /** Clavier ; renvoie `true` quand la touche a servi à la mention. */
  function onKeyDown(e) {
    if (!on) return false
    if (e.key === 'Backspace' && mention && !mention.query && step === 'fields' && parc.length > 1) {
      e.preventDefault(); back(); return true
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (items.length ? (i + 1) % items.length : 0)); return true }
    if (e.key === 'ArrowUp')   { e.preventDefault(); setActive(i => (i <= 0 ? items.length - 1 : i - 1)); return true }
    if ((e.key === 'Enter' || e.key === 'Tab') && items[active]) { e.preventDefault(); choose(active); return true }
    return false
  }

  const syncCaret = e => setCaret(e.target.selectionStart ?? e.target.value.length)

  const hint = step === 'deas'
    ? (items.length ? 'Choisissez l\'appareil — ↑ ↓ puis Entrée' : `Aucun DAE ne correspond à « ${mention?.query || ''} »`)
    : (items.some(it => it.kind === 'field') ? 'Que citer ? ↑ ↓ puis Entrée — Échap pour garder le texte' : `Rien ne correspond à « ${mention?.query || ''} »`)

  return { on, mention, step, selected, items, active, setActive, choose, onKeyDown, syncCaret, hint }
}

/** La liste de la mention : appareil en cours, consigne, puis choix. */
export function DeaMentionList({ m }) {
  // Le choix actif reste visible : la liste défile avec les flèches.
  const activeRef = useRef(null)
  useEffect(() => { revealInList(activeRef.current) }, [m.active])
  return (
    <>
      {m.step === 'fields' && m.selected && (
        <div className="bl-suggest-dea">
          <HeartPulse size={12} /> <strong>{m.selected.model}</strong>
          {m.selected.serialNumber && <span>N° {m.selected.serialNumber}</span>}
          {m.selected.siteName && <span className="cell-muted">{m.selected.siteName}</span>}
        </div>
      )}
      <div className="bl-suggest-hint">{m.hint}</div>
      {m.items.map((it, i) => {
        const common = {
          type: 'button',
          className: `bl-catalog-item${i === m.active ? ' bl-catalog-item--active' : ''}`,
          ref: i === m.active ? activeRef : undefined,
          /* Au mouvement de la souris, pas à son survol : la liste qui défile
             sous un pointeur immobile ne doit pas voler le choix au clavier. */
          onMouseMove: () => { if (i !== m.active) m.setActive(i) },
          onMouseDown: e => e.preventDefault(),
          onClick: () => m.choose(i),
        }
        if (it.kind === 'dea') {
          const d = it.d
          return (
            <button key={d._id} {...common}>
              <span>
                <div className="bl-catalog-item-name"><HeartPulse size={12} /> {d.model}</div>
                <div className="bl-catalog-item-sub">
                  {[d.siteName, d.location, d.status === 'a_installer' && 'à installer'].filter(Boolean).join(' · ')}
                </div>
              </span>
              <span className="bl-amount">{d.serialNumber ? `N° ${d.serialNumber}` : 'sans n°'} <ChevronRight size={12} /></span>
            </button>
          )
        }
        if (it.kind === 'back') {
          return (
            <button key="back" {...common}>
              <span className="bl-catalog-item-sub"><ChevronLeft size={12} /> Autre DAE</span>
            </button>
          )
        }
        return (
          <button key={it.f.id} {...common}>
            <span className="bl-catalog-item-sub">{it.f.label}</span>
            <span className="bl-catalog-item-name">{it.f.value}</span>
          </button>
        )
      })}
    </>
  )
}
