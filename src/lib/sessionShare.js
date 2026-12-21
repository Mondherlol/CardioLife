/**
 * Partage de la session entre les onglets.
 *
 * Le jeton vit dans `sessionStorage` : il disparaît à la fermeture du
 * navigateur, et c'est voulu. Mais cet espace est propre à chaque onglet — un
 * lien ouvert « dans un nouvel onglet » (fiche client depuis une facture,
 * fiche de visite depuis les bons de la semaine) arrivait sur la page de
 * connexion.
 *
 * Un onglet sans jeton demande donc aux onglets ouverts de lui passer le leur,
 * par un canal interne au navigateur (rien n'est écrit sur le disque). Sans
 * réponse rapide, aucun onglet n'est connecté : on va à la connexion.
 * La déconnexion, elle, vaut pour tous les onglets.
 */
const CHANNEL = 'cardiotrack-session'
const WAIT_MS = 400

let channel = null
function getChannel() {
  if (channel || typeof BroadcastChannel === 'undefined') return channel
  channel = new BroadcastChannel(CHANNEL)
  channel.addEventListener('message', e => {
    const msg = e.data || {}
    // Un nouvel onglet demande la session : on la lui passe si on l'a.
    if (msg.type === 'ask') {
      const token = sessionStorage.getItem('token')
      if (token) channel.postMessage({ type: 'token', token })
    }
    // Déconnexion depuis un autre onglet : celui-ci suit.
    if (msg.type === 'logout' && sessionStorage.getItem('token')) {
      sessionStorage.removeItem('token')
      window.location.assign('/login')
    }
  })
  return channel
}

/** Ouvre l'écoute : cet onglet pourra répondre aux suivants. */
export function startSessionShare() { getChannel() }

/** Jeton de cet onglet, ou celui d'un onglet déjà connecté. */
export function obtainToken() {
  const own = sessionStorage.getItem('token')
  const ch = getChannel()
  if (own || !ch) return Promise.resolve(own)
  return new Promise(resolve => {
    const timer = setTimeout(done, WAIT_MS, null)
    function onMessage(e) {
      if (e.data?.type === 'token' && e.data.token) done(e.data.token)
    }
    function done(token) {
      clearTimeout(timer)
      ch.removeEventListener('message', onMessage)
      if (token) sessionStorage.setItem('token', token)
      resolve(token)
    }
    ch.addEventListener('message', onMessage)
    ch.postMessage({ type: 'ask' })
  })
}

/** Déconnexion de tous les onglets. */
export function broadcastLogout() {
  getChannel()?.postMessage({ type: 'logout' })
}
