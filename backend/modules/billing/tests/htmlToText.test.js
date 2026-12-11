const test   = require('node:test')
const assert = require('node:assert/strict')
const { htmlToText } = require('../services/htmlToText')

test('HTML de fiche produit → texte à puces', () => {
  const html = '<p>1. Défibrillateur <strong>adapté</strong> au public.</p>\n<ul>\n<li style="list-style-type: none;">\n<ul>\n<li>Guide l&rsquo;utilisateur</li>\n<li>Capteur&nbsp;<strong>RCP</strong></li>\n</ul>\n</li>\n</ul>'
  assert.equal(htmlToText(html), '1. Défibrillateur adapté au public.\n• Guide l’utilisateur\n• Capteur RCP')
})

test('vide et tronqué', () => {
  assert.equal(htmlToText(''), '')
  assert.equal(htmlToText(null), '')
  assert.equal(htmlToText('<p>' + 'a'.repeat(50) + '</p>', 10), 'aaaaaaaaa…')
})
