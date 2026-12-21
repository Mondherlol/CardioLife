const router = require('express').Router()
const ctrl   = require('./controller')
const { uploadBillingFile } = require('../../middleware/uploadBilling')
const { protect } = require('../../middleware/auth')
const { requireAnyToWrite } = require('../../middleware/access')
const { requireAdminOrSuperAdmin } = require('../../middleware/permissions')
const { invoicesOnly, byBodyKind, byParamKind, byDocKind } = require('./invoiceGuard')

/* Lecture : consulter ou gérer la facturation. Écriture : gérer les devis, ou
   gérer les factures — chaque action vérifie ensuite lequel des deux elle
   demande (voir invoiceGuard). Les réglages (taux, timbre, numérotation)
   restent aux administrateurs. */
router.use(protect)
router.use(requireAnyToWrite(
  ['canViewBilling', 'canManageBilling', 'canManageInvoices'],
  ['canManageBilling', 'canManageInvoices'],
))

router.get('/settings', ctrl.getSettings)
router.put('/settings', requireAdminOrSuperAdmin, ctrl.updateSettings)
// Modèle des nouveaux documents : réglable par qui gère ce type de document.
router.put('/settings/defaults/:kind', byParamKind, ctrl.updateDocDefaults)

router.get('/clients',              ctrl.lookupClients)
router.post('/clients',             ctrl.quickCreateClient)
router.post('/clients/:id/sites',   ctrl.quickCreateSite)
router.post('/clients/:id/contacts', ctrl.addClientContact)
router.get('/clients/:id',          ctrl.clientContext)
router.put('/clients/:id/billing',  ctrl.updateClientBilling)
router.get('/catalog',              ctrl.catalog)
// Exemplaires en stock d'un produit : n° de série à livrer.
router.get('/stock-items',          ctrl.stockItems)

router.get('/prospects',                 ctrl.listProspects)
router.post('/prospects/:id/convert',    ctrl.convertProspect)
router.delete('/prospects/:id',          ctrl.deleteProspect)

router.get('/stats',                ctrl.stats)
router.post('/preview',             ctrl.preview)
router.get('/documents',            ctrl.list)
router.post('/documents',           byBodyKind, ctrl.create)
router.get('/documents/:id',        ctrl.getById)
router.patch('/documents/:id',      byDocKind, ctrl.update)
router.delete('/documents/:id',     byDocKind, ctrl.remove)
router.post('/documents/:id/finalize',    byDocKind, ctrl.finalize)
router.post('/documents/:id/status',      byDocKind, ctrl.setStatus)
// Devis ou BL → facture : le résultat est une facture.
router.post('/documents/:id/convert',     invoicesOnly, ctrl.convert)
router.post('/documents/:id/credit-note', invoicesOnly, ctrl.credit)
router.post('/documents/:id/duplicate',   byDocKind, ctrl.duplicate)
router.post('/documents/:id/version',     byDocKind, ctrl.newVersion)
router.post('/documents/:id/reopen',      byDocKind, ctrl.reopen)
// Bons de livraison : depuis un devis / une facture, puis la livraison.
router.post('/documents/:id/delivery-note', byBodyKind, ctrl.createDelivery)
router.post('/documents/:id/deliver',       byDocKind, ctrl.deliver)
router.post('/documents/:id/attachments', byDocKind, uploadBillingFile, ctrl.addAttachment)
router.get('/documents/:id/attachments/:attId', ctrl.getAttachment)
router.delete('/documents/:id/attachments/:attId', byDocKind, ctrl.removeAttachment)
router.post('/documents/:id/email',       byDocKind, ctrl.sendEmail)
router.get('/mail/status',                ctrl.mailStatus)
// Encaissements : sur les factures.
router.post('/documents/:id/payments',    invoicesOnly, ctrl.addPayment)
router.delete('/payments/:paymentId',     invoicesOnly, ctrl.deletePayment)

module.exports = router
