/**
 * Texte enrichi léger des fiches du site, miroir de
 * `backend/modules/commerce/richText.js` : ## titre, - puce, 1. numéro, **gras**.
 * L'affichage passe par React, jamais par du HTML injecté.
 */

const LIST_ITEM = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/
const HEADING = /^\s*#{2,4}\s+(.*)$/

export function parseRichText(text) {
  const blocks = []
  let para = null
  let list = null
  const endPara = () => { if (para) blocks.push({ type: 'paragraph', text: para.join(' ') }); para = null }
  const endList = () => { if (list) blocks.push(list); list = null }

  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    if (!line) { endPara(); endList(); continue }
    const h = line.match(HEADING)
    if (h) { endPara(); endList(); blocks.push({ type: 'heading', text: h[1].trim() }); continue }
    const li = line.match(LIST_ITEM)
    if (li) {
      endPara()
      const ordered = li[1] !== undefined
      if (list && list.ordered !== ordered) endList()
      if (!list) list = { type: 'list', ordered, items: [] }
      list.items.push(li[2].trim())
      continue
    }
    endList()
    if (!para) para = []
    para.push(line)
  }
  endPara()
  endList()
  return blocks
}

/** « un **mot** en gras » → éléments React. */
export function Inline({ text }) {
  return String(text).split(/(\*\*[^*]+\*\*)/g).map((part, i) => (
    /^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : part
  ))
}

export function RichText({ text, className }) {
  const blocks = parseRichText(text)
  if (!blocks.length) return null
  return (
    <div className={className}>
      {blocks.map((b, i) => {
        if (b.type === 'heading') return <h4 key={i}><Inline text={b.text} /></h4>
        if (b.type === 'list') {
          const Tag = b.ordered ? 'ol' : 'ul'
          return <Tag key={i}>{b.items.map((it, j) => <li key={j}><Inline text={it} /></li>)}</Tag>
        }
        return <p key={i}><Inline text={b.text} /></p>
      })}
    </div>
  )
}
