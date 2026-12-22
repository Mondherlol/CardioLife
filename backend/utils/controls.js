const Site         = require('../models/Site')
const Intervention = require('../models/Intervention')
const { ONLY_CONTROLS } = require('./visitTypes')

/**
 * Calendrier des contrôles d'un site sous contrat.
 *
 * Le rythme suit l'appareil, pas la paperasse : les visites tombent tous les
 * six mois à compter de la **pose**, et non de la signature du contrat. La
 * première visite est semestrielle, la deuxième — à l'anniversaire de la pose —
 * est le contrôle annuel, et ainsi de suite en alternance.
 *
 * Le contrat ne fait que borner la période couverte.
 */

const PERIOD_MONTHS = 6
/* Un contrat signé longtemps après la pose ne recrée pas tout l'historique :
   on ne remonte pas au-delà d'un an avant son début. */
const BACKFILL_YEARS = 1
const MAX_OCCURRENCES = 60
// Aligné sur la durée maximale d'un contrat acceptée à la saisie (10 ans).
const MAX_HORIZON_YEARS = 10

/** Ajoute des mois en restant dans le mois cible (31 août + 6 → 28/29 févr.). */
function addMonths(date, n) {
  const d = new Date(date)
  const day = d.getDate()
  d.setMonth(d.getMonth() + n)
  if (d.getDate() !== day) d.setDate(0)
  return d
}

/**
 * Reporte une échéance tombant un week-end au lundi suivant : personne ne se
 * déplace chez un client le samedi ou le dimanche. Samedi + 2, dimanche + 1.
 */
function skipWeekend(date) {
  const d = new Date(date)
  const day = d.getDay()            // 0 = dimanche, 6 = samedi
  if (day === 6) d.setDate(d.getDate() + 2)
  else if (day === 0) d.setDate(d.getDate() + 1)
  return d
}

/** Point de départ : la première pose du site, à défaut le début du contrat. */
function scheduleAnchor(site, contract) {
  const poses = (site?.deas || [])
    .map(d => d.installationDate)
    .filter(Boolean)
    .map(d => new Date(d).getTime())
  if (poses.length) return new Date(Math.min(...poses))
  return contract?.startDate ? new Date(contract.startDate) : null
}

/** Échéances théoriques du contrat : [{ date, type }]. */
function scheduleFor(site, contract) {
  const anchor = scheduleAnchor(site, contract)
  if (!anchor || !contract?.endDate) return []

  /* Jamais plus de quelques années devant nous, quelle que soit l'échéance :
     une date de fin erronée (« 7203 ») planifiait sinon des contrôles jusqu'en
     2053. Les renouvellements prolongent le calendrier le moment venu. */
  const horizon = new Date()
  horizon.setFullYear(horizon.getFullYear() + MAX_HORIZON_YEARS)
  const end   = new Date(Math.min(new Date(contract.endDate).getTime(), horizon.getTime()))
  const floor = new Date(contract.startDate || anchor)
  floor.setFullYear(floor.getFullYear() - BACKFILL_YEARS)

  const out = []
  for (let i = 1; i <= MAX_OCCURRENCES; i++) {
    // Le rythme reste ancré sur la pose : le report du week-end s'applique à la
    // visite, pas au calcul, sinon chaque décalage se propagerait au suivant.
    const date = skipWeekend(addMonths(anchor, i * PERIOD_MONTHS))
    date.setHours(9, 0, 0, 0)              // heure par défaut des visites générées
    if (date > end) break
    if (date < floor) continue
    // Une visite sur deux, à l'anniversaire de la pose, est le contrôle annuel.
    out.push({ date, type: i % 2 === 0 ? 'annuel' : 'semestriel' })
  }
  return out
}

const dayKey = d => new Date(d).toISOString().slice(0, 10)

/** Minuit aujourd'hui — frontière entre ce qui est passé et ce qui vient. */
function startOfToday() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

/* Contrôles qui rythment un contrat : un semestriel, puis l'annuel, etc. */
const PERIODIC = ['semestriel', 'annuel']
const oppositeType = t => (t === 'semestriel' ? 'annuel' : 'semestriel')

/** Dernier contrôle périodique réalisé sur le site (date de clôture). */
async function lastDoneControl(siteId) {
  const last = await Intervention.findOne({
    site: siteId, status: 'termine', controlType: { $in: PERIODIC },
  }).sort({ completedDate: -1, scheduledDate: -1 })
    .select('controlType completedDate scheduledDate').lean()
  return last ? { ...last, date: new Date(last.completedDate || last.scheduledDate) } : null
}

/**
 * Prochaine échéance d'un contrat : six mois après le dernier contrôle
 * réalisé, en alternance semestriel / annuel. Sans contrôle connu, on part du
 * début du contrat (+ 6 mois semestriel, + 12 mois annuel…) jusqu'à la
 * première échéance à venir. `source` dit d'où vient la date.
 */
function nextDue(contract, last, today = startOfToday()) {
  if (last) {
    const date = skipWeekend(addMonths(last.date, PERIOD_MONTHS))
    date.setHours(9, 0, 0, 0)
    return {
      date,
      type: PERIODIC.includes(last.controlType) ? oppositeType(last.controlType) : 'semestriel',
      source: `six mois après le contrôle du ${last.date.toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' })}`,
    }
  }
  if (!contract?.startDate) return null
  for (let i = 1; i <= MAX_OCCURRENCES; i++) {
    const date = skipWeekend(addMonths(contract.startDate, i * PERIOD_MONTHS))
    date.setHours(9, 0, 0, 0)
    if (date < today) continue
    return {
      date,
      type: i % 2 === 0 ? 'annuel' : 'semestriel',
      source: `selon le contrat (début le ${new Date(contract.startDate).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' })})`,
    }
  }
  return null
}

/**
 * Un contrat n'a qu'**une** visite prévue à la fois.
 *
 * S'il en a déjà une (planifiée, en cours ou en attente de RDV), on n'y touche
 * pas : sa date a pu être calée avec le client. Sinon, on crée la suivante
 * (voir `nextDue`). La clôture d'un contrôle passe par ici : c'est elle qui
 * prévoit le suivant. Les séries pré-remplies jusqu'à la fin du contrat ont
 * disparu : elles se dédoublaient dès que deux calendriers se croisaient
 * (import du parc, date de pose, date du contrat).
 */
async function syncContractControls(contract, userId) {
  if (!contract?.site) return { created: 0, removed: 0 }
  if (!contract.isActive || contract.status !== 'actif') {
    await syncSiteNextControl(contract.site)
    return { created: 0, removed: 0 }
  }

  const pending = await Intervention.exists({
    site: contract.site, status: { $ne: 'termine' }, controlType: { $in: PERIODIC },
  })
  let created = 0
  if (!pending) {
    const next = nextDue(contract, await lastDoneControl(contract.site))
    // Contrat qui s'arrête avant l'échéance, sans renouvellement : rien à prévoir.
    const ends = contract.endDate && contract.autoRenew === false && next && next.date > new Date(contract.endDate)
    if (next && !ends) {
      const site = await Site.findById(contract.site).select('name')
      await Intervention.create({
        client:        contract.client || undefined,
        clientName:    contract.clientName || undefined,
        site:          contract.site,
        siteName:      contract.siteName || site?.name,
        contract:      contract._id,
        controlType:   next.type,
        scheduledDate: next.date,
        status:        'planifie',
        history: [{
          action: 'creation', user: userId,
          details: `Contrôle ${next.type} prévu par le contrat, ${next.source}`,
        }],
        createdBy:     userId,
      })
      created = 1
    }
  }

  await syncSiteNextControl(contract.site)
  return { created, removed: 0 }
}

/**
 * Reporte sur chaque DAE du site la date de sa prochaine visite. Une visite
 * couvre le site entier : tous ses appareils partagent donc la même échéance.
 *
 * « Prochaine » se prend au mot : c'est la première visite **à venir**. Une
 * visite en retard ne sert de repli que s'il n'y en a aucune devant — sinon un
 * arriéré, fréquent sur un parc repris après coup, figerait la fiche client sur
 * une date dépassée.
 *
 * Les échéances saisies à la main sur la fiche client ne sont pas touchées.
 */
async function syncSiteNextControl(siteId) {
  if (!siteId) return null

  // Une intervention ponctuelle n'est pas un contrôle : elle ne fixe jamais
  // l'échéance affichée sur les DAE.
  const pending = {
    site: siteId,
    status: { $ne: 'termine' },
    scheduledDate: { $ne: null },
    controlType: ONLY_CONTROLS,
  }

  const upcoming = await Intervention.findOne({
    ...pending,
    scheduledDate: { $gte: startOfToday() },
  })
    .sort({ scheduledDate: 1 })
    .select('scheduledDate')
    .lean()

  // Rien devant : on retombe sur la visite en retard la plus récente, qui reste
  // bien celle à honorer.
  const next = upcoming || await Intervention.findOne(pending)
    .sort({ scheduledDate: -1 })
    .select('scheduledDate')
    .lean()

  const site = await Site.findById(siteId)
  if (!site) return null

  site.deas.forEach(dea => {
    if (dea.nextControlManual) return
    dea.nextControlDate = next?.scheduledDate || undefined
  })
  await site.save()
  return next?.scheduledDate || null
}

/** Réaligne le calendrier du site après une modification de son parc. */
async function syncSiteControls(siteId, userId) {
  if (!siteId) return
  // Chargement tardif : le modèle Contract dépend lui aussi de ce module.
  const Contract = require('../models/Contract')
  const contract = await Contract.findOne({ site: siteId, isActive: true, status: 'actif' })
  if (contract) await syncContractControls(contract, userId)
  else await syncSiteNextControl(siteId)
}

module.exports = {
  PERIODIC, oppositeType, lastDoneControl, nextDue, startOfToday,
  PERIOD_MONTHS, addMonths, skipWeekend, scheduleAnchor, scheduleFor,
  syncContractControls, syncSiteNextControl, syncSiteControls,
}
