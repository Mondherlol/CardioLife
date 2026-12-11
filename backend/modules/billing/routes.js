const router = require('express').Router()
const ctrl   = require('./controller')
const { uploadBillingFile } = require('../../middleware/uploadBilling')
const { protect } = require('../../middleware/auth')
const { requireAnyToWrite } = require('../../middleware/access')
const { requireAdminOrSuperAdmin } = require('../../middleware/permissions')

/* Lecture : consulter ou gérer la facturation. Écriture : gérer seulement.
   Les réglages (taux, timbre, numérotation) restent aux administrateurs. */
router.use(protect)
router.use(requireAnyToWrite(['canViewBilling', 'canManageBilling'], ['canManageBilling']))

router.get('/settings', ctrl.getSettings)
router.put('/settings', requireAdminOrSuperAdmin, ctrl.updateSettings)
// Modèle des nouveaux devis / factures : réglable par qui gère la facturation.
router.put('/settings/defaults/:kind', ctrl.updateDocDefaults)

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
router.post('/documents',           ctrl.create)
router.get('/documents/:id',        ctrl.getById)
router.patch('/documents/:id',      ctrl.update)
router.delete('/documents/:id',     ctrl.remove)
router.post('/documents/:id/finalize',    ctrl.finalize)
router.post('/documents/:id/status',      ctrl.setStatus)
router.post('/documents/:id/convert',     ctrl.convert)
router.post('/documents/:id/credit-note', ctrl.credit)
router.post('/documents/:id/duplicate',   ctrl.duplicate)
router.post('/documents/:id/version',     ctrl.newVersion)
router.post('/documents/:id/reopen',      ctrl.reopen)
// Bons de livraison : depuis un devis / une facture, puis la livraison.
router.post('/documents/:id/delivery-note', ctrl.createDelivery)
router.post('/documents/:id/deliver',       ctrl.deliver)
router.post('/documents/:id/attachments', uploadBillingFile, ctrl.addAttachment)
router.get('/documents/:id/attachments/:attId', ctrl.getAttachment)
router.delete('/documents/:id/attachments/:attId', ctrl.removeAttachment)
router.post('/documents/:id/email',       ctrl.sendEmail)
router.get('/mail/status',                ctrl.mailStatus)
router.post('/documents/:id/payments',    ctrl.addPayment)
router.delete('/payments/:paymentId',     ctrl.deletePayment)

module.exports = router
