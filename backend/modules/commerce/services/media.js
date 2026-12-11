const crypto = require('crypto')
const fs = require('fs/promises')
const path = require('path')
const { fail } = require('./input')

/**
 * Images et documents des fiches. Le type se lit dans les premiers octets du
 * fichier, pas dans son nom ni dans l'en-tête envoyé par le navigateur : un
 * « .jpg » qui n'en est pas un est refusé. SVG et HTML sont exclus, ils
 * peuvent contenir du script.
 */

const DIR = path.join(__dirname, '..', '..', '..', 'uploads', 'commerce')
const PUBLIC_PREFIX = '/uploads/commerce'

const MAX_IMAGE = 8 * 1024 * 1024
const MAX_DOCUMENT = 20 * 1024 * 1024

function sniff(buf) {
  if (buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', kind: 'image' }
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { ext: 'png', kind: 'image' }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', kind: 'image' }
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: 'pdf', kind: 'document' }
  return null
}

async function save(file) {
  if (!file?.buffer?.length) throw fail('Aucun fichier reçu.')
  const type = sniff(file.buffer)
  if (!type) throw fail('Format refusé : JPG, PNG, WebP ou PDF uniquement.', 415)
  if (type.kind === 'image' && file.buffer.length > MAX_IMAGE) throw fail('Image trop lourde (8 Mo maximum).', 413)
  await fs.mkdir(DIR, { recursive: true })
  const name = `${crypto.randomBytes(12).toString('hex')}.${type.ext}`
  await fs.writeFile(path.join(DIR, name), file.buffer, { flag: 'wx' })
  const original = String(file.originalname || '').replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 120)
  return { path: `${PUBLIC_PREFIX}/${name}`, kind: type.kind, name: original || name, size: file.buffer.length }
}

/** Copie d'un fichier local (import) vers le dossier des médias, sous un nom stable. */
async function copyIn(source, name) {
  await fs.mkdir(path.join(DIR, 'import'), { recursive: true })
  const target = path.join(DIR, 'import', name)
  try { await fs.access(target) } catch { await fs.copyFile(source, target) }
  return `${PUBLIC_PREFIX}/import/${name}`
}

module.exports = { save, copyIn, sniff, MAX_DOCUMENT }
