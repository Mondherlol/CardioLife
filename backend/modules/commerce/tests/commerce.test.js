const test = require('node:test')
const assert = require('node:assert')
const { parse, toPlain, normalize } = require('../richText')
const { completeness } = require('../services/completeness')
const { productInput, slugify } = require('../services/input')
const { sniff } = require('../services/media')
const view = require('../services/publicView')

test('texte enrichi : titres, paragraphes, listes', () => {
  const blocks = parse('## Performances\nChoc de **200 J**\nen moins de 25 s.\n\n- un\n- deux\n1. étape\n\nFin')
  assert.deepStrictEqual(blocks, [
    { type: 'heading', text: 'Performances' },
    { type: 'paragraph', text: 'Choc de **200 J** en moins de 25 s.' },
    { type: 'list', ordered: false, items: ['un', 'deux'] },
    { type: 'list', ordered: true, items: ['étape'] },
    { type: 'paragraph', text: 'Fin' },
  ])
  assert.strictEqual(toPlain('## A\n- **b**'), 'A b')
  assert.strictEqual(normalize('a\u0000b\r\nc'), 'ab\nc')
})

test('le HTML reste du texte : rien n’est interprété', () => {
  const blocks = parse('<script>alert(1)</script>')
  assert.deepStrictEqual(blocks, [{ type: 'paragraph', text: '<script>alert(1)</script>' }])
})

test('complétude : les points bloquants empêchent la publication', () => {
  const c = completeness({ name: { fr: 'X' }, images: [], price: { mode: 'quote' } })
  assert.strictEqual(c.publishable, false)
  assert.deepStrictEqual(c.missing.filter(m => m.required).map(m => m.key), ['category', 'image', 'summary'])
  const ok = completeness({ name: { fr: 'X' }, category: 'id', images: [{ path: '/uploads/a.jpg' }], summary: { fr: 'y' }, price: { mode: 'shown', amount: 0 } })
  assert.strictEqual(ok.publishable, false, 'un prix affiché doit être renseigné')
})

test('entrée : champs inconnus ignorés, médias externes refusés', () => {
  const out = productInput({
    name: { fr: '  Zoll  ', en: 'Zoll', evil: 1 },
    images: [{ path: 'https://evil.tld/x.jpg' }, { path: '/uploads/commerce/../../.env' }, { path: '/uploads/commerce/a.webp' }],
    createdBy: 'x', publishedAt: 'x', legacy: { wooId: 1 },
    price: { mode: 'shown', amount: '12500.4' },
  })
  assert.deepStrictEqual(out.name, { fr: 'Zoll', en: 'Zoll' })
  assert.deepStrictEqual(out.images, [{ path: '/uploads/commerce/a.webp', alt: '' }])
  assert.strictEqual(out.price.amount, 12500)
  assert.ok(!('createdBy' in out) && !('publishedAt' in out) && !('legacy' in out))
  assert.strictEqual(slugify('Électrode « Pédiatrique » G5'), 'electrode-pediatrique-g5')
})

test('médias : le type se lit dans les octets', () => {
  assert.strictEqual(sniff(Buffer.from('%PDF-1.7 xxxxxxxx')).ext, 'pdf')
  assert.strictEqual(sniff(Buffer.from('<svg onload=alert(1)>xx')), null)
  assert.strictEqual(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])).ext, 'jpg')
})

test('vue publique : aucun champ interne ne sort', () => {
  const p = {
    slug: 'a', name: { fr: 'A' }, summary: { fr: 's' }, description: { fr: '## T' }, images: [{ path: '/uploads/commerce/a.webp' }],
    price: { mode: 'shown', amount: 1250000, compareAt: 1500000 }, availability: { mode: 'auto' },
    stockProduct: 'secret', createdBy: 'u', legacy: { wooId: 1 }, status: 'published', supplier: 'S', purchasePrice: 1,
  }
  const v = view.full(p, 3)
  const json = JSON.stringify(v)
  assert.strictEqual(v.status, undefined)
  for (const k of ['stockProduct', 'createdBy', 'legacy', 'supplier', 'purchasePrice', '_id']) assert.ok(!json.includes(`"${k}"`), k)
  assert.strictEqual(v.price.amount, 1250)
  assert.strictEqual(v.availability.status, 'in_stock')
  assert.strictEqual(view.card(p, 0).availability.status, 'on_order')
  assert.strictEqual(v.name.en, 'A', 'l’anglais retombe sur le français')
  assert.deepStrictEqual(view.card({ ...p, price: { mode: 'shown', amount: null } }, 0).price, { mode: 'quote' })
})
