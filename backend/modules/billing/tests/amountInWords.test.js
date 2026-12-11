const test   = require('node:test')
const assert = require('node:assert/strict')
const { amountInWords, numberToWords } = require('../services/amountInWords')

test('nombres français', () => {
  const cases = {
    0: 'zéro', 1: 'un', 16: 'seize', 17: 'dix-sept', 21: 'vingt et un', 22: 'vingt-deux',
    61: 'soixante et un', 70: 'soixante-dix', 71: 'soixante et onze', 77: 'soixante-dix-sept',
    80: 'quatre-vingts', 81: 'quatre-vingt-un', 90: 'quatre-vingt-dix', 99: 'quatre-vingt-dix-neuf',
    100: 'cent', 101: 'cent un', 200: 'deux cents', 280: 'deux cent quatre-vingts',
    1000: 'mille', 1001: 'mille un', 2000: 'deux mille', 80000: 'quatre-vingt mille',
    200000: 'deux cent mille', 1000000: 'un million', 2500000: 'deux millions cinq cent mille',
  }
  for (const [n, words] of Object.entries(cases)) assert.equal(numberToWords(Number(n)), words, n)
})

test('montants en dinars et millimes', () => {
  assert.equal(amountInWords(1250500), 'Mille deux cent cinquante dinars et cinq cents millimes')
  assert.equal(amountInWords(1000), 'Un dinar')
  assert.equal(amountInWords(1001), 'Un dinar et un millime')
  assert.equal(amountInWords(500), 'Zéro dinar et cinq cents millimes')
  assert.equal(amountInWords(1000000000), 'Un million de dinars')
  assert.equal(amountInWords(3571000), 'Trois mille cinq cent soixante et onze dinars')
})
