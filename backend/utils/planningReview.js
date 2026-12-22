const Contract     = require('../models/Contract')
const Intervention = require('../models/Intervention')
const DeletionLog  = require('../models/DeletionLog')
const {
  PERIODIC, lastDoneControl, nextDue, syncSiteNextControl, startOfToday,
} = require('./controls')

/**
 * Analyse du planning : une ligne par contrat actif, pour ramener chaque site à
 * **une seule** visite prévue.
 *
 * L'import du parc et le contrat avaient chacun planifié leur série de visites
 * jusqu'à la fin du contrat, sur des calendriers différents (dernier contrôle
 * déclaré / date de pose) : doublons, retards fictifs. La ligne montre ce qui
 * est prévu, d'où ça vient, et propose la visite à garder ; l'équipe tranche.
 *
 * Enregistrer une ligne remplace toutes les visites prévues du site par une
 * seule, à la date et au type choisis (ou en attente de RDV). Les supprimées
 * vont au journal des suppressions.
 */

const LABEL = { semestriel: 'Semestriel', annuel: 'Annuel', hors_contrat: 'Hors contrat' }
const fmt   = d => (d ? new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' }) : '—')
const DAY   = 86400000

/**
 * D'où vient la date d'une visite prévue, d'après son historique : la
 * dernière décision qui l'a fixée l'emporte.
 *  kind : import | contrat | cloture | checklist | main | analyse | recalage | attente | autre
 *  firm : date décidée par quelqu'un (à respecter), pas calculée
 */
function originOf(iv) {
  const h = iv.history || []
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i]
    const d = e.details || ''
    const who = e.userName ? ` par ${e.userName}` : ''
    const when = e.date ? ` le ${fmt(e.date)}` : ''
    if (/Analyse du planning/i.test(d)) return { kind: 'analyse', firm: true, at: e.date, text: `Fixée dans l'Analyse${who}${when}` }
    if (/checklist/i.test(d)) return { kind: 'checklist', firm: true, at: e.date, text: `Date relevée sur la checklist de la visite précédente${when}` }
    if (e.action === 'attente') return { kind: 'attente', firm: true, at: e.date, text: `Mise en attente de RDV${who}${when}` }
    if (e.action === 'recalage' || e.userName === 'Recalage du calendrier') {
      return { kind: 'recalage', firm: false, text: `Recalage automatique du calendrier${when}` }
    }
    if (e.action === 'modification' && /Date planifiée/.test(d)) {
      return { kind: 'main', firm: true, at: e.date, text: `Date modifiée à la main${who}${when} (${d.replace(/.*Date planifiée : /, '').split(' · ')[0]})` }
    }
  }
  const first = h[0]?.details || ''
  if (/import/i.test(first)) return { kind: 'import', firm: false, text: "Calculée à l'import du parc (Excel)" }
  if (/prévu par le contrat/i.test(first)) return { kind: 'cloture', firm: false, text: `Prévue automatiquement : ${first.replace(/.*prévu par le contrat, /, '')}` }
  if (/par le contrat/i.test(first)) return { kind: 'contrat', firm: false, text: 'Calendrier du contrat (anniversaire de la pose)' }
  if (/recréé/i.test(first)) return { kind: 'recalage', firm: false, text: 'Recréée par le recalage du calendrier' }
  if (/créée/i.test(first)) {
    const who = h[0]?.userName ? ` par ${h[0].userName}` : ''
    return { kind: 'main', firm: true, at: h[0]?.date, text: `Créée à la main${who}${h[0]?.date ? ` le ${fmt(h[0].date)}` : ''}` }
  }
  return { kind: 'autre', firm: false, text: first || 'Origine inconnue' }
}

const visitDate = iv => (iv.scheduledDate ? new Date(iv.scheduledDate) : null)

/** La visite à garder et la date proposée, avec la raison. */
function propose(contract, last, pending) {
  const due = nextDue(contract, last)
  const after = last ? last.date.getTime() + DAY : -Infinity
  const valid = pending.filter(p => !visitDate(p) || visitDate(p).getTime() >= after)

  const running = pending.find(p => p.status === 'en_cours')
  if (running) {
    return { keep: running, date: visitDate(running), type: running.controlType, attente: false, locked: true,
      reason: 'Visite déjà commencée : elle reste telle quelle.' }
  }

  /* Plusieurs dates décidées à la main : la décision la plus récente l'emporte
     (FOYER DELARUE : 01/07 fixé le 14/10, puis 15/12 fixé le 27/11). */
  const decidedAt = p => new Date(originOf(p).at || 0).getTime()
  const firm = valid.filter(p => originOf(p).firm || p.technicien)
    .sort((a, b) => decidedAt(b) - decidedAt(a) || (visitDate(a) || 0) - (visitDate(b) || 0))
  if (firm.length) {
    const k = firm[0]
    const o = originOf(k)
    return {
      keep: k, date: visitDate(k), attente: !!k.enAttente,
      // L'alternance l'emporte sur le type deviné à l'import.
      type: due && last ? due.type : k.controlType,
      reason: `Gardée : ${o.firm ? o.text.charAt(0).toLowerCase() + o.text.slice(1) : `technicien assigné (${k.technicienName || '?'})`}.`,
    }
  }

  if (due) {
    const near = valid
      .filter(p => visitDate(p))
      .sort((a, b) => Math.abs(visitDate(a) - due.date) - Math.abs(visitDate(b) - due.date))[0]
    return {
      keep: near || null, date: due.date, type: due.type, attente: false,
      reason: `Date théorique : ${due.source}.`,
    }
  }

  const first = valid[0] || null
  return {
    keep: first, date: first ? visitDate(first) : null, type: first?.controlType || 'semestriel', attente: false,
    reason: first ? 'Aucun contrôle réalisé ni date de début de contrat : visite existante gardée.' : 'Rien pour calculer une date : à saisir.',
  }
}

async function buildRow(contract) {
  const [last, pending] = await Promise.all([
    lastDoneControl(contract.site),
    Intervention.find({ site: contract.site, status: { $ne: 'termine' }, controlType: { $in: PERIODIC } })
      .select('controlType status scheduledDate enAttente technicien technicienName history contract')
      .sort({ scheduledDate: 1 }).lean(),
  ])
  const p = propose(contract, last, pending)
  const today = startOfToday()

  return {
    contractId:     contract._id,
    contractNumber: contract.contractNumber || '',
    clientId:       contract.client,
    clientName:     contract.clientName || '',
    siteId:         contract.site,
    siteName:       contract.siteName || '',
    startDate:      contract.startDate || null,
    endDate:        contract.endDate || null,
    autoRenew:      contract.autoRenew !== false,
    last: last ? { id: last._id, date: last.date, type: last.controlType } : null,
    pending: pending.map(iv => ({
      id:        iv._id,
      date:      iv.scheduledDate || null,
      type:      iv.controlType,
      status:    iv.status,
      enAttente: !!iv.enAttente,
      late:      !iv.enAttente && iv.scheduledDate && new Date(iv.scheduledDate) < today,
      technicienName: iv.technicienName || '',
      origin:    originOf(iv),
    })),
    proposal: {
      keepId:  p.keep?._id || null,
      date:    p.date || null,
      type:    p.type,
      attente: p.attente,
      locked:  !!p.locked,
      reason:  p.reason,
    },
  }
}

async function activeContracts(filter = {}) {
  return Contract.find({ isActive: true, status: 'actif', site: { $ne: null }, ...filter })
    .select('contractNumber client clientName site siteName startDate endDate autoRenew isActive status')
    .sort({ clientName: 1, siteName: 1 })
    .lean()
}

async function planningReview() {
  const contracts = await activeContracts()
  const rows = []
  for (const c of contracts) rows.push(await buildRow(c))
  return rows
}

/** Date saisie (aaaa-mm-jj) → 9 h ce jour-là, heure par défaut des visites. */
function parseDay(value) {
  if (!value) return null
  const d = new Date(String(value).length === 10 ? `${value}T09:00:00` : value)
  return isNaN(d.getTime()) ? null : d
}

/**
 * Remplace les visites prévues du site d'un contrat par une seule.
 *  { date: 'aaaa-mm-jj', type: 'semestriel' | 'annuel', attente?: bool }
 * Lève une erreur { status, message } si c'est refusé.
 */
async function applyReviewRow(contractId, body, user) {
  const contract = await Contract.findById(contractId).lean()
  if (!contract || !contract.isActive || contract.status !== 'actif' || !contract.site) {
    throw Object.assign(new Error('Contrat introuvable ou inactif.'), { status: 404 })
  }
  const type = PERIODIC.includes(body?.type) ? body.type : null
  if (!type) throw Object.assign(new Error('Type de contrôle invalide.'), { status: 422 })
  const attente = !!body?.attente
  const date = parseDay(body?.date)
  if (!attente && !date) throw Object.assign(new Error('Date du prochain contrôle requise.'), { status: 422 })

  const last = await lastDoneControl(contract.site)
  if (date && last && date.toISOString().slice(0, 10) <= last.date.toISOString().slice(0, 10)) {
    throw Object.assign(new Error(`La date doit suivre le dernier contrôle clôturé (${fmt(last.date)}).`), { status: 422 })
  }

  const pending = await Intervention.find({
    site: contract.site, status: { $ne: 'termine' }, controlType: { $in: PERIODIC },
  })
  if (pending.some(p => p.status === 'en_cours')) {
    throw Object.assign(new Error('Une visite de ce site est en cours : terminez-la d\'abord.'), { status: 409 })
  }

  // Le technicien déjà assigné suit la visite gardée.
  const withTech = pending.find(p => p.technicien)
  const userName = user?.fullName || user?.username

  for (const iv of pending) {
    await DeletionLog.create({
      kind: 'intervention', refId: iv._id,
      label: `Contrôle ${iv.controlType}`, clientName: iv.clientName, siteName: iv.siteName,
      reason: 'Remplacé depuis l\'Analyse du planning (une seule visite prévue par contrat)',
      snapshot: iv.toObject({ flattenMaps: true }),
      deletedBy: user?._id, deletedByName: userName,
    })
    await iv.deleteOne()
  }

  const details = attente
    ? `Contrôle ${LABEL[type].toLowerCase()} mis en attente de RDV depuis l'Analyse du planning`
    : `Contrôle ${LABEL[type].toLowerCase()} fixé au ${fmt(date)} depuis l'Analyse du planning`
  await Intervention.create({
    client: contract.client, clientName: contract.clientName,
    site: contract.site, siteName: contract.siteName,
    contract: contract._id,
    controlType: type,
    scheduledDate: date || nextDue(contract, last)?.date || null,
    manualDate: true,
    status: 'planifie',
    enAttente: attente,
    attenteSince: attente ? new Date() : undefined,
    attenteMotif: attente ? 'Mis en attente depuis l\'Analyse du planning' : undefined,
    technicien: withTech?.technicien, technicienName: withTech?.technicienName,
    history: [{
      action: attente ? 'attente' : 'creation', user: user?._id, userName,
      details: `${details}${pending.length ? ` (remplace ${pending.length} visite${pending.length > 1 ? 's' : ''} prévue${pending.length > 1 ? 's' : ''})` : ''}`,
    }],
    createdBy: user?._id,
  })

  await syncSiteNextControl(contract.site)
  return buildRow(contract)
}

module.exports = { planningReview, applyReviewRow, originOf }
