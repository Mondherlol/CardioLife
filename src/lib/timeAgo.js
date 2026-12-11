/** « à l'instant », « il y a 5 min », « hier », « il y a 3 semaines », « il y a 2 mois ». */
export function timeAgo(date) {
  const ms = Date.now() - new Date(date).getTime()
  const min = Math.floor(ms / 60000)
  if (min < 1) return 'à l’instant'
  if (min < 60) return `il y a ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `il y a ${h} h`
  const d = Math.floor(h / 24)
  if (d === 1) return 'hier'
  if (d < 7) return `il y a ${d} jours`
  if (d < 30) { const w = Math.floor(d / 7); return `il y a ${w} semaine${w > 1 ? 's' : ''}` }
  if (d < 365) return `il y a ${Math.floor(d / 30)} mois`
  const y = Math.floor(d / 365)
  return `il y a ${y} an${y > 1 ? 's' : ''}`
}

export const dateTime = d => new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })

/** Envois d'un document, du plus récent au plus ancien (anciens `lastEmail` / `lastReminder` compris). */
export function mailLog(doc) {
  const log = [...(doc?.emails || [])].reverse()
  if (!log.length) {
    if (doc?.lastEmail?.sentAt) log.push({ kind: 'send', to: doc.lastEmail.to, sentAt: doc.lastEmail.sentAt, tracked: false })
    if (doc?.lastReminder?.sentAt) log.push({ kind: 'reminder', to: doc.lastReminder.to, sentAt: doc.lastReminder.sentAt, tracked: false })
    log.sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt))
  }
  return log
}

/** État lisible d'un envoi : tone (read | sent | untracked), libellé court, détail. */
export function mailState(e) {
  if (e.firstOpenedAt) {
    return {
      tone: 'read',
      short: `Lu ${timeAgo(e.lastOpenedAt)}`,
      detail: `Ouvert ${e.opens > 1 ? `${e.opens} fois` : 'une fois'}, la dernière fois le ${dateTime(e.lastOpenedAt)}`,
    }
  }
  if (e.tracked) return { tone: 'sent', short: 'Pas encore ouvert', detail: 'Pas encore ouvert' }
  return { tone: 'untracked', short: 'Ouverture non suivie', detail: 'Ouverture non suivie (serveur sans adresse publique)' }
}
