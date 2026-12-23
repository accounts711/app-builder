// A small, safe Markdown reader for text elements. It turns text into a tree of plain objects; Markdown.tsx draws that tree
// with React elements, so nothing typed into a text box can ever become HTML or run as code. Pure: no React or DOM.

export type Inline =
  | { k: 'text'; text: string }
  | { k: 'strong'; children: Inline[] }
  | { k: 'em'; children: Inline[] }
  | { k: 'code'; text: string }
  | { k: 'link'; href: string; children: Inline[] }
  | { k: 'pill'; tone: PillTone; children: Inline[] }
  | { k: 'br' }
export type PillTone = '' | 'green' | 'amber' | 'red' | 'blue'
export type MdBlock =
  | { k: 'heading'; level: 1 | 2 | 3; children: Inline[] }
  | { k: 'paragraph'; children: Inline[] }
  | { k: 'list'; ordered: boolean; items: Inline[][] }

/** Only web and mail addresses are kept as links; anything else (javascript:, data:, relative paths) is shown as plain text. */
export function safeHref(href: string): string | undefined {
  const h = href.trim()
  if (/^https?:\/\/[^\s<>"']+$/i.test(h) || /^mailto:[^\s<>"']+$/i.test(h)) return h
  return undefined
}

const text = (t: string): Inline => ({ k: 'text', text: t })

/** Reads the marks inside one line: **bold**, *italic*, `code`, ==pill==, [links](https://...). Everything else is text. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  let buf = ''
  const flush = () => { if (buf) { out.push(text(buf)); buf = '' } }
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === '\\' && i + 1 < src.length && /[\\`*_\[\]()#=]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i + 1) { flush(); out.push({ k: 'code', text: src.slice(i + 1, end) }); i = end + 1; continue }
    }
    // ==a pill==, or ==green: a pill== in one of four colours
    if (src.startsWith('==', i) && /[^\s=]/.test(src[i + 2] ?? '')) {
      const end = src.indexOf('==', i + 3), body = end > 0 ? src.slice(i + 2, end) : ''
      if (body && !/\s$/.test(body)) {
        const m = /^(green|amber|red|blue):\s*(?=\S)/i.exec(body)
        flush(); out.push({ k: 'pill', tone: (m?.[1].toLowerCase() ?? '') as PillTone, children: parseInline(m ? body.slice(m[0].length) : body) }); i = end + 2; continue
      }
    }
    if (src.startsWith('**', i)) {
      const end = src.indexOf('**', i + 2)
      if (end > i + 2) { flush(); out.push({ k: 'strong', children: parseInline(src.slice(i + 2, end)) }); i = end + 2; continue }
    }
    if (ch === '*' && src[i + 1] !== '*') {
      const end = src.indexOf('*', i + 1)
      if (end > i + 1 && src[end + 1] !== '*') { flush(); out.push({ k: 'em', children: parseInline(src.slice(i + 1, end)) }); i = end + 1; continue }
    }
    if (ch === '[') {
      const close = src.indexOf(']', i + 1)
      if (close > i && src[close + 1] === '(') {
        // The address ends at the bracket that balances the opening one, so "alert(1)" inside it does not cut it short.
        let depth = 1, end = close + 2
        while (end < src.length && depth > 0) { if (src[end] === '(') depth++; else if (src[end] === ')') depth--; if (depth > 0) end++ }
        if (end < src.length && depth === 0) {
          const label = src.slice(i + 1, close), href = safeHref(src.slice(close + 2, end))
          flush()
          if (href) out.push({ k: 'link', href, children: parseInline(label) })
          else out.push(...parseInline(label))   // an unsafe address: keep the words, drop the link
          i = end + 1
          continue
        }
      }
    }
    buf += ch
    i++
  }
  flush()
  return out
}

/** Several lines of one paragraph or list item: each line break becomes a <br>. */
function inlineLines(lines: string[]): Inline[] {
  const out: Inline[] = []
  lines.forEach((l, i) => { if (i) out.push({ k: 'br' }); out.push(...parseInline(l.trim())) })
  return out
}

const bullet = (l: string) => /^\s*[-*•]\s+/.test(l)
const numbered = (l: string) => /^\s*\d+[.)]\s+/.test(l)

/** Reads a whole text: headings (# ## ###), bullet and numbered lists, paragraphs. Blank lines separate blocks. */
export function parseMarkdown(src: string): MdBlock[] {
  const lines = (src ?? '').replace(/\r\n?/g, '\n').split('\n')
  const blocks: MdBlock[] = []
  let para: string[] = []
  const endPara = () => { if (para.length) { blocks.push({ k: 'paragraph', children: inlineLines(para) }); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) { endPara(); continue }
    const h = /^(#{1,3})\s+(.*)$/.exec(line.trim())
    if (h) { endPara(); blocks.push({ k: 'heading', level: h[1].length as 1 | 2 | 3, children: parseInline(h[2].replace(/\s+#+\s*$/, '')) }); continue }
    if (bullet(line) || numbered(line)) {
      endPara()
      const ordered = numbered(line)
      const same = ordered ? numbered : bullet
      const items: Inline[][] = []
      // A list runs until a blank line or a line that is not an item; indented lines continue the item above.
      while (i < lines.length && lines[i].trim() && (same(lines[i]) || /^\s+\S/.test(lines[i]))) {
        if (same(lines[i])) items.push(parseInline(lines[i].replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')))
        else if (items.length) items[items.length - 1].push({ k: 'br' }, ...parseInline(lines[i].trim()))
        i++
      }
      i--
      blocks.push({ k: 'list', ordered, items })
      continue
    }
    para.push(line)
  }
  endPara()
  return blocks
}

/** The words only, with no marks: for previews and titles. */
export function plainText(nodes: Inline[]): string {
  return nodes.map((n) => n.k === 'text' || n.k === 'code' ? n.text : n.k === 'br' ? '\n' : plainText(n.children)).join('')
}
