import { useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { Download, Trash2, UploadCloud, FileText, FileImage, FileSpreadsheet, File as FileIcon } from 'lucide-react'
import {
  uploadAttachment, deleteAttachment, downloadAttachment, openAttachment, formatApiError,
} from '../../api/billing'

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.xls,.xlsx'
const MAX = 15 * 1024 * 1024

function kindOf(att) {
  const m = att.mime || ''
  if (m === 'application/pdf') return { icon: FileText, label: 'PDF', tone: 'pdf' }
  if (m.startsWith('image/')) return { icon: FileImage, label: 'Image', tone: 'img' }
  if (/sheet|excel/.test(m)) return { icon: FileSpreadsheet, label: 'Excel', tone: 'xls' }
  if (/word/.test(m)) return { icon: FileText, label: 'Word', tone: 'doc' }
  return { icon: FileIcon, label: 'Fichier', tone: 'other' }
}

const size = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`)

/**
 * Fichiers joints d'un devis ou d'une facture (facture signée, bon de
 * commande…). Ajout au clic ou par glisser-déposer ; `onChange(doc)` reçoit
 * le document à jour.
 */
export default function DocAttachments({ doc, canEdit, onChange }) {
  const inputRef = useRef(null)
  const [uploading, setUploading] = useState(0)
  const [over, setOver] = useState(false)
  const [removing, setRemoving] = useState(null)
  const list = doc.attachments || []

  async function send(files) {
    const ok = [...files].filter(f => {
      if (f.size > MAX) { toast.error(`${f.name} : 15 Mo maximum.`); return false }
      return true
    })
    if (!ok.length) return
    setUploading(n => n + ok.length)
    for (const f of ok) {
      try {
        onChange(await uploadAttachment(doc._id, f))
      } catch (err) {
        toast.error(`${f.name} : ${formatApiError(err)}`)
      } finally {
        setUploading(n => n - 1)
      }
    }
  }

  async function remove(att) {
    if (!window.confirm(`Supprimer « ${att.name} » ?`)) return
    setRemoving(att._id)
    try {
      onChange(await deleteAttachment(doc._id, att._id))
    } catch (err) {
      toast.error(formatApiError(err))
    } finally {
      setRemoving(null)
    }
  }

  const open = att => openAttachment(doc._id, att).catch(err => toast.error(err.message))
  const save = att => downloadAttachment(doc._id, att).catch(err => toast.error(formatApiError(err)))

  return (
    <div
      className={`bl-attach${over ? ' bl-attach--over' : ''}`}
      onDragOver={canEdit ? e => { e.preventDefault(); setOver(true) } : undefined}
      onDragLeave={canEdit ? e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false) } : undefined}
      onDrop={canEdit ? e => { e.preventDefault(); setOver(false); send(e.dataTransfer.files) } : undefined}
    >
      {list.map(att => {
        const k = kindOf(att)
        return (
          <div key={att._id} className="bl-file bl-file--att">
            <button type="button" className="bl-file-open" onClick={() => open(att)} title="Ouvrir">
              <span className={`bl-att-icon bl-att-icon--${k.tone}`}><k.icon size={20} /></span>
              <span className="bl-file-info">
                <strong className="bl-file-name">{att.name}</strong>
                <small>
                  {k.label} · {size(att.size || 0)} · ajouté le {new Date(att.uploadedAt).toLocaleDateString('fr-FR')}
                  {att.userName ? ` par ${att.userName}` : ''}
                </small>
              </span>
            </button>
            <div className="bl-file-actions">
              <button type="button" className="bl-icon-btn bl-file-btn" onClick={() => save(att)} title="Télécharger">
                <Download size={15} />
              </button>
              {canEdit && (
                <button type="button" className="bl-icon-btn bl-icon-btn--danger bl-file-btn" title="Supprimer"
                  disabled={removing === att._id} onClick={() => remove(att)}>
                  {removing === att._id ? <span className="spinner" /> : <Trash2 size={15} />}
                </button>
              )}
            </div>
          </div>
        )
      })}

      {canEdit && (
        <>
          <button type="button" className="bl-attach-drop" onClick={() => inputRef.current?.click()} disabled={uploading > 0}>
            {uploading > 0
              ? <><span className="spinner" /> Envoi en cours…</>
              : <><UploadCloud size={16} /> <span><strong>Joindre un fichier</strong> ou glissez-le ici</span>
                <small>Facture signée, bon de commande, scan… · PDF, image, Word, Excel · 15 Mo max.</small></>}
          </button>
          <input ref={inputRef} type="file" accept={ACCEPT} multiple hidden
            onChange={e => { send(e.target.files); e.target.value = '' }} />
        </>
      )}
    </div>
  )
}
