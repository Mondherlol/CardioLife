import { forwardRef } from 'react'
import { companyLogoUrl } from '../../api/appSettings'
import { KIND_TITLES } from '../../api/billing'
import { formatAmount, formatDate } from '../../lib/money'
import './DocumentSheet.css'

/**
 * Devis, facture ou avoir à la géométrie d'une feuille A4.
 *
 * Source unique de l'aperçu à l'écran, de l'impression et du PDF : ce qu'on
 * voit est ce qui part chez le client.
 *
 * Un document finalisé s'affiche avec ses coordonnées figées (`doc.customer`,
 * `doc.company`). Un brouillon n'en a pas encore : on les reconstitue depuis
 * le client et les réglages courants, tels qu'ils seraient figés maintenant.
 */

function formatClientAddress(a = {}) {
  return [a.street, [a.city, a.governorate].filter(Boolean).join(', ')].filter(Boolean).join('\n')
}

/** Coordonnées affichées, figées ou reconstituées. */
export function sheetParties(doc, appCompany, billingSettings) {
  const company = doc.company?.name ? doc.company : {
    ...(appCompany || {}),
    bankDetails: billingSettings?.bankDetails || '',
  }
  let customer = doc.customer?.name ? doc.customer : null
  if (!customer) {
    const c = typeof doc.client === 'object' && doc.client ? doc.client : {}
    const b = c.billing || {}
    const contact = c.contacts?.[0]
    const site = typeof doc.site === 'object' && doc.site ? doc.site : null
    customer = {
      name: b.legalName || c.name || doc.clientName || '',
      address: b.address || formatClientAddress(c.address),
      taxId: b.taxId || '',
      email: b.email || contact?.email || '',
      phone: contact?.phone || '',
      contact: contact?.name || '',
      vatExempt: !!doc.vatExempt,
      exemptionRef: doc.vatExempt ? (b.exemptionRef || '') : '',
      siteName: site && site.name !== c.name ? site.name : '',
      siteAddress: site ? formatClientAddress(site.address) : '',
    }
  }
  return { company, customer }
}

const pct = n => `${String(n).replace('.', ',')} %`

/* Champs saisis sur plusieurs lignes (adresse, téléphones) ramenés à une seule :
   l'en-tête doit rester compact. */
const oneLine = (...parts) => parts
  .flatMap(p => String(p || '').split(/\r?\n/))
  .map(s => s.trim()).filter(Boolean)

const DocumentSheet = forwardRef(function DocumentSheet({ doc, company, customer }, ref) {
  const kind   = doc.kind
  const t      = doc.totals || {}
  const items  = (doc.lines || []).filter(l => l.type === 'item')
  const hasDiscount = items.some(l => l.discountPct > 0)
  /* Le taux s'affiche à côté de « Remise » quand il n'y en a qu'un : remise
     globale en %, ou un même % sur toutes les lignes remisées. Un montant
     fixe, ou des taux mélangés, n'en ont pas. */
  const lineRates = [...new Set(items.filter(l => l.discountPct > 0).map(l => l.discountPct))]
  const discountRate = doc.globalDiscountAmount > 0 ? null
    : doc.globalDiscountPct > 0 ? (lineRates.length ? null : doc.globalDiscountPct)
      : lineRates.length === 1 ? lineRates[0] : null
  const isDraft     = doc.status === 'draft'
  const isCancelled = doc.status === 'cancelled'
  // Bon de livraison : prix imprimés seulement s'il est « chiffré ».
  const isBL   = kind === 'deliveryNote'
  const priced = !isBL || !!doc.showPrices
  const cols   = priced ? (hasDiscount ? 6 : 5) : 2
  // Devis arrêté au total HT : ni TVA, ni timbre, ni TTC dans les totaux.
  const htOnly = kind === 'quote' && doc.showTaxTotals === false
  const words  = htOnly ? doc.amountInWordsHT && `${doc.amountInWordsHT} hors taxes` : doc.amountInWords
  const totalQty = items.reduce((s, l) => s + (Number(l.quantity) || 0), 0)

  const wordsIntro = {
    quote:      'Arrêté le présent devis à la somme de',
    invoice:    'Arrêtée la présente facture à la somme de',
    creditNote: 'Arrêté le présent avoir à la somme de',
  }[kind]

  const meta = [
    { label: 'Date', value: formatDate(doc.issueDate) },
    kind === 'invoice'    && { label: 'Échéance', value: formatDate(doc.dueDate) },
    kind === 'quote'      && { label: 'Valable jusqu\'au', value: formatDate(doc.validUntil) },
    kind === 'creditNote' && doc.sourceInvoice?.number && { label: 'Facture d\'origine', value: doc.sourceInvoice.number },
    isBL && doc.sourceQuote?.number && { label: 'Devis', value: doc.sourceQuote.number },
    isBL && doc.sourceInvoice?.number && { label: 'Facture', value: doc.sourceInvoice.number },
    doc.reference         && { label: 'Bon de commande', value: doc.reference },
  ].filter(Boolean)

  return (
    <div className="ds-sheet" ref={ref}>
      {/* ── En-tête : logo à gauche, nature, numéro et dates à droite ── */}
      <header className="ds-header">
        <img className="ds-logo" src={companyLogoUrl(company.logo)} alt={company.name || ''} crossOrigin="anonymous" />

        <div className="ds-title-block">
          <div className={`ds-title${isBL ? ' ds-title--long' : ''}`}>{KIND_TITLES[kind]}</div>
          <div className="ds-number">{doc.number ? `N° ${doc.number}` : 'Numéro attribué à la finalisation'}</div>
          <dl className="ds-meta">
            {meta.map(m => (
              <div key={m.label} className="ds-meta-row"><dt>{m.label}</dt><dd>{m.value}</dd></div>
            ))}
          </dl>
        </div>
      </header>

      {/* ── Société (avec son règlement) à gauche, destinataire à droite ── */}
      <section className="ds-parties">
        <div className="ds-party ds-party--company">
          <div className="ds-party-name">{company.name}</div>
          {(company.address || company.city) && <div>{oneLine(company.address, company.city).join(', ')}</div>}
          {company.phone && <div>Tél. {oneLine(company.phone).join(' · ')}</div>}
          {(company.email || company.website) && (
            <div>{[company.email, company.website].filter(Boolean).join(' · ')}</div>
          )}
          {company.taxId && <div className="ds-party-strong">MF : {company.taxId}</div>}
          {!['creditNote', 'deliveryNote'].includes(kind) && company.bankDetails && (
            <div className="ds-bank">
              <div className="ds-label">Règlement</div>
              <div className="ds-pre">{company.bankDetails}</div>
            </div>
          )}
        </div>

        <div className="ds-party ds-party--client">
          <div className="ds-label">{{ quote: 'Destinataire', deliveryNote: 'Livré à' }[kind] || 'Facturé à'}</div>
          <div className="ds-party-name">{customer.name}</div>
          {customer.address && <div>{oneLine(customer.address).join(', ')}</div>}
          {customer.taxId && <div className="ds-party-strong">MF : {customer.taxId}</div>}
          {customer.contact && <div>À l'attention de {customer.contact}</div>}
          {[customer.phone, customer.email].filter(Boolean).length > 0 && (
            <div>{[customer.phone, customer.email].filter(Boolean).join(' · ')}</div>
          )}
          {(customer.siteName || customer.siteAddress) && (
            <div className="ds-site">
              <span>{isBL ? 'Lieu de livraison' : 'Site d\'intervention'}</span>
              {[customer.siteName, customer.siteAddress?.split('\n').join(', ')].filter(Boolean).join(' — ')}
            </div>
          )}
        </div>
      </section>
      {doc.subject && (
        <div className="ds-subject"><span>Objet :</span> {doc.subject}</div>
      )}

      {/* ── Lignes ── */}
      <table className="ds-lines">
        <thead>
          <tr>
            <th className="ds-col-label">Désignation</th>
            <th className="ds-num">{isBL ? 'Qté livrée' : 'Qté'}</th>
            {priced && <>
              <th className="ds-num">P.U. HT</th>
              {hasDiscount && <th className="ds-num">Remise</th>}
              <th className="ds-num">TVA</th>
              <th className="ds-num">Total HT</th>
            </>}
          </tr>
        </thead>
        <tbody>
          {(doc.lines || []).map((l, i) => {
            if (l.type === 'section') {
              return (
                <tr key={i} className="ds-row-section">
                  <td colSpan={cols}>{l.label}</td>
                </tr>
              )
            }
            if (l.type === 'text') {
              return (
                <tr key={i} className="ds-row-text">
                  <td colSpan={cols}>
                    {l.label}
                    {l.description && <div className="ds-pre ds-desc">{l.description}</div>}
                  </td>
                </tr>
              )
            }
            return (
              <tr key={i} className="ds-row-item">
                <td className="ds-col-label">
                  <div className="ds-item-label">
                    {l.reference && <span className="ds-ref">{l.reference}</span>}
                    {l.label}
                  </div>
                  {l.description && <div className="ds-pre ds-desc">{l.description}</div>}
                  {l.serials?.length > 0 && (
                    <div className="ds-serials">N° de série : {l.serials.join(' · ')}</div>
                  )}
                </td>
                <td className="ds-num">
                  {String(l.quantity).replace('.', ',')}{l.unit ? ` ${l.unit}` : ''}
                </td>
                {priced && <>
                  <td className="ds-num">{formatAmount(l.unitPrice)}</td>
                  {hasDiscount && <td className="ds-num">{l.discountPct ? pct(l.discountPct) : '—'}</td>}
                  <td className="ds-num">{customer.vatExempt ? 'Exo.' : pct(l.taxRate)}</td>
                  <td className="ds-num ds-strong">{formatAmount(l.totalHT)}</td>
                </>}
              </tr>
            )
          })}
          {items.length === 0 && (
            <tr><td colSpan={cols} className="ds-empty">Aucune ligne.</td></tr>
          )}
        </tbody>
      </table>

      {!priced && items.length > 0 && (
        <div className="ds-qty-total">Total : <strong>{String(totalQty).replace('.', ',')}</strong> article{totalQty > 1 ? 's' : ''}</div>
      )}

      {/* ── Totaux ── */}
      {priced && <section className="ds-bottom">
        <table className="ds-totals">
          <tbody>
            {t.discountTotal > 0 && (
              <>
                <tr><th>Total HT brut</th><td>{formatAmount(t.subtotalHT)}</td></tr>
                <tr><th>Remise{discountRate ? ` (${pct(discountRate)})` : ''}</th><td>− {formatAmount(t.discountTotal)}</td></tr>
              </>
            )}
            {htOnly ? (
              <tr className="ds-totals-grand">
                <th>Total HT</th>
                <td>{formatAmount(t.netHT)} <small>DT</small></td>
              </tr>
            ) : <>
            <tr className="ds-totals-strong"><th>Total HT</th><td>{formatAmount(t.netHT)}</td></tr>
            {(t.taxes || []).map(x => (
              <tr key={x.rate}>
                <th>
                  {x.rate ? `TVA ${pct(x.rate)}` : 'TVA'}
                  <span className="ds-base"> sur {formatAmount(x.base)}</span>
                </th>
                <td>{formatAmount(x.amount)}</td>
              </tr>
            ))}
            {t.stampDuty > 0 && <tr><th>Timbre fiscal</th><td>{formatAmount(t.stampDuty)}</td></tr>}
            <tr className="ds-totals-grand">
              <th>{kind === 'creditNote' ? 'Total avoir TTC' : 'Net à payer TTC'}</th>
              <td>{formatAmount(t.totalTTC)} <small>DT</small></td>
            </tr>
            </>}
          </tbody>
        </table>
      </section>}

      {/* ── Arrêté en lettres, puis signature ── */}
      <section className="ds-closing">
        {wordsIntro && (
          <p className="ds-words">
            {wordsIntro} : <strong>{words || '—'}</strong>
          </p>
        )}
        {htOnly && !customer.vatExempt && (
          <p className="ds-note">Prix exprimés hors taxes, TVA en sus au taux indiqué.</p>
        )}
        {priced && customer.vatExempt && (
          <p className="ds-note">
            Exonéré de TVA{customer.exemptionRef ? ` — attestation n° ${customer.exemptionRef}` : ''}.
          </p>
        )}
      </section>

      {(doc.notes || doc.terms) && (
        <section className="ds-texts">
          {doc.notes && <div className="ds-pre">{doc.notes}</div>}
          {doc.terms && <div className="ds-pre ds-terms">{doc.terms}</div>}
        </section>
      )}

      <section className="ds-signatures">
        {kind === 'quote'
          ? <div className="ds-sign">Bon pour accord<small>Date, cachet et signature du client</small></div>
          : isBL
            ? (
              <div className="ds-sign">
                Reçu par le client
                <small>
                  {doc.receivedBy || doc.deliveredAt
                    ? [doc.receivedBy, doc.deliveredAt && `le ${formatDate(doc.deliveredAt)}`].filter(Boolean).join(', ')
                    : 'Nom, date, cachet et signature'}
                </small>
              </div>
            )
            : <div />}
        <div className="ds-sign">Le Service Commercial</div>
      </section>
      {/* Repousse le pied en bas de feuille, en gardant toujours un écart. */}
      <div className="ds-spacer" />
      {company.footer && <footer className="ds-footer ds-pre">{company.footer}</footer>}

      {/* Filigrane par-dessus tout le contenu, très léger : il marque le document sans gêner la lecture. */}
      {(isDraft || isCancelled) && (
        <div className="ds-watermark" aria-hidden="true">{isDraft ? 'BROUILLON' : isBL ? 'ANNULÉ' : 'ANNULÉE'}</div>
      )}
    </div>
  )
})

export default DocumentSheet
