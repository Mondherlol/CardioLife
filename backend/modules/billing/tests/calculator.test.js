const test   = require('node:test')
const assert = require('node:assert/strict')
const { computeDocument } = require('../services/calculator')

const item = (quantity, unitPrice, taxRate = 19, discountPct = 0) =>
  ({ type: 'item', quantity, unitPrice, taxRate, discountPct })

test('une ligne simple : HT, TVA 19 %, timbre', () => {
  const { totals } = computeDocument({ lines: [item(2, 1500000)], stampDuty: 1000 })
  assert.equal(totals.subtotalHT, 3000000)
  assert.equal(totals.netHT, 3000000)
  assert.deepEqual(totals.taxes, [{ rate: 19, base: 3000000, amount: 570000 }])
  assert.equal(totals.totalTTC, 3000000 + 570000 + 1000)
})

test('ventilation par taux, du plus élevé au plus bas', () => {
  const { totals } = computeDocument({ lines: [item(1, 100000, 7), item(1, 200000, 19), item(1, 50000, 7)] })
  assert.deepEqual(totals.taxes.map(t => [t.rate, t.base, t.amount]), [
    [19, 200000, 38000],
    [7, 150000, 10500],
  ])
  assert.equal(totals.totalTax, 48500)
})

test('remise de ligne puis remise globale au prorata', () => {
  const { lines, totals } = computeDocument({
    lines: [item(1, 1000000, 19, 10), item(1, 500000, 7)],
    globalDiscountPct: 5,
  })
  // 1 000 000 − 10 % = 900 000 ; − 5 % = 855 000. 500 000 − 5 % = 475 000.
  assert.equal(lines[0].totalHT, 855000)
  assert.equal(lines[1].totalHT, 475000)
  assert.equal(totals.lineDiscounts, 100000)
  assert.equal(totals.globalDiscount, 45000 + 25000)
  assert.equal(totals.netHT, 1330000)
  assert.equal(totals.discountTotal, totals.subtotalHT - totals.netHT)
})

test('quantités décimales et arrondi au millime', () => {
  const { lines } = computeDocument({ lines: [item(1.333, 999)] })
  assert.equal(lines[0].totalHT, Math.round(1.333 * 999))
  assert.ok(Number.isInteger(lines[0].totalHT))
})

test('client exonéré : aucune TVA, quel que soit le taux saisi', () => {
  const { totals } = computeDocument({ lines: [item(1, 100000, 19)], vatExempt: true, stampDuty: 1000 })
  assert.equal(totals.totalTax, 0)
  assert.deepEqual(totals.taxes, [{ rate: 0, base: 100000, amount: 0 }])
  assert.equal(totals.totalTTC, 101000)
})

test('sections et textes ne comptent pas', () => {
  const { totals } = computeDocument({
    lines: [{ type: 'section', label: 'Matériel' }, item(1, 1000), { type: 'text', label: 'Note' }],
  })
  assert.equal(totals.netHT, 1000)
})

test('document vide : zéro partout, pas de timbre', () => {
  const { totals } = computeDocument({ lines: [], stampDuty: 1000 })
  assert.equal(totals.totalTTC, 0)
  assert.equal(totals.stampDuty, 0)
})

test('valeurs invalides neutralisées', () => {
  const { totals } = computeDocument({ lines: [item(-3, -50, 250, 150)] })
  assert.equal(totals.netHT, 0)
})

test('tous les montants sont des entiers', () => {
  const { lines, totals } = computeDocument({
    lines: [item(3.5, 123457, 19, 12.5), item(0.75, 99999, 7, 3)], globalDiscountPct: 7.25, stampDuty: 1000,
  })
  for (const l of lines) assert.ok(Number.isInteger(l.totalHT))
  for (const k of ['subtotalHT', 'netHT', 'totalTax', 'totalTTC']) assert.ok(Number.isInteger(totals[k]), k)
  for (const t of totals.taxes) assert.ok(Number.isInteger(t.amount))
})
