const mongoose = require('mongoose')
const { Schema } = mongoose

const rapportSchema = new Schema({
  dae:          { type: String, enum: ['conforme','non_conforme','remplace',''],    default: '' },
  armoire:      { type: String, enum: ['conforme','non_conforme','remplace',''],    default: '' },
  signaletique: { type: String, enum: ['conforme','non_conforme','remplace',''],    default: '' },
  batterie:     { type: String, enum: ['conforme','non_conforme','remplacee',''],   default: '' },
  electrodes:   { type: String, enum: ['conformes','non_conformes','remplacees',''],default: '' },
  observations: { type: String, trim: true },
  dateVisite:   Date,
}, { _id: false })

/**
 * Fiche de contrôle d'UN appareil, calquée sur la checklist papier de
 * maintenance des consommables DAE.
 *
 * Une visite couvre souvent plusieurs DAE du même site : l'intervention en
 * porte donc une liste (`fiches`), une par appareil contrôlé, identifiée par
 * `dea` (l'_id du sous-document dans `Site.deas`).
 *
 * Les points de contrôle sont des booléens à trois états : `true` conforme,
 * `false` non conforme, `undefined` pas encore vérifié. Un champ non renseigné
 * ne doit pas se lire comme un défaut.
 */
const ficheSchema = new Schema({
  // Appareil concerné. `null` sur les fiches d'avant les visites multi-DAE.
  dea:                 { type: Schema.Types.ObjectId },
  deaLabel:            { type: String, trim: true },
  /* Visite d'installation : appareil prévu mais finalement pas posé (site pas
     prêt, mauvais modèle livré…). Il reste « à installer », toujours réservé. */
  nonPose:             { type: Boolean },
  nonPoseMotif:        { type: String, trim: true },

  serialNumber:       { type: String, trim: true },
  emplacement:         { type: String, trim: true },
  signaletique:        { type: String, trim: true },

  /* ── Batterie ── */
  batteriePeremption:  Date,
  batteriePct:         { type: Number, min: 0, max: 100 },
  // Absence de détérioration ou de corrosion.
  batterieEtat:        { type: Boolean },
  batterieRemplacee:   { type: Boolean },
  // Pièce effectivement montée : « remplacée » sans dire laquelle ne se
  // rapproche d'aucun mouvement de stock.
  batterieRemplaceeRef: { type: String, trim: true },
  batterieNote:        { type: String, trim: true },

  /* ── Électrodes ── */
  // Deux jeux distincts sur la checklist : adulte (A) et pédiatrique (P).
  electrodesPeremptionAdulte:     Date,
  electrodesPeremptionPediatrique: Date,
  // Intégrité de l'emballage hermétique.
  electrodesEmballage:  { type: Boolean },
  // Présence des électrodes adaptées aux besoins du site.
  electrodesAdaptees:   { type: Boolean },
  electrodesType:       { type: String, enum: ['capteur_rcp', 'sans_capteur_rcp', 'universelle', ''], default: '' },
  electrodesRemplacees: { type: Boolean },
  electrodesRemplaceesRef: { type: String, trim: true },
  electrodesPct:        { type: Number, min: 0, max: 100 },
  electrodesNote:       { type: String, trim: true },

  /* ── Kit de secours ── */
  kitGants:      { type: Boolean },
  kitCiseaux:    { type: Boolean },
  kitRasoir:     { type: Boolean },
  kitMasque:     { type: Boolean },
  kitCompresses: { type: Boolean },
  kitRemplace:   { type: Boolean },
  kitRemplaceRef: { type: String, trim: true },

  /* ── État général du DAE ── */
  voyantVert:      { type: Boolean },
  autotests:       { type: Boolean },
  // Armoire accessible et correctement signalée (ex-« boîtier »).
  armoire:         { type: String, trim: true },
  armoireAccessible: { type: Boolean },
  /* ── Armoire : modèle et piles de l'alarme ──
     Les armoires sont sonores, leurs piles font partie du contrôle. Le modèle
     relevé et l'état des piles remontent sur le DAE du parc. */
  armoireModele:          { type: String, trim: true },
  // Piles de l'alarme : true en état de marche, false à remplacer.
  armoirePiles:           { type: Boolean },
  armoirePilesRemplacees: { type: Boolean },
  armoirePilesNote:       { type: String, trim: true },
  /* Armoire changée pendant la visite : à la clôture, l'ancienne sort du parc
     hors service et la nouvelle, de ce modèle, est posée sur le DAE. */
  armoireRemplacee:       { type: Boolean },
  armoireRemplaceeModele: { type: String, trim: true },

  /* ── Suivi documentaire ── */
  dernierControle:  Date,
  prochainControle: Date,

  observation:         { type: String, trim: true },
  photos:              { type: [String], default: [] },
  dateReception:       Date,
  visa:                { type: String, trim: true },
  observationGenerale: { type: String, trim: true },
}, { _id: false })

const historySchema = new Schema({
  action:   { type: String },
  user:     { type: Schema.Types.ObjectId, ref: 'User' },
  userName: { type: String },
  date:     { type: Date, default: Date.now },
  details:  { type: String },
}, { _id: false })

/* Natures d'intervention du bon signé par le client. */
const BON_NATURES = [
  '', 'controle_semestriel', 'controle_annuel',
  'remplacement_consommables', 'installation', 'formation', 'hors_delai',
]

const interventionSchema = new Schema({
  client:     { type: Schema.Types.ObjectId, ref: 'Client' },
  clientName: { type: String, trim: true },

  // Site visité. Les contrôles générés par un contrat portent sur le site
  // entier ; ceux planifiés depuis un appareil précisent en plus `installation`.
  site:       { type: Schema.Types.ObjectId, ref: 'Site', index: true },
  siteName:   { type: String, trim: true },

  // _id du DEA concerné dans `Site.deas` (le parc n'a plus de collection propre).
  installation: { type: Schema.Types.ObjectId },
  installationSnap: {
    deviceType:   String,
    serialNumber: String,
    address:      String,
    location:     String,
  },

  technicien:     { type: Schema.Types.ObjectId, ref: 'User' },
  technicienName: { type: String, trim: true },

  // Type de visite : contrôle issu d'un contrat (semestriel/annuel), contrôle
  // hors contrat (planifié à la main), ou intervention ponctuelle — un
  // remplacement, un dépannage. L'intervention suit la même checklist mais ne
  // vaut pas contrôle : elle ne compte jamais comme échéance du site.
  // `installation` : pose de DAE réservés, sur le même circuit (voir
  // utils/visitTypes) — elle non plus ne vaut jamais contrôle.
  controlType:   { type: String, enum: ['semestriel','annuel','hors_contrat','intervention','installation'], default: 'hors_contrat' },
  /* DAE visés (`_id` dans `Site.deas`). Une installation porte sur des
     appareils précis, pas sur tout le parc du site, qui peut en compter
     d'autres. Vide pour les autres visites. */
  targets:       { type: [Schema.Types.ObjectId], default: undefined, index: true },
  // Objet d'une intervention (« Changement batterie + piles d'armoire »).
  objet:         { type: String, trim: true },
  contract:      { type: Schema.Types.ObjectId, ref: 'Contract' },

  status:        { type: String, enum: ['planifie','en_cours','termine'], default: 'planifie' },
  scheduledDate: Date,
  /* Heure d'arrivée sur site, posée par « Démarrer l'intervention ». Tant
     qu'elle est vide la checklist se consulte mais ne se saisit pas : une
     visite ne commence pas parce qu'on a ouvert l'écran. */
  startedAt:     Date,
  /* Date déplacée à la main (fiche client). Le calendrier du contrat ne la
     réaligne plus : une reprise de parc ancien vaut mieux que la règle. */
  manualDate:    { type: Boolean, default: false },
  /* Contrôle du contrat que le client ne veut pas encore caler (« rappelez-
     moi », site fermé…). Il ne se supprime pas — il reste dû — mais quitte le
     calendrier pour la liste « En attente de planification ». Le programmer
     l'en fait sortir. */
  enAttente:     { type: Boolean, default: false, index: true },
  attenteSince:  Date,
  attenteMotif:  { type: String, trim: true },
  completedDate: Date,

  rapport:  { type: rapportSchema, default: () => ({}) },

  /* Une fiche par appareil contrôlé pendant la visite. */
  fiches:   { type: [ficheSchema], default: [] },
  /* Miroir de `fiches[0]`, tenu à jour à chaque enregistrement : les lectures
     historiques (impression, exports) continuent de fonctionner telles quelles. */
  fiche:    { type: ficheSchema,   default: () => ({}) },

  /* Ce qui vaut pour la visite entière, quel que soit le nombre d'appareils. */
  visite: {
    dateReception:       Date,
    visa:                { type: String, trim: true },
    observationGenerale: { type: String, trim: true },
  },

  /**
   * Sort de la formation des agents, tranché pendant la visite.
   *
   * Le technicien est le seul à savoir si la séance a réellement eu lieu ce
   * jour-là. La séance elle-même vit dans `Formation` — ce bloc en garde la
   * trace côté rapport, qui doit rester lisible même si la formation est
   * modifiée ou supprimée plus tard.
   */
  formation: {
    etat:      { type: String, enum: ['', 'effectuee', 'reportee'], default: '' },
    // Date de réalisation, ou date à laquelle la séance est reportée.
    date:      Date,
    formation: { type: Schema.Types.ObjectId, ref: 'Formation' },
    titre:     { type: String, trim: true },
    note:      { type: String, trim: true },
  },

  /**
   * Bon d'intervention — le document que le client signe en fin de visite.
   *
   * Il ne redit pas la checklist : il atteste qu'une intervention a eu lieu,
   * de quelle nature, et que le client l'a constatée. La nature est déclarée
   * ici plutôt que déduite du `controlType`, qui ne connaît ni les poses ni les
   * remplacements de consommables.
   */
  bon: {
    // Numéro du bon tel qu'il figure sur le papier (« 352/2025 »). Saisi à la
    // main : la numérotation est tenue hors application et doit pouvoir suivre
    // celle du carnet en cours.
    reference:  { type: String, trim: true },
    // Numéro du bon de commande du client, imprimé en tête du bon.
    bonCommande: { type: String, trim: true },
    // Plusieurs natures sur un même passage : une pose se double souvent d'une
    // formation. Les anciens bons, enregistrés en texte, se relisent en tableau.
    nature:     { type: [{ type: String, enum: BON_NATURES }], default: [] },
    signataire: { type: String, trim: true },
    signedAt:   Date,
    // Désignations retouchées à la main, par ligne du tableau
    // (« <nature>|<appareil> »). Une ligne absente garde le texte par défaut.
    designations: { type: Map, of: String, default: undefined },
    // Lignes proposées mais retirées du bon (mêmes clés que `designations`).
    retirees:     { type: [String], default: undefined },
    // Quantités retouchées, mêmes clés. Une ligne absente vaut 1.
    quantites:    { type: Map, of: Number, default: undefined },
    /* Ligne « Modèle : … · N° de série : … » sous la désignation, réécrite à
       la main, par ligne (mêmes clés que `designations`). Texte vide : ligne
       effacée du bon. Absente : celle du parc. */
    sousLignes:   { type: Map, of: String, default: undefined },
    // Lignes ajoutées à la main (quantité + libellé), imprimées après les autres.
    lignes:       {
      type: [{ _id: false, qty: { type: Number, min: 0 }, label: { type: String, trim: true } }],
      default: undefined,
    },
  },

  /* Rapport PDF rangé dans les documents du client à la clôture. Une
     nouvelle clôture après correction remplace ce fichier, sans doublon. */
  rapportDocument: { type: Schema.Types.ObjectId, ref: 'Document' },
  // Bon d'intervention rangé dans les documents du client (dernière version).
  bonDocument:     { type: Schema.Types.ObjectId, ref: 'Document' },

  history:  { type: [historySchema], default: [] },
  notes:    { type: String, trim: true },
  createdBy:{ type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true })

interventionSchema.index({ technicien: 1, scheduledDate: -1 })
interventionSchema.index({ client: 1, scheduledDate: -1 })
interventionSchema.index({ status: 1 })

module.exports = mongoose.model('Intervention', interventionSchema)
module.exports.BON_NATURES = BON_NATURES
