/**
 * Filet local d'un bon d'intervention.
 *
 * Le bon s'enregistre de lui-même sur le serveur, au fil de la saisie : tout
 * le monde voit la même version. Ce brouillon ne sert que lorsque cette
 * sauvegarde échoue (réseau coupé sur site, onglet déchargé avant la fin) :
 * la saisie reste dans le navigateur jusqu'à ce qu'elle parte.
 *
 * Il retient aussi la version du serveur d'où il est parti (`base`) : si un
 * collègue a modifié le bon entre-temps, le brouillon est périmé et n'écrase
 * pas son travail.
 */
const PREFIX = 'cardiotrack:bon-draft:'
// Au-delà, le brouillon est plus vieux que ce qu'on est en train de reprendre.
const MAX_AGE_MS = 14 * 24 * 3600 * 1000

const keyOf = (kind, id) => `${PREFIX}${kind}:${id}`
const same  = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Brouillon à reprendre, s'il part bien de la version `current` du serveur. */
export function loadDraft(kind, id, current) {
  try {
    const raw = localStorage.getItem(keyOf(kind, id))
    if (!raw) return null
    const { bon, base, at } = JSON.parse(raw)
    const stale = current !== undefined && base !== undefined && !same(base, current)
    if (!bon || stale || Date.now() - at > MAX_AGE_MS) {
      localStorage.removeItem(keyOf(kind, id))
      return null
    }
    return same(bon, current) ? null : bon
  } catch {
    return null
  }
}

/** Garde `bon` tant qu'il diffère de la version enregistrée ; l'efface sinon. */
export function syncDraft(kind, id, bon, saved) {
  try {
    if (!bon || same(bon, saved)) {
      localStorage.removeItem(keyOf(kind, id))
    } else {
      localStorage.setItem(keyOf(kind, id), JSON.stringify({ bon, base: saved, at: Date.now() }))
    }
  } catch { /* stockage indisponible (navigation privée) : rien à faire */ }
}

export function clearDraft(kind, id) {
  try { localStorage.removeItem(keyOf(kind, id)) } catch { /* idem */ }
}
