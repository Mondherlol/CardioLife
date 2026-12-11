require('dotenv').config()
const express = require('express')
const cors    = require('cors')
const path    = require('path')
const connectDB = require('./config/db')

const authRoutes        = require('./routes/auth')
const usersRoutes       = require('./routes/users')
const clientsRoutes     = require('./routes/clients')
const sitesRoutes       = require('./routes/sites')
const productsRoutes    = require('./routes/products')
const productCategoriesRoutes = require('./routes/productCategories')
const productItemsRoutes      = require('./routes/productItems')
const packsRoutes       = require('./routes/packs')
const contractsRoutes   = require('./routes/contracts')
const publicProductsRoutes = require('./routes/publicProducts')
const movementsRoutes       = require('./routes/movements')
const installationsRoutes   = require('./routes/installations')
const documentsRoutes       = require('./routes/documents')
const appSettingsRoutes     = require('./routes/appSettings')
const maintenanceRoutes     = require('./routes/maintenance')
const appointmentsRoutes    = require('./routes/appointments')
const controlsRoutes        = require('./routes/controls')
const formationsRoutes      = require('./routes/formations')
const interventionsRoutes   = require('./routes/interventions')
const replacementsRoutes    = require('./routes/replacements')
const profileRoutes         = require('./routes/profile')
const dashboardRoutes       = require('./routes/dashboard')
const todosRoutes           = require('./routes/todos')
const billingRoutes         = require('./modules/billing/routes')
const commerceRoutes        = require('./modules/commerce/routes')
const catalogPublicRoutes   = require('./modules/commerce/publicRoutes')

const app = express()

connectDB()

/* Derrière nginx, l'IP du visiteur arrive dans X-Forwarded-For. TRUST_PROXY=1
   la fait lire (limite de requêtes de l'API catalogue) ; sans proxy, ne pas le définir. */
if (process.env.TRUST_PROXY) {
  const v = process.env.TRUST_PROXY
  app.set('trust proxy', /^\d+$/.test(v) ? Number(v) : v)
}

/* API publique du catalogue, montée avant le CORS de l'application : elle a
   ses propres domaines autorisés (le site), et rien d'autre ne passe par elle. */
app.use('/api/catalog/v1', catalogPublicRoutes)

const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5174')
  .split(',')
  .map(o => o.trim())

app.use(cors({
  origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
  // Le navigateur ne lit que les en-têtes exposés : le nom du fichier
  // téléchargé et le compte d'images d'une archive en dépendent.
  exposedHeaders: ['Content-Disposition', 'X-Image-Count'],
}))
/* Les imports rejouent le fichier validé sous forme de lignes JSON. Un
   catalogue de quelques dizaines de fiches, descriptions comprises, dépasse
   largement les 100 ko admis par défaut. */
app.use(express.json({ limit: '10mb' }))
// Pièces jointes de facturation : jamais en accès libre (route authentifiée du module).
app.use('/uploads/billing', (req, res) => res.status(404).end())
app.use('/uploads', express.static(path.join(__dirname, 'uploads')))

app.use('/api/auth',         authRoutes)
app.use('/api/users',        usersRoutes)
app.use('/api/clients',      clientsRoutes)
app.use('/api/sites',        sitesRoutes)
app.use('/api/public/products', publicProductsRoutes)
app.use('/api/products',     productsRoutes)
app.use('/api/product-categories', productCategoriesRoutes)
app.use('/api/product-items',      productItemsRoutes)
app.use('/api/packs',        packsRoutes)
app.use('/api/contracts',    contractsRoutes)
app.use('/api/movements',     movementsRoutes)
app.use('/api/installations', installationsRoutes)
app.use('/api/documents',     documentsRoutes)
app.use('/api/app-settings',  appSettingsRoutes)
app.use('/api/maintenance',   maintenanceRoutes)
app.use('/api/appointments',  appointmentsRoutes)
app.use('/api/controls',      controlsRoutes)
app.use('/api/formations',     formationsRoutes)
app.use('/api/interventions',  interventionsRoutes)
app.use('/api/replacements',   replacementsRoutes)
app.use('/api/profile',        profileRoutes)
app.use('/api/dashboard',      dashboardRoutes)
app.use('/api/todos',          todosRoutes)
// Suivi d'ouverture des emails : public, la messagerie du client n'est pas connectée.
app.use('/api/mail-open',      require('./modules/billing/tracking').router)
app.use('/api/billing',        billingRoutes)
app.use('/api/commerce',       commerceRoutes)

app.use((err, req, res, next) => {
  console.error(err.stack)
  res.status(500).json({ message: 'Erreur serveur interne.' })
})

const PORT = process.env.PORT || 5000
const server = app.listen(PORT, () => console.log(`API CardioTrack démarrée sur le port ${PORT}`))

// Contrats échus : renouvellement automatique, expiration, résiliation à date.
require('./utils/contractRenewal').startRenewalScheduler()
// Node coupe une requête au bout de 5 min. Envoyer une sauvegarde de plusieurs
// centaines de Mo pour la restaurer peut prendre plus longtemps.
server.requestTimeout = 60 * 60 * 1000
