import { useRef, useState } from 'react'
import { X } from 'lucide-react'

/* Les adresses circulent en texte « a@x.tn, b@y.tn » : c'est ce que l'API
   attend, et les listes de contacts savent déjà y ajouter ou retirer une adresse. */
export const splitEmails = v => String(v || '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const isEmail = s => EMAIL_RE.test(s)

/**
 * Saisie de plusieurs adresses : chaque adresse devient une pastille
 * (Entrée, virgule, point-virgule, espace, Tab, collage ou sortie du champ).
 */
export function EmailChips({ id, value, onChange, placeholder, autoFocus }) {
  const [text, setText] = useState('')
  const inputRef = useRef(null)
  const list = splitEmails(value)

  const commit = raw => {
    const add = splitEmails(raw).filter(a => !list.some(x => x.toLowerCase() === a.toLowerCase()))
    if (add.length) onChange([...list, ...add].join(', '))
    setText('')
  }
  const remove = a => onChange(list.filter(x => x !== a).join(', '))

  return (
    <div className="bl-chips" onClick={() => inputRef.current?.focus()}>
      {list.map(a => (
        <span key={a} className={`bl-chip${isEmail(a) ? '' : ' bl-chip--bad'}`} title={isEmail(a) ? a : 'Adresse invalide'}>
          {a}
          <button type="button" tabIndex={-1} onClick={e => { e.stopPropagation(); remove(a) }} title="Retirer"><X size={11} /></button>
        </span>
      ))}
      <input ref={inputRef} id={id} className="bl-chips-input" value={text} autoFocus={autoFocus}
        type="text" inputMode="email" autoComplete="email"
        placeholder={list.length ? '' : placeholder}
        onChange={e => {
          const v = e.target.value
          if (/[,;\s]/.test(v)) commit(v)
          else setText(v)
        }}
        onKeyDown={e => {
          if ((e.key === 'Enter' || e.key === 'Tab') && text.trim()) { e.preventDefault(); commit(text) }
          else if (e.key === 'Enter') e.preventDefault()
          else if (e.key === 'Backspace' && !text && list.length) remove(list[list.length - 1])
        }}
        onPaste={e => {
          const v = e.clipboardData.getData('text')
          if (/[,;\s]/.test(v.trim())) { e.preventDefault(); commit(text + v) }
        }}
        onBlur={() => text.trim() && commit(text)} />
    </div>
  )
}

/**
 * Destinataires d'un email : À, et Cc / Cci repliés tant qu'ils sont vides.
 * `form` porte { to, cc, bcc } ; `set(champ, valeur)`.
 */
export default function EmailRecipients({ form, set, autoFocus, compact }) {
  const [showCc, setShowCc]   = useState(!!form.cc)
  const [showBcc, setShowBcc] = useState(!!form.bcc)
  const row = (key, label, extra) => (
    <div className={`bl-mail-row${compact ? ' bl-mail-row--compact' : ''}`}>
      <label htmlFor={`mail-${key}`}>{label}</label>
      <EmailChips id={`mail-${key}`} value={form[key] || ''} onChange={v => set(key, v)}
        autoFocus={key === 'to' && autoFocus}
        placeholder={key === 'to' ? 'client@exemple.tn' : 'Adresses en copie'} />
      {extra}
    </div>
  )
  const toggles = (!showCc || !showBcc) && (
    <span className="bl-mail-cc-group">
      {!showCc  && <button type="button" className="bl-mail-cc" onClick={() => setShowCc(true)}>Cc</button>}
      {!showBcc && <button type="button" className="bl-mail-cc" onClick={() => setShowBcc(true)} title="Copie cachée">Cci</button>}
    </span>
  )
  return (
    <>
      {row('to', 'À', toggles)}
      {showCc && row('cc', 'Cc')}
      {showBcc && row('bcc', 'Cci')}
    </>
  )
}

/** Première adresse invalide des trois champs, pour l'annoncer avant l'envoi. */
export function badEmail(form) {
  return ['to', 'cc', 'bcc'].flatMap(k => splitEmails(form[k])).find(a => !isEmail(a))
}
