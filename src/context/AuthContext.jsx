import { createContext, useContext, useState, useEffect } from 'react'
import { me } from '../api/auth'
import { obtainToken, startSessionShare, broadcastLogout } from '../lib/sessionShare'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user,    setUser]    = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    startSessionShare()
    let alive = true
    /* Un onglet ouvert depuis un autre (« nouvel onglet ») n'a pas encore de
       jeton : il le reprend de l'onglet déjà connecté. */
    obtainToken().then(token => {
      if (!alive) return
      if (!token) { setLoading(false); return }
      me()
        .then(data => alive && setUser(data.user))
        .catch(() => sessionStorage.removeItem('token'))
        .finally(() => alive && setLoading(false))
    })
    return () => { alive = false }
  }, [])

  function storeLogin(token, userData) {
    sessionStorage.setItem('token', token)
    setUser(userData)
  }

  function updateUser(partial) {
    setUser(prev => prev ? { ...prev, ...partial } : prev)
  }

  function logout() {
    sessionStorage.removeItem('token')
    // Les autres onglets se déconnectent aussi.
    broadcastLogout()
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, storeLogin, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
