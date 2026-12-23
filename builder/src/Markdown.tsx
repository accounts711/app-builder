import { Fragment } from 'react'
import type { ReactNode } from 'react'
import { parseMarkdown } from './markdown.ts'   // the extension matters: this file sits beside it on a case-blind disk
import type { Inline } from './markdown.ts'
import './css/results.css'

/** Draws the marks inside a line as React elements (never as HTML). */
function Inlines({ nodes }: { nodes: Inline[] }) {
  return <>{nodes.map((n, i) => {
    switch (n.k) {
      case 'text': return <Fragment key={i}>{n.text}</Fragment>
      case 'strong': return <strong key={i}><Inlines nodes={n.children} /></strong>
      case 'em': return <em key={i}><Inlines nodes={n.children} /></em>
      case 'code': return <code key={i}>{n.text}</code>
      case 'pill': return <span key={i} className={'pill' + (n.tone ? ' ' + n.tone : '')}><Inlines nodes={n.children} /></span>
      case 'br': return <br key={i} />
      case 'link': return <a key={i} href={n.href} target="_blank" rel="noopener noreferrer"><Inlines nodes={n.children} /></a>
    }
  })}</>
}

/** A text element's body as Markdown: headings, bold, italic, lists, links, inline code. Nothing typed can become HTML. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = parseMarkdown(text)
  return (
    <div className={'md' + (className ? ' ' + className : '')}>
      {blocks.map((b, i): ReactNode => {
        if (b.k === 'heading') {
          const H = (`h${b.level}`) as 'h1' | 'h2' | 'h3'
          return <H key={i}><Inlines nodes={b.children} /></H>
        }
        if (b.k === 'list') {
          const L = b.ordered ? 'ol' : 'ul'
          return <L key={i}>{b.items.map((it, j) => <li key={j}><Inlines nodes={it} /></li>)}</L>
        }
        return <p key={i}><Inlines nodes={b.children} /></p>
      })}
    </div>
  )
}
