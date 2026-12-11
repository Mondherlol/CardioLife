/**
 * Vocabulaire du module Facturation.
 *
 * Une seule collection (`SalesDocument`) porte devis, factures et avoirs : les
 * lignes, les calculs et l'historique sont communs, et transformer un devis en
 * facture revient à recopier un document dans un autre `kind`.
 */

const KINDS = ['quote', 'invoice', 'creditNote', 'deliveryNote']

const KIND_LABELS = {
  quote:      'Devis',
  invoice:    'Facture',
  creditNote: 'Avoir',
  deliveryNote: 'Bon de livraison',
}

/* Statuts par type de document. `draft` est le seul état modifiable : tout
   document finalisé est figé (numéro, montants, coordonnées du client). */
const STATUSES = {
  // `replaced` : une nouvelle version finalisée l'a remplacé.
  quote:      ['draft', 'sent', 'accepted', 'refused', 'invoiced', 'replaced'],
  invoice:    ['draft', 'issued', 'partial', 'paid', 'cancelled'],
  creditNote: ['draft', 'issued'],
  // Bon de livraison : préparé (à livrer), puis livré — c'est là que le stock sort.
  deliveryNote: ['draft', 'pending', 'delivered', 'cancelled'],
}

const ALL_STATUSES = [...new Set(Object.values(STATUSES).flat())]

const STATUS_LABELS = {
  draft:     'Brouillon',
  sent:      'Envoyé',
  accepted:  'Accepté',
  refused:   'Refusé',
  invoiced:  'Facturé',
  issued:    'Émise',
  partial:   'Partiellement payée',
  paid:      'Payée',
  cancelled: 'Annulée',
  replaced:  'Remplacé',
  pending:   'À livrer',
  delivered: 'Livré',
}

/* Transitions de statut autorisées hors validation (la validation, elle, a sa
   propre porte : elle numérote). */
const TRANSITIONS = {
  quote: {
    sent:     ['accepted', 'refused'],
    accepted: ['sent', 'refused'],
    refused:  ['sent', 'accepted'],
  },
  // Le statut d'une facture émise découle de ses règlements (services/payments).
  invoice: {},
  creditNote: {},
  // « Livré » a sa propre porte (sortie de stock) ; un BL à livrer peut s'annuler.
  deliveryNote: { pending: ['cancelled'] },
}

const LINE_TYPES = ['item', 'section', 'text']

module.exports = {
  KINDS, KIND_LABELS, STATUSES, ALL_STATUSES, STATUS_LABELS, TRANSITIONS, LINE_TYPES,
}
