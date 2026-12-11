import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { User, Lock, Eye, EyeOff, AlertTriangle } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { login } from '../api/auth'
import './LoginPage.css'

/* Classes préfixées `lp-` : `login-error` et `login-btn-spinner` sont
   réutilisées par les modales de l'application, on n'y touche pas. */

export default function LoginPage() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error,    setError]    = useState('')
  const [loading,  setLoading]  = useState(false)
  const [showPwd,  setShowPwd]  = useState(false)
  const [capsLock, setCapsLock] = useState(false)

  const { storeLogin } = useAuth()
  const navigate       = useNavigate()

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const data = await login(username, password)
      storeLogin(data.token, data.user)
      navigate('/dashboard', { replace: true })
    } catch (err) {
      setError(err.message || 'Identifiants incorrects.')
    } finally {
      setLoading(false)
    }
  }

  // Verr. Maj. activé : cause n°1 des « mot de passe incorrect ».
  function trackCaps(e) {
    if (typeof e.getModifierState === 'function') setCapsLock(e.getModifierState('CapsLock'))
  }

  return (
    <div className="lp-root">
      <main className="lp-card">
        <div className="lp-brand">
          <img src="/logocarre.png" alt="CardioLife" />
          <span className="lp-brand-name">Cardio<strong>Track</strong></span>
        </div>

        <h1 className="lp-title">Connexion</h1>
        <p className="lp-subtitle">Accédez à votre espace</p>

        <form onSubmit={handleSubmit} className="lp-form">
          <div className="lp-field">
            <label className="lp-label" htmlFor="lp-username">Identifiant</label>
            <div className="lp-input-wrap">
              <span className="lp-input-icon"><User size={15} /></span>
              <input
                id="lp-username"
                className="lp-input"
                type="text"
                placeholder="Votre identifiant"
                value={username}
                onChange={e => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
              />
            </div>
          </div>

          <div className="lp-field">
            <label className="lp-label" htmlFor="lp-password">Mot de passe</label>
            <div className="lp-input-wrap">
              <span className="lp-input-icon"><Lock size={15} /></span>
              <input
                id="lp-password"
                className="lp-input lp-input--pwd"
                type={showPwd ? 'text' : 'password'}
                placeholder="••••••••"
                value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyDown={trackCaps}
                onKeyUp={trackCaps}
                onBlur={() => setCapsLock(false)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="lp-eye"
                onClick={() => setShowPwd(v => !v)}
                aria-label={showPwd ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                title={showPwd ? 'Masquer' : 'Afficher'}
                tabIndex={-1}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {capsLock && (
              <span className="lp-hint">
                <AlertTriangle size={12} /> Verr. Maj. est activé
              </span>
            )}
          </div>

          {error && (
            <div className="lp-error" role="alert">
              <AlertTriangle size={14} />
              {error}
            </div>
          )}

          <button type="submit" className="lp-submit" disabled={loading}>
            {loading ? <span className="lp-spinner" /> : 'Se connecter'}
          </button>
        </form>
      </main>

      <p className="lp-foot">© {new Date().getFullYear()} CardioLife</p>
    </div>
  )
}
