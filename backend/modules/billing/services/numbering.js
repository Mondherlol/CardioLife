const NumberSequence = require('../models/NumberSequence')

const seqId = (kind, year) => `${kind}:${year}`

/**
 * Réserve le prochain numéro, atomiquement (`$inc`), et le rend.
 * `session` : transaction en cours, si la base en offre une.
 */
async function takeNext(kind, year, session) {
  const seq = await NumberSequence.findOneAndUpdate(
    { _id: seqId(kind, year) },
    { $inc: { last: 1 }, $setOnInsert: { kind, year } },
    { upsert: true, new: true, session },
  )
  return seq.last
}

/**
 * Rend la réservation si l'enregistrement qui suivait a échoué — uniquement si
 * personne n'a pris de numéro entre-temps, sans quoi on créerait un doublon.
 */
async function giveBack(kind, year, rank) {
  await NumberSequence.updateOne({ _id: seqId(kind, year), last: rank }, { $inc: { last: -1 } })
}

/** Numéro court : préfixe + année sur deux chiffres, puis le rang (DV26-0100). */
function format(prefix, year, rank, padding = 4) {
  return `${prefix}${String(year).slice(-2)}-${String(rank).padStart(padding, '0')}`
}

/** Prochain numéro de l'année, par type — affiché dans les réglages. */
async function peekAll(year) {
  const rows = await NumberSequence.find({ year }).lean()
  return Object.fromEntries(rows.map(r => [r.kind, (r.last || 0) + 1]))
}

/**
 * Reprise d'une numérotation existante (« la dernière facture papier était la
 * 123 » → prochain = 124) : on ne peut qu'avancer, jamais revenir sur un
 * numéro déjà donné.
 */
async function setNext(kind, year, next) {
  const current = await NumberSequence.findById(seqId(kind, year)).lean()
  const floor = (current?.last || 0) + 1
  if (next < floor) {
    const err = new Error(floor > 1
      ? `Le prochain numéro ne peut pas être inférieur à ${floor} : les numéros jusqu'à ${floor - 1} ont déjà été attribués.`
      : 'Le prochain numéro doit être au moins 1.')
    err.status = 422
    throw err
  }
  await NumberSequence.updateOne(
    { _id: seqId(kind, year) },
    { $set: { last: next - 1, kind, year } },
    { upsert: true },
  )
}

module.exports = { takeNext, giveBack, format, peekAll, setNext }
