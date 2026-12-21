import { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { Download, Plus, Printer, RotateCcw, Undo2, X } from 'lucide-react'
import { toast } from 'react-toastify'
import { getIntervention, saveBon, uploadBonPdf } from '../api/interventions'
import { getFormationBon, saveFormationBon, uploadFormationBonPdf } from '../api/formations'
import { getAppointmentBon, saveAppointmentBon, uploadAppointmentBonPdf } from '../api/appointments'
import { loadDraft, syncDraft } from '../lib/bonDraft'
import { bonPdfBlob, downloadBlob, printBlob } from '../lib/bonPdf'
import { getAppSettings, companyLogoUrl } from '../api/appSettings'

/* Identité de repli : le document doit s'imprimer même si les paramètres ne
   répondent pas — un technicien sur site n'a pas de seconde chance. */
export const FALLBACK_COMPANY = {
  name:    'CARDIO life',
  address: 'Avenue 18 Janvier 1952\nAriana Centre 2ème Etage',
  city:    "2080 L'ARIANA",
  phone:   '71 714 063 – 31 119 719\n27 629 217 – 53 629 529',
  email:   'info@cardiolife.tn',
  website: 'www.cardiolife.tn',
  taxId:   '1446928Z/B/M/000',
  footer:  "BUREAU : Av 18 Janvier 1952 Centre Ariana 2ème Etage B.208A - L'ARIANA CP Ville 2080\nMF : 000/M/B/1446928/Z – BIAT 08 307 0005910015690 80",
}

/**
 * Natures d'intervention, dans l'ordre où le client les lit.
 *
 * `designation` est la phrase telle qu'elle s'écrit dans le tableau du bon
 * papier ; `label` est la même chose, en court, pour le sélecteur d'écran.
 */
const NATURES = [
  { id: 'controle_semestriel',       label: 'Contrôle technique semestriel',
    designation: 'Contrôle technique semestriel du défibrillateur cardiaque' },
  { id: 'controle_annuel',           label: 'Contrôle technique annuel',
    designation: 'Contrôle technique annuel du défibrillateur cardiaque' },
  { id: 'remplacement_consommables', label: 'Remplacement des consommables',
    designation: 'Remplacement des consommables du défibrillateur cardiaque' },
  { id: 'installation',              label: 'Installation',
    designation: 'Installation du défibrillateur cardiaque' },
  { id: 'formation',                 label: 'Formation',
    designation: "Formation à l'utilisation du défibrillateur cardiaque" },
  { id: 'hors_delai',                label: 'Intervention hors délai du contrôle technique',
    designation: 'Intervention hors délai du contrôle technique sur le défibrillateur cardiaque' },
]

/* Pièces dont la fiche dit « remplacée » : une ligne chacune sur le bon.
   `flag` : la case de la fiche ; `ref` : la référence de la pièce posée. */
const REPLACED_PARTS = [
  { id: 'rempl_batterie',   flag: 'batterieRemplacee',    ref: 'batterieRemplaceeRef',    posedLabel: 'Batterie posée',
    designation: 'Remplacement de la batterie du défibrillateur cardiaque' },
  { id: 'rempl_electrodes', flag: 'electrodesRemplacees', ref: 'electrodesRemplaceesRef', posedLabel: 'Électrodes posées',
    designation: 'Remplacement des électrodes du défibrillateur cardiaque' },
  { id: 'rempl_kit',        flag: 'kitRemplace',          ref: 'kitRemplaceRef',          posedLabel: 'Kit posé',
    designation: 'Remplacement du kit de secours du défibrillateur cardiaque' },
  { id: 'rempl_armoire',    flag: 'armoireRemplacee',     ref: 'armoireRemplaceeModele',  posedLabel: 'Armoire posée',
    designation: "Remplacement de l'armoire du défibrillateur cardiaque" },
]

/* Nature proposée d'après ce que la visite dit d'elle-même : un contrôle
   semestriel du contrat n'a pas à être requalifié à la main. */
export function suggestNature(iv) {
  if (iv?.kind === 'formation')         return ['formation']
  if (iv?.controlType === 'semestriel') return ['controle_semestriel']
  if (iv?.controlType === 'annuel')     return ['controle_annuel']
  // Une intervention ponctuelle est, presque toujours, un remplacement.
  if (iv?.controlType === 'intervention') return ['remplacement_consommables']
  // Une pose se double souvent de la formation des agents : elle suit si liée.
  if (iv?.controlType === 'installation') {
    return iv.formation?.formation ? ['installation', 'formation'] : ['installation']
  }
  return []
}

/* Les anciens bons stockaient une seule nature en texte. */
export function savedNatures(bon) {
  const n = bon?.nature
  return (Array.isArray(n) ? n : [n]).filter(Boolean)
}

function fmt(d) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('fr-FR')
}

/* Adresse, téléphones, pied de page : saisis en texte libre dans les
   paramètres, rendus ligne à ligne comme sur le papier à en-tête. */
function Lines({ text, className }) {
  const lines = String(text || '').split('\n').filter(l => l.trim())
  if (!lines.length) return null
  return <>{lines.map((l, i) => <div key={i} className={className}>{l}</div>)}</>
}

/**
 * Lignes du tableau du bon : une par nature et par appareil.
 *
 * Les appareils sont ceux des fiches saisies ; une visite pas encore faite
 * (bon imprimé d'avance pour la tournée) n'en a pas, on prend alors les DAE
 * qu'elle vise — l'appareil désigné, sinon tout le parc du site.
 */
export function bonLines(iv, bon) {
  const natures = bon?.natures || []
  const custom  = bon?.custom  || {}
  const removed = bon?.removed || []
  const qtys    = bon?.qtys    || {}
  /* Ligne « Modèle · N° de série » réécrite à la main, par ligne : texte, ou
     '' pour l'effacer du bon. Absente : celle du parc. */
  const subs    = bon?.subs    || {}
  const snap = iv.installationSnap || {}
  const siteDeas = iv.siteDeas || []
  // Installation : les appareils de la pose, pas tout le parc du site.
  const targetIds = iv.targets?.length ? iv.targets.map(String) : null
  const targets = targetIds
    ? siteDeas.filter(d => targetIds.includes(String(d._id)))
    : iv.installation
      ? siteDeas.filter(d => String(d._id) === String(iv.installation))
      : siteDeas
  /* Un appareil finalement pas posé n'a rien à faire sur le bon. Une
     installation dont les fiches ne couvrent pas tous les appareils prévus
     les reprend tous : par défaut, un appareil prévu est posé. */
  const saved  = (iv.fiches || []).filter(f => !f.nonPose)
  const pending = targetIds
    ? targets.filter(d => !(iv.fiches || []).some(f => String(f.dea || '') === String(d._id)))
      .map(d => ({ dea: d._id }))
    : []
  /* Contrôle de tout le site : chaque DAE posé y figure, même celui dont la
     fiche n'a pas été remplie — le bon atteste du passage sur le parc, pas
     seulement de ce qui a été saisi. (Fiches d'avant le multi-DAE, sans
     appareil : on ne peut pas savoir lequel elles visent, on s'en tient à elles.) */
  const unfiled = targets.filter(d => d.status !== 'a_installer'
    && !(iv.fiches || []).some(f => String(f.dea || '') === String(d._id)))
    .map(d => ({ dea: d._id }))
  const fiches = targetIds
    ? [...saved, ...pending]
    : saved.length
      ? (saved.every(f => f.dea) ? [...saved, ...unfiled] : saved)
      : targets.length
      ? targets.map(d => ({ dea: d._id }))
      : [iv.fiche || {}]

  /* Un bon porte l'appareil concerné : le parc le nomme mieux que la checklist,
     qui ne ressaisit que ce que le technicien a corrigé sur place. Une fiche
     sans appareil (visite d'avant le multi-DAE) se rattache à celui que vise
     la visite, ou au seul DAE du site. */
  const byId  = id => id && siteDeas.find(d => String(d._id) === String(id))
  const deaOf = f => byId(f.dea) || byId(iv.installation)
    || (siteDeas.length === 1 ? siteDeas[0] : null)
  const devices = fiches.map(f => {
    const dea = deaOf(f)
    // `deaLabel` vaut « Modèle · N° de série » : on n'en garde que la part utile.
    const [labelModel, labelSerial] = String(f.deaLabel || '').split(' · ')
    return {
      key:    String(f.dea || 'unique'),
      model:  dea?.deviceType || dea?.product?.name || snap.deviceType
        || (labelModel !== 'Appareil non précisé' ? labelModel : '') || 'DAE',
      serial: f.serialNumber || dea?.serialNumber || snap.serialNumber || labelSerial || '',
      fiche:  f,
    }
  })

  /* Ordre du bon papier, quel que soit l'ordre des coches. */
  const chosen       = NATURES.filter(n => natures.includes(n.id))
  const designations = chosen.length
    ? chosen.map(n => ({ id: n.id, text: n.designation }))
    : [{ id: 'defaut', text: 'Intervention sur le défibrillateur cardiaque' }]
  /* Une ligne par nature et par appareil. Le texte proposé se remplace à la
     main quand le libellé type ne colle pas à ce qui a été fait ; une ligne
     sans objet (une seule formation pour trois DAE) se retire — `off`, elle
     reste à l'écran pour être rétablie mais n'est pas imprimée. La quantité
     (1 par défaut) se corrige ligne à ligne. */
  const proposed = designations.flatMap(n => devices.map(d => {
    const key  = `${n.id}|${d.key}`
    const auto = `${n.text} ${d.model}`
    const qtyInput = qtys[key] ?? '1'
    return {
      key, auto, text: custom[key]?.trim() ? custom[key] : auto,
      qty: qtyOf(qtyInput), qtyInput,
      model: d.model, serial: d.serial,
      autoSub: `Modèle : ${d.model} · N° de série : ${d.serial || ''}`.trim(),
      sub: subs[key],
      off: removed.includes(key),
    }
  }))
  /* Pièces remplacées pendant la visite, d'après la fiche de chaque appareil :
     une ligne chacune, avec la référence posée. Le client signe aussi pour
     elles. Mêmes réglages que les autres lignes (texte, quantité, retrait). */
  const replaced = devices.flatMap(d => REPLACED_PARTS
    .filter(r => d.fiche?.[r.flag])
    .map(r => {
      const key  = `${r.id}|${d.key}`
      const auto = `${r.designation} ${d.model}`
      const posed = d.fiche[r.ref] || ''
      const qtyInput = qtys[key] ?? '1'
      return {
        key, auto, text: custom[key]?.trim() ? custom[key] : auto,
        qty: qtyOf(qtyInput), qtyInput,
        model: d.model, serial: d.serial,
        posed: posed && { label: r.posedLabel, ref: posed },
        autoSub: `Modèle : ${d.model} · N° de série : ${d.serial || ''}${posed ? ` · ${r.posedLabel} : ${posed}` : ''}`.trim(),
        sub: subs[key],
        off: removed.includes(key),
      }
    }))
  // Lignes ajoutées à la main, imprimées après les lignes proposées.
  const extras = freeBonLines(bon?.extras).map(l => ({ ...l, key: `x${l.key}` }))
  return [...proposed, ...replaced, ...extras]
}

/**
 * Bon d'intervention — le document que le client signe en fin de visite.
 *
 * Il reprend la mise en page du bon papier de l'entreprise : en-tête à gauche,
 * client et référence en tête, une ligne de désignation par appareil, et le
 * cartouche « Date de réception et visa / Observation » que le client tamponne.
 * Il ne reprend pas la checklist : il atteste du passage et de sa nature.
 *
 * Référence, nature et signataire sont enregistrés sur l'intervention : un bon
 * réimprimé six mois plus tard doit dire exactement la même chose.
 */
/**
 * Une formation lue comme une visite : le bon n'a besoin que du client, du
 * site, de la date, des formateurs et du parc du site.
 */
function formationAsVisit(f) {
  return {
    _id:            f._id,
    kind:           'formation',
    objet:          f.title,
    clientName:     f.clientName,
    siteName:       f.site?.name || f.siteName,
    scheduledDate:  f.date,
    technicienName: (f.assignedTo || []).map(u => u.fullName || u.username).filter(Boolean).join(', '),
    siteDeas:       f.siteDeas || [],
    bon:            f.bon,
  }
}

/**
 * Un rendez-vous « autre » du planning lu comme une visite. Rien ne dit
 * d'avance ce qui y a été fait : `free` fait porter au bon des lignes libres
 * (quantité + libellé) au lieu des natures et des appareils.
 */
function appointmentAsVisit(a) {
  return {
    _id:            a._id,
    kind:           'autre',
    free:           true,
    objet:          a.title,
    clientName:     a.clientName || a.client?.name,
    scheduledDate:  a.start,
    technicienName: (a.assignedTo || []).map(u => u.fullName || u.username).filter(Boolean).join(', '),
    bon:            a.bon,
  }
}

/* Source du bon : une intervention, une formation ou un rendez-vous « autre »
   (qui n'ont pas de page à eux et empruntent donc celle-ci). */
const SOURCES = {
  intervention: {
    load: getIntervention, save: saveBon, archive: uploadBonPdf,
    notFound: 'Intervention introuvable.',
  },
  formation:    {
    load: id => getFormationBon(id).then(formationAsVisit),
    save: saveFormationBon,
    archive: uploadFormationBonPdf,
    notFound: 'Formation introuvable.',
  },
  appointment:  {
    load: id => getAppointmentBon(id).then(appointmentAsVisit),
    save: saveAppointmentBon,
    archive: uploadAppointmentBonPdf,
    notFound: 'Rendez-vous introuvable.',
  },
}

export default function InterventionBonPage({ source = 'intervention' }) {
  const { id } = useParams()
  const src = SOURCES[source]
  const [iv,      setIv]      = useState(null)
  const [company, setCompany] = useState(FALLBACK_COMPANY)
  const [error,   setError]   = useState(false)
  // Référence, BC, natures, signataire et désignations retouchées.
  const [bon,     setBon]     = useState(null)
  // Version enregistrée : ce qui s'en écarte est gardé en brouillon local.
  const [savedBon, setSavedBon] = useState(null)
  const [restored, setRestored] = useState(false)
  const [saving,  setSaving]  = useState(false)
  const [dl,      setDl]      = useState(false)

  useEffect(() => {
    src.load(id)
      .then(data => {
        const saved = initialBon(data)
        /* Une saisie qui n'avait pas pu partir au serveur (réseau coupé) repart
           du brouillon local — sauf si le bon a été modifié ailleurs depuis. */
        const draft = loadDraft(source, id, saved)
        setIv(data)
        setSavedBon(saved)
        setBon(draft || saved)
        setRestored(Boolean(draft))
      })
      .catch(() => setError(true))
  }, [id, src, source])

  const dirty = Boolean(bon && savedBon) && JSON.stringify(bon) !== JSON.stringify(savedBon)

  // Filet local : gardé tant que la saisie n'est pas arrivée au serveur.
  useEffect(() => {
    if (bon && savedBon) syncDraft(source, id, bon, savedBon)
  }, [bon, savedBon, source, id])

  /* Sauvegarde automatique sur le serveur, une seconde après la dernière
     frappe : un collègue qui ouvre le bon voit la même chose. L'archivage du
     PDF reste au bouton « Enregistrer », à l'impression et au téléchargement. */
  const [autoState, setAutoState] = useState('idle') // idle | saving | saved | error
  const [autoError, setAutoError] = useState('')
  // Saisie sur laquelle la sauvegarde a échoué : on réessaie à la frappe suivante, pas en boucle.
  const failedOn = useRef(null)
  useEffect(() => {
    // Une sauvegarde à la fois : la suivante part quand celle-ci revient.
    if (!dirty || saving || !iv || autoState === 'saving' || failedOn.current === bon) return
    const snapshot = bon
    const t = setTimeout(async () => {
      setAutoState('saving')
      try {
        const ls = iv.free ? freeBonLines(snapshot.lignes) : bonLines(iv, snapshot)
        await src.save(id, bonPayload(snapshot, ls))
        setSavedBon(snapshot)
        setRestored(false)
        setAutoState('saved')
        setAutoError('')
      } catch (err) {
        setAutoState('error')
        setAutoError(err.message || 'Sauvegarde impossible.')
        failedOn.current = snapshot
      }
    }, 1000)
    return () => clearTimeout(t)
  }, [bon, dirty, saving, iv, id, src, autoState])

  // Fermer l'onglet avec une saisie non enregistrée : le navigateur demande confirmation.
  useEffect(() => {
    if (!dirty) return
    const warn = e => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function discardDraft() {
    setBon(savedBon)
    setRestored(false)
  }

  useEffect(() => {
    getAppSettings()
      .then(s => s?.company && setCompany({ ...FALLBACK_COMPANY, ...s.company }))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (iv) document.title = `Bon d'intervention — ${iv.clientName || id}`
  }, [iv, id])

  async function save() {
    setSaving(true)
    try {
      await src.save(id, bonPayload(bon, lines))
      setSavedBon(bon)
      setRestored(false)
      toast.success('Bon enregistré.')
      // La version enregistrée rejoint les documents du client.
      const page = document.querySelector('.bi-page')
      if (page) bonPdfBlob(page).then(archive).catch(() => archiveFailed())
    } catch (err) {
      toast.error(err.message || 'Enregistrement impossible.')
    } finally {
      setSaving(false)
    }
  }

  /* « Imprimer » et « Télécharger » sortent le même PDF (lib/bonPdf) : le bon
     imprimé depuis le logiciel et celui imprimé depuis le fichier sont
     identiques. */
  const [printing, setPrinting] = useState(false)

  /* Chaque bon produit (enregistré, téléchargé, imprimé) est rangé dans les
     documents du client, comme le rapport : une seule version par visite, la
     dernière. Un échec n'empêche ni l'impression ni le téléchargement. */
  async function archive(blob) {
    try {
      await src.archive(id, blob)
    } catch {
      archiveFailed()
    }
  }
  function archiveFailed() {
    toast.warn("Le bon n'a pas pu être rangé dans les documents du client.")
  }

  async function download() {
    const page = document.querySelector('.bi-page')
    if (!page) return
    setDl(true)
    try {
      const who  = (iv.clientName || 'client').replace(/[\/:*?"<>|]/g, '-')
      const when = new Date(iv.completedDate || iv.scheduledDate || Date.now())
        .toLocaleDateString('fr-FR').replace(/\//g, '-')
      const blob = await bonPdfBlob(page)
      downloadBlob(blob, `Bon d'intervention - ${who} - ${when}.pdf`)
      archive(blob)
    } catch {
      toast.error('Téléchargement impossible.')
    } finally {
      setDl(false)
    }
  }

  async function print() {
    const page = document.querySelector('.bi-page')
    if (!page) return
    setPrinting(true)
    try {
      const blob = await bonPdfBlob(page)
      printBlob(blob)
      archive(blob)
    } catch {
      // Dernier recours : l'impression du navigateur, même feuille A4.
      window.print()
    } finally {
      setPrinting(false)
    }
  }

  if (error) return <div style={{ padding: 40, fontFamily: 'sans-serif' }}>{src.notFound}</div>
  if (!iv || !bon) return <div style={{ padding: 40, fontFamily: 'sans-serif' }}>Chargement…</div>

  const lines = iv.free ? freeBonLines(bon.lignes) : bonLines(iv, bon)

  return (
    <div className="bi-wrap">
      {/* ── Barre d'écran : ce qui se règle avant d'imprimer ── */}
      <div className="bi-bar no-print">
        {restored && dirty && (
          <div className="bi-draft-note">
            Des modifications qui n'avaient pas pu être envoyées ont été restaurées.
            <button type="button" className="bi-draft-discard" onClick={discardDraft}>
              Revenir à la version enregistrée
            </button>
          </div>
        )}
        <BonTitleReminder iv={iv} />
        {iv.free
          ? <FreeBonFields value={bon} onChange={setBon} />
          : <BonFields value={bon} onChange={setBon} lines={lines} />}

        <div className="bi-bar-actions">
          <span className={`bi-autosave bi-autosave--${dirty && autoState !== 'error' ? 'saving' : autoState}`}
            title={autoState === 'error' ? autoError : undefined}>
            {autoState === 'error'
              ? 'Non sauvegardé — gardé sur cet appareil'
              : dirty || autoState === 'saving'
                ? 'Sauvegarde…'
                : autoState === 'saved' ? 'Sauvegardé ✓' : 'À jour'}
          </span>
          <ResetBonButton iv={iv} onChange={setBon} />
          <button className="btn btn--ghost" onClick={save} disabled={saving}
            title="Enregistre et range le PDF dans les documents du client">
            {saving ? <span className="login-btn-spinner" /> : 'Enregistrer'}
          </button>
          <button className="btn btn--ghost" onClick={print} disabled={printing}>
            {printing ? <span className="login-btn-spinner" /> : <><Printer size={14} /> Imprimer</>}
          </button>
          <button className="btn btn--primary" onClick={download} disabled={dl}>
            {dl ? <span className="login-btn-spinner" /> : <><Download size={14} /> Télécharger le PDF</>}
          </button>
        </div>
      </div>

      <BonDocument iv={iv} company={company} reference={bon.ref} bc={bon.bc}
        signer={bon.signer} lines={lines} onEdit={lineEditor(setBon)} />
    </div>
  )
}

/**
 * Le bon tel que proposé d'office : natures déduites de la visite, lignes du
 * parc, quantités à 1, sans retouche ni ligne ajoutée. Référence, BC et
 * signataire sont gardés : ils figurent peut-être déjà sur un papier signé.
 */
export function resetBon(iv, cur) {
  const fresh = initialBon({ ...iv, bon: undefined })
  return { ...fresh, ref: cur.ref, bc: cur.bc, signer: cur.signer }
}

/** Bouton « Remettre par défaut », avec confirmation. */
export function ResetBonButton({ iv, onChange, small }) {
  return (
    <button type="button" className={`btn btn--ghost${small ? ' btn--sm' : ''}`}
      title="Efface les retouches (natures, textes, quantités, lignes ajoutées ou retirées) — garde référence, BC et signataire"
      onClick={() => {
        if (!window.confirm('Remettre le bon par défaut ? Les retouches des lignes seront perdues (référence, BC et signataire sont gardés).')) return
        onChange(cur => resetBon(iv, cur))
      }}>
      <RotateCcw size={small ? 13 : 14} /> Remettre par défaut
    </button>
  )
}

/** Réglages du bon tels qu'enregistrés, ou proposés pour une visite neuve. */
export function initialBon(iv) {
  if (iv.free) {
    const saved = iv.bon?.lignes
    return {
      ref:    iv.bon?.reference || '',
      bc:     iv.bon?.bonCommande || '',
      signer: iv.bon?.signataire || '',
      /* Bon neuf : une ligne reprenant le titre du rendez-vous, à retoucher.
         Un bon enregistré sans ligne le reste : elles ont été retirées exprès. */
      lignes: Array.isArray(saved)
        ? editableLines(saved)
        : [{ qty: '1', label: iv.objet || '' }],
    }
  }
  const saved = savedNatures(iv.bon)
  return {
    ref:     iv.bon?.reference || '',
    bc:      iv.bon?.bonCommande || '',
    natures: saved.length ? saved : suggestNature(iv),
    signer:  iv.bon?.signataire || iv.visite?.visa || '',
    // Désignations retouchées, par ligne (« <nature>|<appareil> »).
    custom:  iv.bon?.designations || {},
    // Lignes retirées du bon, mêmes clés.
    removed: iv.bon?.retirees || [],
    // Quantités retouchées, mêmes clés, en texte tel que saisi.
    qtys:    Object.fromEntries(Object.entries(iv.bon?.quantites || {}).map(([k, v]) => [k, String(v)])),
    // Lignes modèle / n° de série réécrites ou effacées, mêmes clés.
    subs:    iv.bon?.sousLignes || {},
    // Lignes ajoutées à la main (quantité + libellé).
    extras:  editableLines(iv.bon?.lignes || []),
  }
}

/* Lignes enregistrées remises en champs de saisie. */
function editableLines(lignes) {
  return lignes.map(l => ({ qty: String(l.qty ?? 1), label: l.label || '' }))
}

/* Lignes libres envoyées au serveur : celles qui ont un libellé. */
function payloadLines(lignes = []) {
  return lignes
    .filter(l => l.label.trim())
    .map(l => ({ qty: qtyOf(l.qty), label: l.label.trim() }))
}

/**
 * Corps envoyé au serveur. Seules les lignes réellement modifiées sont
 * gardées : un texte identique au libellé par défaut suivra les évolutions
 * de ce dernier.
 */
export function bonPayload(bon, lines) {
  if (bon.lignes) {
    return {
      reference: bon.ref, bonCommande: bon.bc, signataire: bon.signer,
      lignes: payloadLines(bon.lignes),
    }
  }
  const autoOf = Object.fromEntries(lines.filter(l => !l.free).map(l => [l.key, l.auto]))
  const designations = Object.fromEntries(Object.entries(bon.custom || {})
    .filter(([k, v]) => autoOf[k] !== undefined && v.trim() && v.trim() !== autoOf[k]))
  const quantites = Object.fromEntries(Object.entries(bon.qtys || {})
    .filter(([k]) => autoOf[k] !== undefined)
    .map(([k, v]) => [k, qtyOf(v)])
    .filter(([, n]) => n !== 1))
  return {
    reference: bon.ref, bonCommande: bon.bc, nature: bon.natures,
    signataire: bon.signer, designations, retirees: bon.removed || [],
    quantites, lignes: payloadLines(bon.extras), sousLignes: subsPayload(bon.subs, lines),
  }
}

/* Lignes modèle / n° gardées : effacées (''), ou réécrites autrement que le parc. */
function subsPayload(subs = {}, lines) {
  const auto = Object.fromEntries(lines.filter(l => !l.free).map(l => [l.key, l.autoSub]))
  return Object.fromEntries(Object.entries(subs)
    .filter(([k, v]) => auto[k] !== undefined && typeof v === 'string' && v.trim() !== auto[k])
    .map(([k, v]) => [k, v.trim()]))
}

/* Quantité saisie : vide ou illisible vaut 1, la virgule française est admise. */
function qtyOf(v) {
  const n = Number(String(v ?? '').replace(',', '.').trim())
  return String(v ?? '').trim() && Number.isFinite(n) && n >= 0 ? n : 1
}

/** Lignes imprimées d'un bon libre : celles qui ont un libellé. */
export function freeBonLines(lignes = []) {
  return lignes
    .map((l, i) => ({ key: `l${i}`, text: l.label.trim(), qty: qtyOf(l.qty), free: true }))
    .filter(l => l.text)
}

/**
 * Réglages d'un bon libre (rendez-vous « autre ») : référence, BC, signataire,
 * puis autant de lignes « quantité + libellé » qu'il en faut.
 */
export function FreeBonFields({ value, onChange }) {
  const set = (k, v) => onChange(cur => ({ ...cur, [k]: v }))

  return (
    <>
      <div className="bi-bar-group bi-bar-group--sm">
        <label className="bi-bar-label">Référence</label>
        <input className="form-input form-input--plain" value={value.ref}
          onChange={e => set('ref', e.target.value)} placeholder="352/2025" />
      </div>

      <div className="bi-bar-group bi-bar-group--sm">
        <label className="bi-bar-label">BC</label>
        <input className="form-input form-input--plain" value={value.bc}
          onChange={e => set('bc', e.target.value)} placeholder="N° bon de commande" />
      </div>

      <div className="bi-bar-group">
        <label className="bi-bar-label">Nom du signataire</label>
        <input className="form-input form-input--plain" value={value.signer}
          onChange={e => set('signer', e.target.value)}
          placeholder="Responsable du site" />
      </div>

      <div className="bi-bar-group bi-bar-group--full">
        <span className="bi-bar-label">Lignes du bon</span>
        <div className="bi-desi-edit">
          <EditableLines rows={value.lignes} onChange={fn => onChange(cur => ({ ...cur, lignes: fn(cur.lignes) }))} />
        </div>
      </div>
    </>
  )
}

/**
 * Lignes saisies à la main (quantité + libellé) : tout le bon d'un rendez-vous
 * « autre », et les ajouts sur les autres bons. Chacune se modifie et se
 * retire librement.
 */
function EditableLines({ rows = [], onChange }) {
  const setLine = (i, k, v) => onChange(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const addLine = () => onChange(ls => [...(ls || []), { qty: '1', label: '' }])
  const removeLine = i => onChange(ls => ls.filter((_, j) => j !== i))
  return (
    <>
      {rows.map((l, i) => (
        <div key={i} className="bi-desi-edit-row">
          <input className="form-input form-input--plain bi-free-qty" inputMode="decimal"
            value={l.qty} onChange={e => setLine(i, 'qty', e.target.value)}
            placeholder="Qté" aria-label="Quantité" />
          <textarea className="form-input form-input--plain" rows={2}
            value={l.label} onChange={e => setLine(i, 'label', e.target.value)}
            placeholder="Libellé" aria-label="Libellé" />
          <button type="button" className="btn btn--ghost btn--sm"
            title="Retirer cette ligne" onClick={() => removeLine(i)}>
            <X size={13} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={addLine}>
          <Plus size={13} /> Ajouter une ligne
        </button>
      </div>
    </>
  )
}

/**
 * Rappel du titre de la visite, à l'écran seulement : il dit à qui prépare le
 * bon de quoi il s'agit, pour cocher la bonne nature. Il n'est pas imprimé —
 * le bon papier ne le porte pas.
 */
export function BonTitleReminder({ iv }) {
  if (!iv?.objet) return null
  return (
    <div className="bi-title-reminder">
      <span className="bi-title-reminder-label">Titre de la visite</span>
      <span className="bi-title-reminder-value">{iv.objet}</span>
    </div>
  )
}

/**
 * Les champs réglables d'un bon : partagés par la page d'un bon et par
 * l'édition groupée de la semaine, pour qu'un bon se règle partout pareil.
 */
export function BonFields({ value, onChange, lines }) {
  const set = (k, v) => onChange(cur => ({ ...cur, [k]: v }))
  const setCustom = fn => onChange(cur => ({ ...cur, custom: fn(cur.custom || {}) }))
  const toggleLine = key => onChange(cur => {
    const removed = cur.removed || []
    return { ...cur, removed: removed.includes(key) ? removed.filter(k => k !== key) : [...removed, key] }
  })
  const setQty = (key, v) => onChange(cur => ({ ...cur, qtys: { ...(cur.qtys || {}), [key]: v } }))
  const toggleNature = nid => onChange(cur => ({
    ...cur,
    natures: cur.natures.includes(nid) ? cur.natures.filter(n => n !== nid) : [...cur.natures, nid],
  }))

  return (
    <>
      <div className="bi-bar-group bi-bar-group--sm">
        <label className="bi-bar-label">Référence</label>
        <input className="form-input form-input--plain" value={value.ref}
          onChange={e => set('ref', e.target.value)} placeholder="352/2025" />
      </div>

      <div className="bi-bar-group bi-bar-group--sm">
        <label className="bi-bar-label">BC</label>
        <input className="form-input form-input--plain" value={value.bc}
          onChange={e => set('bc', e.target.value)} placeholder="N° bon de commande" />
      </div>

      <div className="bi-bar-group">
        <label className="bi-bar-label">Nom du signataire</label>
        <input className="form-input form-input--plain" value={value.signer}
          onChange={e => set('signer', e.target.value)}
          placeholder="Responsable du site" />
      </div>

      <div className="bi-bar-group bi-bar-group--full">
        <span className="bi-bar-label">Nature de l'intervention</span>
        <div className="bi-natures">
          {NATURES.map(n => {
            const on = value.natures.includes(n.id)
            return (
              <label key={n.id} className={`bi-nature${on ? ' bi-nature--on' : ''}`}>
                <input type="checkbox" checked={on} onChange={() => toggleNature(n.id)} />
                {n.label}
              </label>
            )
          })}
        </div>
      </div>

      <div className="bi-bar-group bi-bar-group--full">
        <span className="bi-bar-label">Désignation</span>
        <div className="bi-desi-edit">
          {lines.filter(l => !l.free).map(l => {
            const edited = l.text !== l.auto
            if (l.off) return (
              <div key={l.key} className="bi-desi-edit-row bi-desi-edit-row--off">
                <span className="bi-desi-off-text">{l.qtyInput !== '1' ? `${l.qty} × ` : ''}{l.text}</span>
                <button type="button" className="btn btn--ghost btn--sm"
                  title="Remettre cette ligne sur le bon" onClick={() => toggleLine(l.key)}>
                  <Undo2 size={13} /> Rétablir
                </button>
              </div>
            )
            return (
              <div key={l.key} className="bi-desi-edit-row">
                <input className="form-input form-input--plain bi-free-qty" inputMode="decimal"
                  value={l.qtyInput} onChange={e => setQty(l.key, e.target.value)}
                  placeholder="Qté" aria-label="Quantité" />
                <textarea className="form-input form-input--plain" rows={2}
                  value={l.text}
                  onChange={e => setCustom(c => ({ ...c, [l.key]: e.target.value }))} />
                <button type="button" className="btn btn--ghost btn--sm"
                  title="Retirer cette ligne du bon" onClick={() => toggleLine(l.key)}>
                  <X size={13} />
                </button>
                {edited && (
                  <button type="button" className="btn btn--ghost btn--sm"
                    title="Revenir au texte par défaut"
                    onClick={() => setCustom(c => { const n = { ...c }; delete n[l.key]; return n })}>
                    <RotateCcw size={13} />
                  </button>
                )}
              </div>
            )
          })}
          {/* Ajouts libres : une pièce remplacée, un déplacement… */}
          <EditableLines rows={value.extras || []}
            onChange={fn => onChange(cur => ({ ...cur, extras: fn(cur.extras || []) }))} />
        </div>
      </div>
    </>
  )
}

/**
 * Le document lui-même, sans la barre de réglages : partagé par la page d'un
 * bon et par l'impression groupée de la semaine.
 */
/**
 * Cellule du tableau modifiable sur place : un double-clic l'ouvre, Entrée
 * (Ctrl+Entrée pour un texte sur plusieurs lignes) ou un clic ailleurs
 * valide, Échap annule.
 */
function InlineEdit({ value, display, enabled, onCommit, multiline, small, inline, className }) {
  const [draft, setDraft] = useState(null)
  // `inline` : dans une phrase (modèle, n° de série), pas un bloc.
  const Box = inline ? 'span' : 'div'
  if (!enabled) return <Box className={className}>{display}</Box>
  if (draft === null) {
    return (
      <Box className={`${className || ''} bi-inline`} title="Double-cliquer pour modifier"
        onDoubleClick={() => setDraft(String(value ?? ''))}>
        {display}
      </Box>
    )
  }
  const commit = () => { onCommit(draft); setDraft(null) }
  const onKeyDown = e => {
    if (e.key === 'Escape') { e.preventDefault(); setDraft(null) }
    if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); commit() }
  }
  const Tag = multiline ? 'textarea' : 'input'
  return (
    <Tag autoFocus className={`bi-inline-input${small ? ' bi-inline-input--sm' : ''}${inline ? ' bi-inline-input--inline' : ''}`}
      rows={multiline ? 3 : undefined} inputMode={small ? 'decimal' : undefined}
      value={draft} onChange={e => setDraft(e.target.value)}
      onBlur={commit} onKeyDown={onKeyDown}
      onFocus={e => e.target.select()} />
  )
}

/**
 * Modifications faites depuis l'aperçu (double-clic), traduites dans les
 * réglages du bon : la ligne proposée, ajoutée ou libre visée par sa clé.
 */
export function lineEditor(setBon) {
  // Ligne saisie à la main : `l3` (bon libre) ou `xl3` (ajout sur un autre bon).
  const manual = key => {
    const m = /^(x?)l(\d+)$/.exec(key)
    return m && { list: m[1] ? 'extras' : 'lignes', i: Number(m[2]) }
  }
  const patchManual = (ref, fn) => setBon(cur => ({
    ...cur, [ref.list]: fn(cur[ref.list] || []),
  }))
  return {
    qty: (l, v) => {
      const ref = manual(l.key)
      if (ref) return patchManual(ref, ls => ls.map((x, j) => (j === ref.i ? { ...x, qty: v } : x)))
      setBon(cur => ({ ...cur, qtys: { ...(cur.qtys || {}), [l.key]: v } }))
    },
    text: (l, v) => {
      const ref = manual(l.key)
      if (ref) return patchManual(ref, ls => ls.map((x, j) => (j === ref.i ? { ...x, label: v } : x)))
      // Vide : retour au libellé proposé.
      setBon(cur => {
        const custom = { ...(cur.custom || {}) }
        if (v.trim()) custom[l.key] = v
        else delete custom[l.key]
        return { ...cur, custom }
      })
    },
    /* Ligne modèle / n° de série : réécrite (vide = effacée), ou rendue au
       parc (`null`). */
    sub: (l, v) => setBon(cur => {
      const subs = { ...(cur.subs || {}) }
      if (v === null || String(v).trim() === l.autoSub) delete subs[l.key]
      else subs[l.key] = String(v)
      return { ...cur, subs }
    }),
    remove: l => {
      const ref = manual(l.key)
      if (ref) return patchManual(ref, ls => ls.filter((_, j) => j !== ref.i))
      setBon(cur => ({ ...cur, removed: [...new Set([...(cur.removed || []), l.key])] }))
    },
  }
}

/**
 * Ligne « Modèle · N° de série » sous la désignation. Celle du parc par
 * défaut — un n° inconnu y laisse un blanc à compléter au stylo. Double-clic :
 * elle se réécrit entière ; ✕ : elle s'efface du bon (rétablissable à l'écran,
 * absente du papier).
 */
function SubLine({ l, onEdit }) {
  const auto = (
    <>
      Modèle : {l.model}
      <span className="bi-desi-sep">·</span>
      N° de série : {l.serial || <span className="bi-desi-blank" />}
      {l.posed && <><span className="bi-desi-sep">·</span>{l.posed.label} : {l.posed.ref}</>}
    </>
  )
  if (l.sub === '') {
    return onEdit ? (
      <button type="button" className="bi-sub-restore no-print" onClick={() => onEdit.sub(l, null)}
        title="Remettre la ligne modèle / n° de série">
        + Ligne modèle / n° de série
      </button>
    ) : null
  }
  return (
    <div className="bi-sub-row">
      <InlineEdit value={l.sub ?? l.autoSub} display={l.sub ?? auto} className="bi-desi-sn" multiline
        enabled={Boolean(onEdit)} onCommit={v => onEdit.sub(l, v)} />
      {onEdit && (
        <button type="button" className="bi-sub-remove no-print" title="Effacer cette ligne du bon"
          onClick={() => onEdit.sub(l, '')}>
          <X size={11} />
        </button>
      )}
    </div>
  )
}

export function BonDocument({ iv, company, reference, bc, signer, lines, onEdit }) {
  const id         = String(iv._id)
  const dateVisite = iv.completedDate || iv.scheduledDate
  const site       = iv.siteName || iv.site?.name
  const website    = String(company.website || '').replace(/^https?:\/\//, '')
  const ref        = reference

  return (
    <div className="bi-page">
      {/* En-tête : identité de l'émetteur à gauche, nature du document et
          destinataire à droite — la lecture du bon papier. */}
      <header className="bi-head">
        <div className="bi-issuer">
          <img src={companyLogoUrl(company.logo)} alt={company.name}
            className="bi-logo" crossOrigin="anonymous"
            onError={e => { e.target.src = '/logo-cardiolife.jpg' }} />
          <dl className="bi-issuer-info">
            {company.address && <div><dt>Adresse</dt><dd><Lines text={company.address} /></dd></div>}
            {company.city    && <div><dt>CP Ville</dt><dd>{company.city}</dd></div>}
            {company.phone   && <div><dt>Téléphone</dt><dd><Lines text={company.phone} /></dd></div>}
            {company.email   && <div><dt>E-mail</dt><dd><a href={`mailto:${company.email}`}>{company.email}</a></dd></div>}
            {website         && <div><dt>Site web</dt><dd><a href={`https://${website}`}>{website}</a></dd></div>}
          </dl>
        </div>

        <div className="bi-doc">
          <h1 className="bi-title">Bon d'intervention</h1>
          <div className="bi-recipient">
            <span className="bi-recipient-name">{iv.clientName || '—'}</span>
            {site && <span className="bi-recipient-site">{site}</span>}
          </div>
        </div>
      </header>

      {/* Références du document — colonne de gauche, comme sur le papier. */}
      <section className="bi-meta">
        <div className="bi-meta-line">
          <span className="bi-meta-label">Référence</span>
          <span className="bi-meta-value">{ref || `#${id.slice(-8).toUpperCase()}`}</span>
        </div>
        {bc && (
          <div className="bi-meta-line">
            <span className="bi-meta-label">BC</span>
            <span className="bi-meta-value">{bc}</span>
          </div>
        )}
        <div className="bi-meta-line">
          <span className="bi-meta-label">Date</span>
          <span className="bi-meta-value">{fmt(dateVisite)}</span>
        </div>
        {company.taxId && (
          <div className="bi-meta-line">
            <span className="bi-meta-label">MF</span>
            <span className="bi-meta-value">{company.taxId}</span>
          </div>
        )}
        {(iv.technicienName || iv.technicien?.fullName) && (
          <div className="bi-meta-line">
            <span className="bi-meta-label">Technicien</span>
            <span className="bi-meta-value">{iv.technicienName || iv.technicien?.fullName}</span>
          </div>
        )}
      </section>

      {/* Le corps du bon : une ligne par appareil intervenu. */}
      <table className="bi-table">
        <thead>
          <tr>
            <th className="bi-col-qty">Qté</th>
            <th>Désignation</th>
          </tr>
        </thead>
        <tbody>
          {lines.filter(l => !l.off).map(l => (
            <tr key={l.key} className={onEdit ? 'bi-row--editable' : undefined}>
              <td className="bi-col-qty">
                <InlineEdit value={l.qtyInput ?? String(l.qty ?? 1)} display={l.qty ?? 1}
                  enabled={Boolean(onEdit)} small onCommit={v => onEdit.qty(l, v)} />
              </td>
              <td className="bi-col-desi">
                <InlineEdit value={l.text} display={l.text} className="bi-desi" multiline
                  enabled={Boolean(onEdit)} onCommit={v => onEdit.text(l, v)} />
                {onEdit && (
                  <button type="button" className="bi-row-remove no-print"
                    title="Retirer cette ligne du bon" onClick={() => onEdit.remove(l)}>
                    <X size={12} />
                  </button>
                )}
                {/* Modèle et n° de série toujours imprimés, même si la
                    désignation a été retouchée. Un n° inconnu laisse une
                    ligne à compléter à la main sur place. Une ligne libre
                    (rendez-vous « autre ») ne vise pas d'appareil. */}
                {!l.free && <SubLine l={l} onEdit={onEdit} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Le cartouche que le client remplit : c'est lui qui donne sa valeur au
          bon — sans ce visa, rien n'atteste du passage. */}
      <table className="bi-table bi-table--visa">
        <thead>
          <tr>
            <th>Date de réception et visa</th>
            <th>Observation</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="bi-visa-cell">
              {signer && <span className="bi-visa-name">{signer}</span>}
            </td>
            <td className="bi-visa-cell" />
          </tr>
        </tbody>
      </table>

      <footer className="bi-footer">
        <Lines text={company.footer} className="bi-footer-line" />
      </footer>
    </div>
  )
}
